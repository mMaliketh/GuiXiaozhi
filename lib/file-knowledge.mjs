import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {basename, extname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {HttpError} from './agents.mjs';
import {scopes, validateKnowledge} from './workspace.mjs';
import {canonicalKnowledgeUrl} from './knowledge-links.mjs';
import {knowledgeTopics,topicText} from './source-selection.mjs';
import {initialGovernance,markManual,governKnowledge,processKnowledge} from './knowledge-governance.mjs';
import {runGovernanceModels} from './governance-models.mjs';
import {buildDocumentPreview,attachDocumentPreview} from './document-preview.mjs';
import {matchesKnowledgeScope} from '../public/knowledge-scope.js';

const model = 'bge-small-zh-v1.5';
const assets = fileURLToPath(new URL('../assets/', import.meta.url));
const worker = fileURLToPath(new URL('./extract-file.mjs', import.meta.url));
const runFile = promisify(execFile);
const extensions = new Set(['.pdf','.docx','.xlsx','.pptx','.txt','.md','.csv','.htm','.html','.png','.jpg','.jpeg','.tif','.tiff']);
const pending = new Set(['WAIT','RUNNING']);
const pageSize = 20;
let encoderPromise;

async function encode(texts) {
  encoderPromise ??= import('@huggingface/transformers').then(async ({env,pipeline}) => {
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = join(assets,'models');
    return await pipeline('feature-extraction', model, {device:'cpu',dtype:'q8',local_files_only:true});
  }).catch(error => {encoderPromise = undefined; throw error;});
  const encoder = await encoderPromise;
  return (await encoder(texts,{pooling:'cls',normalize:true})).tolist();
}

function readJson(path, fallback) {
  try {return JSON.parse(readFileSync(path,'utf8'));}
  catch (error) {if (error.code === 'ENOENT') return fallback; throw error;}
}

function saveJson(path, value) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(value,null,2) + '\n', {flag:'wx'});
    renameSync(temporary,path);
  } finally {
    rmSync(temporary,{force:true});
  }
}

function metadata(input) {
  if (input.allowDownload !== undefined && typeof input.allowDownload !== 'boolean') {
    throw new HttpError(400,'原文件下载权限须为布尔值。');
  }
  const {content,...record} = validateKnowledge({...input, content:'文件资料'});
  return {...record,allowDownload:input.allowDownload === true};
}

function identifier(id) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new HttpError(400,'无效的资料编号。');
  return id;
}

function fileinfo(name) {
  const filename = basename(String(name || '')).trim();
  const extension = extname(filename).toLowerCase();
  if (!extensions.has(extension)) throw new HttpError(400,'暂不支持该文件格式。请选择 PDF、Office 文档、网页、文本或扫描图片。');
  return {filename,extension};
}

function readiness() {
  const missing = [
    ...['config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx'].map(name => join('models',model,name)),
    'tessdata/chi_sim.traineddata','tessdata/eng.traineddata',
  ].some(relative => !existsSync(join(assets,relative)));
  return {online:!missing,configured:!missing,error:missing?'本地知识库缺少模型文件。请用完整安装包修复。':''};
}

