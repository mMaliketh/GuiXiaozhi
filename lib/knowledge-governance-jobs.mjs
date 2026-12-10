import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {assessGovernanceReview,assessDocumentReview} from './governance-review.mjs';
import {HttpError} from './agents.mjs';
import {manualFields,GOVERNANCE_VERSION} from './knowledge-governance.mjs';
import {knowledgeCategories} from '../public/knowledge-categories.js';

const key=item=>item.kind+':'+item.id;
export function createGovernanceJobs({knowledgeManagement,fileKnowledge,workspace,gateway,governanceConfig,directory}){
  const jobs=new Map();let latestId;
  const reportFile=directory&&join(directory,'knowledge-governance-report.json');
  if(reportFile&&existsSync(reportFile)){
    try{const saved=JSON.parse(readFileSync(reportFile,'utf8'));if(saved.state==='done'&&saved.id&&Array.isArray(saved.results)){jobs.set(saved.id,saved);latestId=saved.id;}}catch(error){console.warn('读取已保存智能管理报告失败：'+error.message);}
  }
  const snapshot=job=>{
    const results=job.results.map(result=>({...result,...assessGovernanceReview(result)}));
    const reviewCounts={passed:0,advice:0,review:0,failed:0};
    for(const result of results)reviewCounts[result.reviewStatus]++;
    return {...job,results,reviewCounts};
  };
  function persist(job){
    if(!reportFile||job.id!==latestId||job.state!=='done')return;
    const temp=reportFile+'.'+randomUUID()+'.tmp';
    try{mkdirSync(directory,{recursive:true});writeFileSync(temp,JSON.stringify(job,null,2)+'\n',{flag:'wx'});renameSync(temp,reportFile);delete job.persistenceWarning;}
    catch(error){job.persistenceWarning='报告已在本次会话生成，但保存到本地失败。';console.warn(error.message);}
    finally{rmSync(temp,{force:true});}
  }
  function overview(data){
    const last=latestId&&jobs.get(latestId);
    const entries=new Map((last?.results||[]).map(result=>[key(result),result]));
    return {...data,documents:data.documents.map(item=>({...item,governanceReview:assessDocumentReview(item,entries.get(key(item)))}))};
  }
  function get(id){const job=jobs.get(id);if(!job)throw new HttpError(404,'智能管理报告不存在，请重新开始。');return job;}
  function documents(){return knowledgeManagement.snapshot().documents;}
  function select(input,available){
    if(input?.scope==='all')return available;
    if(input?.scope==='unprocessed')return available.filter(item=>item.governance?.version!==GOVERNANCE_VERSION||!item.governance?.workflow);
    if(!Array.isArray(input?.items)||!input.items.length||input.items.length>10000)throw new HttpError(400,'请选择需要智能管理的资料。');
    const map=new Map(available.map(item=>[key(item),item]));const seen=new Set();
    return input.items.map(item=>{if(!['file','text'].includes(item?.kind)||typeof item.id!=='string'||seen.has(key(item))||!map.has(key(item)))throw new HttpError(400,'资料选择无效，请刷新后重试。');seen.add(key(item));return map.get(key(item));});
  }
  async function run(job,selected,plan){
    const fingerprintMap=new Map();
    try{
      for(const initial of selected){
        job.currentTitle=initial.title;job.stage='加工与审核';
        try{
          const options={plan,modelProvider:job.modelProvider};
          const item=initial.kind==='file'?await fileKnowledge.governKnowledge(initial.id,options):await workspace.governKnowledge(initial.id,options);
          const g=item.governance;const result={id:item.id,kind:initial.kind,title:item.title,status:'processed',beforeCategory:item.category,suggestedCategory:g.categorySuggestion,reason:g.categoryReason,confidence:g.categoryConfidence,categoryProtected:manualFields(item).includes('category'),protectedFields:manualFields(item),manualRevision:g.manualRevision,metadataSuggestions:g.metadataSuggestions||[],issues:g.quality.findings,issueCount:g.quality.findingCount,modelNotes:g.modelNotes||[],normalizedChunks:g.normalizedChunks,layoutArtifactsRemoved:g.layoutArtifactsRemoved||0,layoutLinesJoined:g.layoutLinesJoined||0,previewLayout:g.previewLayout||null,duplicatesRemoved:g.duplicateChunksRemoved,chunksBefore:initial.processing?.chunkCount||1,chunksAfter:g.outputChunks,validFrom:item.validFrom,validTo:item.validTo,enabled:item.enabled,scopeLevel:item.scopeLevel,educationLevels:item.educationLevels||[]};
          if(g.fingerprint&&fingerprintMap.has(g.fingerprint)){result.duplicateOf=fingerprintMap.get(g.fingerprint);}else if(g.fingerprint)fingerprintMap.set(g.fingerprint,item.title);
          result.workflow=g.workflow;
          if(g.modelNotes?.length)result.modelNote=g.modelNotes.map(note=>note.name+'：'+(note.review||note.reason||'完成分析')).join('；');
          // A human edit during model review makes the report stale at apply time.
          job.results.push(result);
        }catch(error){job.results.push({id:initial.id,kind:initial.kind,title:initial.title,status:'failed',failedAt:new Date().toISOString(),error:error instanceof HttpError?error.message:'处理失败，原资料和现有索引已保留。',beforeCategory:initial.category});}
        job.completed++;await new Promise(resolve=>setImmediate(resolve));
      }
    }finally{job.state='done';job.currentTitle='';job.stage='报告已生成';job.finishedAt=new Date().toISOString();persist(job);}
  }
  function start(input){
    if([...jobs.values()].some(job=>job.state==='running'))throw new HttpError(409,'已有智能管理任务正在运行，请查看当前进度。');
    const selected=select(input,documents());if(!selected.length)throw new HttpError(400,'没有符合条件的待处理资料。');
    const modelProvider=input?.modelProvider||'configured';
    if(!['configured','local','deepseek','doubao'].includes(modelProvider)||(['deepseek','doubao'].includes(modelProvider)&&!gateway?.providers.some(p=>p.id===modelProvider&&p.configured)))throw new HttpError(400,'请选择已配置的模型，或使用本地治理。');
    const plan=governanceConfig.plan();
    const job={id:randomUUID(),modelProvider,workflow:{id:plan.id,name:plan.name,revision:plan.revision},state:'running',stage:'准备知识加工',total:selected.length,completed:0,results:[],startedAt:new Date().toISOString(),currentTitle:''};
    jobs.set(job.id,job);latestId=job.id;
    while(jobs.size>10)jobs.delete(jobs.keys().next().value);
    void run(job,selected,plan);return snapshot(job);
  }
  function apply(id,input){
    const job=get(id);if(job.state!=='done')throw new HttpError(409,'请等待智能管理完成。');
    if(!Array.isArray(input?.items)||!input.items.length||input.items.length>10000)throw new HttpError(400,'请选择需要人工确认的分类建议。');
    const accepted=new Set(input.items.map(key));let applied=0,skipped=0;const results=[];
    const current=new Map(documents().map(item=>[key(item),item]));
    for(const entry of job.results.filter(result=>accepted.has(key(result)))){
      const item=current.get(key(entry));const suggestion=entry.suggestedCategory;
      let reason='';
      if(!item||entry.status!=='processed'||!knowledgeCategories.includes(suggestion)||suggestion===entry.beforeCategory)reason='没有可应用的分类建议。';
      else if(item.governance?.manualRevision!==entry.manualRevision||item.category!==entry.beforeCategory)reason='资料在管理报告生成后已被人工修改，请重新检查。';
      if(reason){skipped++;results.push({id:entry.id,kind:entry.kind,status:'skipped',reason});continue;}
      try{const changed=entry.kind==='file'?fileKnowledge.update(entry.id,{category:suggestion}):workspace.updateKnowledgeMany([entry.id],{category:suggestion})[0];if(changed?.status==='failed')throw new Error(changed.error);entry.applied=true;entry.currentCategory=suggestion;applied++;results.push({id:entry.id,kind:entry.kind,status:'applied'});}catch{skipped++;results.push({id:entry.id,kind:entry.kind,status:'skipped',reason:'保存失败，原分类已保留。'});}
    }
    const unknown=accepted.size-results.length;if(unknown>0)skipped+=unknown;
    persist(job);return {applied,skipped,results,job:snapshot(job)};
  }
  return {start,status:id=>snapshot(get(id)),latest:()=>latestId?snapshot(get(latestId)):null,apply,overview};
}