export function createFileKnowledge({directory,validateFolder=()=>{},governanceConfig,gateway}) {
  const root = join(directory,'file-knowledge');
  const originals = join(root,'originals');
  const manifest = join(root,'manifest.json');
  let documents = readJson(manifest,[]);
  let databasePromise;
  let queue = Promise.resolve();
  const websiteImports = new Map();
  const governing = new Set();
  const documentPath = doc => join(originals,identifier(doc.id) + fileinfo(doc.filename).extension);
  const supplementalPath = doc => join(originals,identifier(doc.id) + '.verified.json');
  const documentFilter = doc => "document_id = '" + identifier(doc.id) + "'";
  const indexFilter = doc => documentFilter(doc) + " AND revision = '" + identifier(doc.revision) + "'";
  const published = () => documents.filter(doc => doc.enabled && doc.processing.run === 'DONE');
  const publishedScopes = () => published().map(doc => Object.fromEntries(
    ['id','title','source','sourcePage','recommendedQuestion','enabled',...scopes,'scopeLevel','educationLevels','category','validFrom','validTo'].map(key => [key,doc[key]])));
  const status = () => ({...readiness(),publishedScopes:publishedScopes(),publishedDocumentCount:published().length});

  function save(next) {
    mkdirSync(originals,{recursive:true});
    saveJson(manifest,next);
    documents = next;
  }
  function get(id) {
    const doc = documents.find(item => item.id === id);
    if (!doc) throw new HttpError(404,'未找到该文件资料。');
    return doc;
  }
  function replace(doc) {
    save(documents.map(item => item.id === doc.id ? doc : item));
    return doc;
  }
  function updatedDocument(id,input) {
    const doc=get(id);
    const fields=metadata({...doc,...input});
    validateFolder(fields.folderId);
    if(fields.enabled&&doc.processing.run!=='DONE')throw new HttpError(409,'请等待文件处理完成后再发布。');
    return {...doc,...fields,governance:markManual(doc,input),updatedAt:new Date().toISOString()};
  }
  async function database() {
    databasePromise ??= import('@lancedb/lancedb').then(({connect}) => connect(join(root,'lancedb')))
      .catch(error => {databasePromise = undefined; throw error;});
    return await databasePromise;
  }
  async function table() {
    const db = await database();
    return (await db.tableNames()).includes('passages') ? db.openTable('passages') : null;
  }
  const processing = (run,progress,message='',chunkCount=0) => ({run,progress,message,chunkCount});

  async function readChunks(doc) {
    const {stdout} = await runFile(process.execPath,[worker,documentPath(doc),doc.title],{
      cwd:fileURLToPath(new URL('../',import.meta.url)),encoding:'utf8',timeout:300000,maxBuffer:24*1024*1024,windowsHide:true,
    });
    return [...readJson(supplementalPath(doc),[]),...JSON.parse(stdout)];
  }
  async function writeIndex(id,chunks,onProgress=()=>{}) {
    if(!chunks.length)throw new Error('没有可供检索的知识片段。');
    const revision=randomUUID(),rows=[];
    for(let offset=0;offset<chunks.length;offset+=16){
      const batch=chunks.slice(offset,offset+16),vectors=await encode(batch.map(chunk=>chunk.content));
      for(const [i,chunk] of batch.entries())rows.push({document_id:id,revision,ordinal:offset+i,content:chunk.content,page:chunk.page||0,kind:chunk.kind,vector:vectors[i]});
      onProgress((offset+batch.length)/chunks.length);
    }
    const existing=await table();
    if(existing)await existing.add(rows);else await (await database()).createTable('passages',rows);
    return {revision,existing,count:rows.length};
  }
  async function index(id) {
    const doc=get(id),plan=governanceConfig?.plan(),auto=plan?.settings.autoOnImport!==false;
    try {
      replace({...doc,processing:processing('RUNNING',0.1,'正在读取文件和识别扫描页')});
      const raw=await readChunks(doc);
      const {chunks}=auto?governKnowledge(get(id),raw,{plan}):processKnowledge(raw,{record:get(id)});
      replace({...get(id),processing:processing('RUNNING',0.5,'知识治理：加工、审核与建立索引')});
      const result=await writeIndex(id,chunks,progress=>replace({...get(id),processing:processing('RUNNING',0.5+0.45*progress,'正在生成向量并建立索引')}));
      const preview=await buildDocumentPreview({root,record:get(id),revision:result.revision,chunks,originalPath:documentPath(doc)}).catch(()=>null);
      let current=get(id),{publishOnSuccess,...final}=current;
      let reviewed=auto?governKnowledge(final,raw,{allowAuto:true,plan}).record:final;
      if(auto&&gateway&&plan?.settings.allowModelOnImport){
        reviewed=await runGovernanceModels(reviewed,chunks,plan,gateway,{modelProvider:'configured'});
        const latest=get(id);if(latest!==current){current=latest;({publishOnSuccess,...final}=current);reviewed=governKnowledge(final,raw,{allowAuto:true,plan}).record;}
      }
      replace({...reviewed,...(preview?{governance:{...reviewed.governance,previewLayout:preview.summary}}:{}),revision:result.revision,enabled:Boolean(publishOnSuccess),processing:processing('DONE',1,'',result.count)});
      if(result.existing)await result.existing.delete(documentFilter(doc)+" AND revision != '"+result.revision+"'").catch(()=>{});
    } catch(error){
      const message=String(error.stderr||error.message||'文件处理失败。').trim();
      replace({...get(id),enabled:false,processing:processing('FAIL',-1,message.slice(0,1000))});
    }
  }
  // Existing published evidence stays available until a fully rebuilt index is ready.
  async function reGovern(id,{plan=governanceConfig?.plan(),modelProvider='local'}={}) {
    const doc=get(id);
    if(pending.has(doc.processing.run)||governing.has(id))throw new HttpError(409,'资料正在处理，请稍后治理。');
    if(!readiness().online)throw new HttpError(503,readiness().error);
    governing.add(id);
    const work=queue.then(async()=>{
      const original=get(id),raw=await readChunks(original);
      const {chunks}=governKnowledge(original,raw,{plan});
      const indexed=await writeIndex(id,chunks);
      const preview=await buildDocumentPreview({root,record:original,revision:indexed.revision,chunks,originalPath:documentPath(original)}).catch(()=>null);
      let current=get(id),reviewed=governKnowledge(current,raw,{plan}).record;
      if(gateway&&plan){reviewed=await runGovernanceModels(reviewed,chunks,plan,gateway,{modelProvider});const latest=get(id);if(latest!==current){current=latest;reviewed=governKnowledge(current,raw,{plan}).record;}}
      const next=replace({...reviewed,...(preview?{governance:{...reviewed.governance,previewLayout:preview.summary}}:{}),revision:indexed.revision,processing:processing('DONE',1,'',indexed.count)});
      if(indexed.existing)await indexed.existing.delete(documentFilter(current)+" AND revision != '"+indexed.revision+"'").catch(()=>{});
      return next;
    });
    queue=work.catch(()=>{});
    try{return await work;}finally{governing.delete(id);}
  }
  function schedule(id) {
    const next = queue.then(() => index(id));
    queue = next.catch(error => console.error('无法保存文件处理状态',error));
    return next;
  }
  for (const doc of documents.filter(doc => pending.has(doc.processing.run))) schedule(doc.id);

  function store({id=randomUUID(),filename,...input},bytes,supplemental=[]) {
    if (!readiness().online) throw new HttpError(503,readiness().error);
    if (documents.some(doc => doc.id === id)) throw new HttpError(409,'资料编号已存在。');
    const {filename:clean} = fileinfo(filename);
    if (!bytes.length || bytes.length>30*1024*1024) throw new HttpError(400,'文件必须大于 0 且不超过 30 MB。');
    const fields = metadata({...input,title:input.title || clean.slice(0,160),source:input.source || clean,enabled:false});
    validateFolder(fields.folderId);
    const doc = {...fields,...(input.sourcePage ? {sourcePage:canonicalKnowledgeUrl(input.sourcePage)} : {}),
      id:identifier(id),filename:clean,createdAt:input.createdAt || new Date().toISOString(),
      updatedAt:input.updatedAt || new Date().toISOString(),governance:initialGovernance(input),publishOnSuccess:input.enabled === true,processing:processing('WAIT',0)};
    mkdirSync(originals,{recursive:true});
    const path = documentPath(doc);
    writeFileSync(path,bytes,{flag:'wx'});
    try {
      if (supplemental.length) saveJson(supplementalPath(doc),supplemental);
      save([...documents,doc]);
    } catch (error) {
      rmSync(path,{force:true});
      rmSync(supplementalPath(doc),{force:true});
      throw error;
    }
    return {doc,job:schedule(doc.id)};
  }

  return {
    status, readiness:status, publishedScopes, governKnowledge:reGovern,
    list:() => ({documents:[...documents].sort((a,b) => b.createdAt.localeCompare(a.createdAt)),connection:status()}),
    async upload(file,input) {
      if (!(file instanceof File)) throw new HttpError(400,'请选择原文件。');
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400,'文件信息格式无效。');
      const {doc} = store({...input,filename:file.name,id:randomUUID(),createdAt:undefined,updatedAt:undefined,enabled:false},Buffer.from(await file.arrayBuffer()));
      return {document:doc,queued:true};
    },
    async importWebsite(file, input, {wait=true} = {}) {
      const source = canonicalKnowledgeUrl(input.source);
      if (websiteImports.has(source)) return {...await websiteImports.get(source), skipped:true};
      const work = (async () => {
        const existing = documents.find(doc => {
          try { return canonicalKnowledgeUrl(doc.source) === source; }
          catch { return false; }
        });
        if (existing && existing.processing.run !== 'FAIL') {
          return {document:existing, skipped:true, queued:pending.has(existing.processing.run)};
        }
        const bytes = Buffer.from(await file.arrayBuffer());
        if (!bytes.length || bytes.length > 30*1024*1024) throw new HttpError(400,'文件必须大于 0 且不超过 30 MB。');
        let doc, job;
        if (existing) {
          const oldPath = documentPath(existing);
          const fields=metadata({...existing,source});
          validateFolder(fields.folderId);
          doc = {...existing,...fields,filename:fileinfo(file.name).filename,
            ...(input.sourcePage ? {sourcePage:canonicalKnowledgeUrl(input.sourcePage)} : {}),
            enabled:false,publishOnSuccess:false,processing:processing('WAIT',0)};
          const path = documentPath(doc), temporary = path+'.'+randomUUID()+'.tmp';
          try {
            writeFileSync(temporary,bytes,{flag:'wx'});
            renameSync(temporary,path);
            replace(doc);
          } finally { rmSync(temporary,{force:true}); }
          if (oldPath !== path) rmSync(oldPath,{force:true});
          job = schedule(doc.id);
        } else {
          ({doc, job} = store({...input,source,filename:file.name,enabled:false},bytes));
        }
        if (!wait) return {document:doc,queued:true};
        await job;
        doc = get(doc.id);
        if (doc.processing.run !== 'DONE') throw new HttpError(422,doc.processing.message || '文件解析失败。');
        return {document:doc,queued:false};
      })();
      websiteImports.set(source,work);
      try { return await work; }
      finally { websiteImports.delete(source); }
    },
    async importOriginal(record,bytes,supplemental) {
      const {doc,job} = store(record,bytes,supplemental);
      await job;
      return get(doc.id);
    },
    update(id,input) {
      return replace(updatedDocument(id,input));
    },
    updateMany(ids,input) {
      const updates=new Map(),results=[];
      for(const id of ids){
        try {
          updates.set(id,updatedDocument(id,input));
          results.push({kind:'file',id,status:'success'});
        } catch(error) {
          results.push({kind:'file',id,status:'failed',error:error instanceof HttpError?error.message:'资料更新失败，请重试。'});
        }
      }
      if(updates.size)save(documents.map(doc=>updates.get(doc.id)||doc));
      return results;
    },
    parse(id) {
      const doc = get(id);
      if (!readiness().online) throw new HttpError(503,readiness().error);
      if (pending.has(doc.processing.run)||governing.has(id)) throw new HttpError(409,'文件正在处理。');
      const next = replace({...doc,enabled:false,publishOnSuccess:false,processing:processing('WAIT',0)});
      schedule(id);
      return next;
    },
    async remove(id) {
      const doc = get(id);
      if (pending.has(doc.processing.run)||governing.has(id)) throw new HttpError(409,'请等待文件处理结束再删除。');
      save(documents.filter(item => item.id !== id));
      rmSync(documentPath(doc),{force:true});
      rmSync(supplementalPath(doc),{force:true});
      const passages = await table();
      if (passages) await passages.delete(documentFilter(doc));
    },
    async chunks(id,page) {
      const doc = get(id);
      const offset = (Math.max(1,Math.min(Math.trunc(Number(page)) || 1,200))-1)*pageSize;
      if (doc.processing.run !== 'DONE') return {chunks:[],total:0};
      const passages = await table();
      if (!passages) return {chunks:[],total:0};
      const rows = await passages.query().where(indexFilter(doc)).select(['content','page','kind','ordinal']).toArray();
      rows.sort((a,b) => a.ordinal-b.ordinal);
      return {chunks:rows.slice(offset,offset+pageSize),total:rows.length};
    },
    // Context is a separate, exact snapshot of the SAME indexed document revision.
    // It is for citation reading only, not another retrieval source for the model.
    async evidenceContexts(sources){
      if(!Array.isArray(sources)||!sources.length)return sources||[];
      const eligible=sources.filter(source=>source.documentId&&source.revision);
      if(!eligible.length)return sources;
      const passages=await table();if(!passages)return sources;
      const contextBudget=Math.min(16000,Math.max(4000,Math.floor(32000/eligible.length)));
      return Promise.all(sources.map(async source=>{
        try{
          if(!source.documentId||!source.revision)return source;
          const doc=documents.find(item=>item.id===source.documentId&&item.revision===source.revision&&item.enabled&&item.processing?.run==='DONE');
          if(!doc)return source; // Never substitute an updated or removed revision into an old answer.
          if(source.contextPassages?.length)return attachDocumentPreview(root,doc,source);
          const total=Number(doc.processing.chunkCount)||0;
          const anchors=[...new Set((source.passages?.length?source.passages:[source]).map(part=>part.ordinal).filter(Number.isInteger))];
          if(!anchors.length)return source;
          // A modest document can be read directly from its governed index in full.
          // Character budget, not the number of arbitrary retrieval chunks, decides
          // whether to include the complete original context.
          const whole=total>0&&total<=48;
          const wanted=whole?'':anchors.map(ordinal=>'(ordinal >= '+Math.max(0,ordinal-2)+' AND ordinal <= '+(ordinal+1)+')').join(' OR ');
          const filter=indexFilter(doc)+(wanted?' AND ('+wanted+')':'');
          const rows=await passages.query().where(filter).select(['content','page','kind','ordinal']).toArray();
          rows.sort((a,b)=>a.ordinal-b.ordinal);
          let used=0;const contextPassages=[];
          const candidates=rows.reduce((sum,row)=>sum+row.content.length,0)<=contextBudget?rows:rows.slice().sort((a,b)=>Math.min(...anchors.map(n=>Math.abs(n-a.ordinal)))-Math.min(...anchors.map(n=>Math.abs(n-b.ordinal)))||a.ordinal-b.ordinal);
          for(const row of candidates){if(used+row.content.length>contextBudget)continue;used+=row.content.length;contextPassages.push({id:doc.id+'-'+row.ordinal,revision:doc.revision,ordinal:row.ordinal,page:row.page,kind:row.kind,excerpt:row.content});}
          contextPassages.sort((a,b)=>a.ordinal-b.ordinal);
          if(!contextPassages.length||!contextPassages.some(part=>anchors.includes(part.ordinal)))return source;
          return attachDocumentPreview(root,doc,{...source,contextPassages,contextComplete:total>0&&contextPassages.length===total&&contextPassages.every((part,index)=>part.ordinal===index)});
        }catch{return source;}
      }));
    },
    download(id) {
      const doc = get(id);
      if (doc.allowDownload !== true) throw new HttpError(403,'该资料未开放原文件下载。');
      const path = documentPath(doc);
      if (!existsSync(path)) throw new HttpError(404,'找不到该资料的原文件。');
      return {filename:doc.filename,response:{body:createReadStream(path)}};
    },
    async retrieve(question,profile,agent,signal,recommendedIds) {
      const date = new Date(Date.now()+8*3600000).toISOString().slice(0,10);
      const eligible = published().filter(doc => matchesKnowledgeScope(doc,profile)
        && (!doc.validFrom || doc.validFrom <= date)
        && (!recommendedIds || recommendedIds.includes(doc.id) && (!doc.validTo || doc.validTo >= date)));
      if (!eligible.length) return [];
      const passages = await table();
      if (!passages) return [];
      signal?.throwIfAborted();
      const [vector] = await encode(['为这个句子生成表示以用于检索相关文章：' + question]);
      const filter = eligible.map(doc => '(' + indexFilter(doc) + ')').join(' OR ');
      const columns = ['document_id','revision','ordinal','content','page','kind'];
      const topicsInQuestion=knowledgeTopics(question).filter(term=>!['学生','学校','学院','通知','工作'].includes(term));
      const titled=topicsInQuestion.length<2?[]:eligible.map(doc=>({
        doc,hits:topicsInQuestion.filter(term=>topicText(doc.title).includes(term)).length,
      })).filter(item=>item.hits>=2).sort((a,b)=>b.hits-a.hits).slice(0,8);
      const titleHits=new Map(titled.map(({doc,hits})=>[doc.id,hits]));
      const searches=[passages.vectorSearch(vector).column('vector').distanceType('cosine')
        .where(filter).select([...columns,'_distance']).limit(Math.max(20,agent.topK*4)).toArray()];
      if(titled.length)searches.push(passages.vectorSearch(vector).column('vector').distanceType('cosine')
        .where(titled.map(({doc})=>'('+indexFilter(doc)+')').join(' OR '))
        .select([...columns,'_distance']).limit(Math.max(12,agent.topK*2)).toArray());
      const matches=[...new Map((await Promise.all(searches)).flat().map(row=>
        [row.document_id+':'+row.revision+':'+row.ordinal,row])).values()];
      signal?.throwIfAborted();
      const numeric = /分值|加分|计分|评分|表格|分数|表吗|表呢/.test(question);
      const topics = ['奖学金','论文','专利','专著','教材','竞赛','社会工作','课程','学业成绩','住宿','报销','转专业','申请材料','报名','收费']
        .filter(term => question.includes(term));
      const ranked = matches.map(row => {
        const similarity = 1-Number(row._distance);
        const hits = topics.filter(term => row.content.includes(term)).length;
        const score = similarity + hits*0.08 + (titleHits.get(row.document_id)||0)*0.08 + (numeric && hits && row.kind !== 'text' ? row.kind === 'verified' ? 0.45 : 0.19 : 0);
        return {row,score,similarity,hits};
      }).filter(item => recommendedIds || item.similarity >= 0.38 || item.hits || titleHits.has(item.row.document_id)).sort((a,b) => b.score-a.score);
      const current = new Map(published().map(doc => [doc.id,doc]));
      return ranked.filter(({row}) => eligible.some(doc => doc.id === row.document_id && doc === current.get(doc.id)))
        .slice(0,agent.topK).map(({row,score}) => {
          const doc = current.get(row.document_id);
          const old = Boolean(doc.validTo && doc.validTo < date);
          return {
            id:doc.id+'-'+row.ordinal,title:doc.title,source:doc.sourcePage || doc.source,category:doc.category,score:recommendedIds ? 1 : score,
            filename:doc.filename,sourceType:/\.html?$/i.test(doc.filename)&&/^https?:\/\//i.test(doc.source)?'webpage':'file',
            ...(doc.sourcePage ? {originalUrl:doc.source} : {}),
            excerpt:(old?'【历史资料，已于 '+doc.validTo+' 失效，以下内容仅供参考】\n':'')+row.content,
            page:row.page,kind:row.kind,ordinal:row.ordinal,revision:row.revision,validFrom:doc.validFrom,validTo:doc.validTo,historical:old,
            ...(doc.allowDownload === true ? {fileUrl:'/api/file-knowledge/documents/'+doc.id+'/download'} : {}),
            documentId:doc.id,engine:'lancedb',
          };
        });
    },
  };
}
