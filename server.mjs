import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HttpError, field, openStore, validateAgent } from './lib/agents.mjs';
import { validateMessages } from './lib/models.mjs';
import {createConnections,readEnvironment} from './lib/connections.mjs';
import {openWorkspace,analytics,activityInRange,beijingDay,matchesAnalyticsScope,profilesMatch,validateProfile} from './lib/workspace.mjs';
import {createRunner} from './lib/runner.mjs';
import {createFileKnowledge} from './lib/file-knowledge.mjs';
import {createKnowledgeLinks} from './lib/knowledge-links.mjs';
import {createWebsiteImporter} from './lib/website-import.mjs';
import {createKnowledgeManagement} from './lib/knowledge-management.mjs';
import {createGovernanceJobs} from './lib/knowledge-governance-jobs.mjs';
import {createGovernanceConfig} from './lib/governance-config.mjs';
import {gzipSync} from 'node:zlib';
import {compactFileStatus,compactWorkspace,compactManagement} from './lib/bootstrap.mjs';

const atProject = path => fileURLToPath(new URL(path, import.meta.url));
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/chat', ['index.html', 'text/html; charset=utf-8']],
  ['/studio.css', ['studio.css', 'text/css; charset=utf-8']],
  ['/layout.css', ['layout.css', 'text/css; charset=utf-8']],
  ['/campus-theme.css', ['campus-theme.css', 'text/css; charset=utf-8']],
  ['/student-chat.css', ['student-chat.css', 'text/css; charset=utf-8']],
  ['/activity.js', ['activity.js', 'text/javascript; charset=utf-8']],
  ['/website-import.js', ['website-import.js', 'text/javascript; charset=utf-8']],
  ['/knowledge-manager.js', ['knowledge-manager.js', 'text/javascript; charset=utf-8']],
  ['/governance-config-ui.js', ['governance-config-ui.js', 'text/javascript; charset=utf-8']],
  ['/knowledge-categories.js', ['knowledge-categories.js', 'text/javascript; charset=utf-8']],
  ['/knowledge-manager.css', ['knowledge-manager.css', 'text/css; charset=utf-8']],
  ['/citations.js', ['citations.js', 'text/javascript; charset=utf-8']],
  ['/evidence-format.js', ['evidence-format.js', 'text/javascript; charset=utf-8']],
  ['/document-preview.js', ['document-preview.js', 'text/javascript; charset=utf-8']],
  ['/home-questions.js', ['home-questions.js', 'text/javascript; charset=utf-8']],
  ['/knowledge-scope.js', ['knowledge-scope.js', 'text/javascript; charset=utf-8']],
  ['/citations.css', ['citations.css', 'text/css; charset=utf-8']],
  ['/activity.css', ['activity.css', 'text/css; charset=utf-8']],
  ['/school-logo.png', ['school-logo.png', 'image/png']],
  ['/studio.js', ['studio.js', 'text/javascript; charset=utf-8']],
  ['/chat-stream.js', ['chat-stream.js', 'text/javascript; charset=utf-8']],
  ['/answer-renderer.js',['answer-renderer.js','text/javascript; charset=utf-8']],
  ['/vendor/marked.esm.js',['vendor/marked.esm.js','text/javascript; charset=utf-8']],
  ['/vendor/purify.es.mjs',['vendor/purify.es.mjs','text/javascript; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
]);
const docs=new Map([
  ['counselor-plan.html','text/html; charset=utf-8'],
  ['user-guide.html','text/html; charset=utf-8'],
  ['counselor-plan.md','text/markdown; charset=utf-8'],
  ['user-guide.md','text/markdown; charset=utf-8'],
  ['knowledge-template.json','application/json; charset=utf-8'],
  ['knowledge-collection-template.md','text/markdown; charset=utf-8'],
  ['docs.css','text/css; charset=utf-8'],
]);

const rules = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

function acceptsGzip(request) {
  const encodings=String(request?.headers['accept-encoding']||'').toLowerCase().split(',').map(value=>value.trim().split(';').map(part=>part.trim()));
  const gzip=encodings.find(([name])=>name==='gzip')||encodings.find(([name])=>name==='*');
  return Boolean(gzip)&&!gzip.slice(1).some(option=>/^q\s*=\s*0(?:\.0*)?$/.test(option));
}
function sendBuffer(res,status,type,buffer,{head=false}={}){
  const compressible=/^(?:text\/|application\/json)/i.test(type),headers={'Content-Type':type};
  if(compressible){headers.Vary='Accept-Encoding';if(buffer.length>=1024&&acceptsGzip(res.req)){const compressed=gzipSync(buffer,{level:4});if(compressed.length<buffer.length){buffer=compressed;headers['Content-Encoding']='gzip';}}}
  headers['Content-Length']=buffer.length;res.writeHead(status,headers);return res.end(head?undefined:buffer);
}
function json(res, status, payload) {
  return sendBuffer(res,status,'application/json; charset=utf-8',Buffer.from(JSON.stringify(payload),'utf8'));
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, '请求需要 JSON 内容。');
  }
  const maxBytes = 900_000;
  if (Number(req.headers['content-length']) > maxBytes) throw new HttpError(413, '请求内容过长。');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, '请求内容过长。');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '请求内容不是有效的 JSON。');
  }
}

function sendEvent(res, event) {
  return res.destroyed || res.write(JSON.stringify(event) + '\n');
}

async function readUpload(req){
  const type=req.headers['content-type']||'';
  if(!type.startsWith('multipart/form-data;'))throw new HttpError(415,'请选择文件上传。');
  const maximum=31*1024*1024;
  if(Number(req.headers['content-length'])>maximum)throw new HttpError(413,'上传文件过大，单个文件限30MB。');
  const chunks=[];let size=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})){size+=chunk.length;if(size>maximum)throw new HttpError(413,'上传内容过大。');chunks.push(chunk);}
  try{return await new Response(Buffer.concat(chunks),{headers:{'Content-Type':type}}).formData();}catch{throw new HttpError(400,'无法读取上传内容，请重新选择文件。');}
}

export function createServer({
  dataFile = atProject('./data/agents.json'),
  workspaceFile = join(dirname(dataFile),'workspace.json'),
  configFile = dataFile === atProject('./data/agents.json') ? atProject('./.env') : join(dirname(dataFile),'.env'),
  env = process.env,
  upstreamFetch = globalThis.fetch,
  readKnowledgePage,
  websiteOptions,
} = {}) {
  const store = openStore(dataFile);
  const connections = createConnections(configFile,env,upstreamFetch);
  const gateway = connections.gateway;
  const governanceConfig=createGovernanceConfig(dirname(workspaceFile));
  const workspace = openWorkspace(workspaceFile,gateway.providers,{governanceConfig,gateway});
  let knowledgeManagement;
  const fileKnowledge=createFileKnowledge({directory:dirname(workspaceFile),governanceConfig,gateway,validateFolder:id=>knowledgeManagement?.validateFolder(id)});
  knowledgeManagement=createKnowledgeManagement({directory:dirname(workspaceFile),workspace,fileKnowledge});
  const governanceJobs=createGovernanceJobs({knowledgeManagement,fileKnowledge,workspace,gateway,governanceConfig,directory:dirname(workspaceFile)});
  const knowledgeLinks = createKnowledgeLinks(fileKnowledge, readKnowledgePage);
  const websiteImporter = createWebsiteImporter(fileKnowledge, websiteOptions);
  const runningSessions = new Set();
  const runWorkflow = createRunner(workspace,store,gateway,fileKnowledge,runningSessions);
  return createHttpServer(async (req, res) => {
    for (const [name, value] of Object.entries(rules)) res.setHeader(name, value);
    const controller = new AbortController();
    res.once('close', () => controller.abort());

    try {
      const host = req.headers.host;
      if (!/^(?:localhost|127\.0\.0\.1|www\.foaiebot\.help)(?::\d{1,5})?$/i.test(host || '') ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)) {
        throw new HttpError(403, '工作台只接受本机同源请求。');
      }
      if (!req.url?.startsWith('/')) throw new HttpError(400, '无效的请求地址。');
      const {pathname:path,searchParams} = new URL(req.url, 'http://' + host);
      const method = req.method;
      const docName=path.startsWith('/docs/')?path.slice('/docs/'.length):'';
      if (docs.has(docName) && (method==='GET' || method==='HEAD')) {
        const content=await readFile(atProject('./docs/'+docName));
        return sendBuffer(res,200,docs.get(docName),content,{head:method==='HEAD'});
      }
      const asset = assets.get(path);
      if (asset && (method === 'GET' || method === 'HEAD')) {
        const content = await readFile(atProject('./public/' + asset[0]));
        return sendBuffer(res,200,asset[1],content,{head:method==='HEAD'});
      }
      if (path === '/api/providers' && method === 'GET') return json(res, 200, gateway.providers);
      if (path === '/api/bootstrap' && method === 'GET') return json(res,200,{providers:gateway.providers,agents:store.list(),workspace:compactWorkspace(workspace.snapshot()),fileKnowledge:compactFileStatus(fileKnowledge.status()),governance:governanceConfig.snapshot()});
      if (path === '/api/providers/reload' && method === 'POST') {
        await readJson(req);
        return json(res,200,connections.reload());
      }
      const connectionRoute = path.match(/^\/api\/providers\/([a-z0-9-]+)\/(config|test)$/);
      if (connectionRoute && method === 'POST') {
        const input = await readJson(req);
        const [,provider,action] = connectionRoute;
        return json(res,200,action === 'config' ? connections.save(provider,input) : await connections.test(provider,controller.signal));
      }
      if(path==='/api/governance-config'&&method==='GET')return json(res,200,governanceConfig.snapshot());
      if(path==='/api/governance-config/settings'&&method==='PUT')return json(res,200,governanceConfig.updateSettings(await readJson(req)));
      const configRoute=path.match(/^\/api\/governance-config\/(agents|workflows)(?:\/([a-zA-Z0-9-]+))?$/);
      if(configRoute){const [,resource,id]=configRoute;if(!id&&method==='POST')return json(res,201,governanceConfig.upsert(resource,null,await readJson(req)));if(id&&method==='PUT')return json(res,200,governanceConfig.upsert(resource,id,await readJson(req)));if(id&&method==='DELETE')return json(res,200,governanceConfig.remove(resource,id));}
      if (path === '/api/workspace' && method === 'GET') return json(res,200,workspace.snapshot());
      if (path === '/api/knowledge-management' && method === 'GET') {const data=governanceJobs.overview(knowledgeManagement.snapshot());return json(res,200,searchParams.get('compact')==='1'?compactManagement(data):data);}
      if(path==='/api/knowledge-governance/jobs'){
        if(method==='POST')return json(res,202,governanceJobs.start(await readJson(req)));
        if(method==='GET')return json(res,200,governanceJobs.latest());
      }
      const governanceRoute=path.match(/^\/api\/knowledge-governance\/jobs\/([a-zA-Z0-9-]+)(?:\/(apply))?$/);
      if(governanceRoute){
        if(!governanceRoute[2]&&method==='GET')return json(res,200,governanceJobs.status(governanceRoute[1]));
        if(governanceRoute[2]&&method==='POST')return json(res,200,governanceJobs.apply(governanceRoute[1],await readJson(req)));
      }
      if (path === '/api/knowledge-management/batch' && method === 'POST') return json(res,200,await knowledgeManagement.batch(await readJson(req)));
      const folderRoute=path.match(/^\/api\/knowledge-folders(?:\/([a-zA-Z0-9-]+))?$/);
      if(folderRoute){
        const id=folderRoute[1];
        if(!id&&method==='POST')return json(res,201,knowledgeManagement.create(await readJson(req)));
        if(id&&method==='PUT')return json(res,200,knowledgeManagement.update(id,await readJson(req)));
        if(id&&method==='DELETE')return json(res,200,await knowledgeManagement.remove(id));
      }
      if(path==='/api/file-knowledge/status'&&method==='GET')return json(res,200,fileKnowledge.status());
      if (path === '/api/file-knowledge/websites' && method === 'POST') {
        return json(res, 202, websiteImporter.start(await readJson(req)));
      }
      const websiteRoute = path.match(/^\/api\/file-knowledge\/websites\/([a-zA-Z0-9-]+)(?:\/(import|retry))?$/);
      if (websiteRoute) {
        const [,id,action] = websiteRoute;
        if (!action && method === 'GET') return json(res, 200, websiteImporter.status(id));
        if (action && method === 'POST') {
          const input = await readJson(req);
          if(action==='import')knowledgeManagement.validateFolder(input?.metadata?.folderId);
          return json(res, 202, action === 'retry' ? websiteImporter.retry(id) : websiteImporter.import(id,input));
        }
      }
      if (path === '/api/file-knowledge/links/preview' && method === 'POST') {
        const input = await readJson(req);
        return json(res, 200, await knowledgeLinks.preview(input?.url, controller.signal));
      }
      if (path === '/api/file-knowledge/links/import' && method === 'POST') {
        const input=await readJson(req);
        knowledgeManagement.validateFolder(input?.metadata?.folderId);
        return json(res, 201, await knowledgeLinks.import(input));
      }
      if(path==='/api/file-knowledge/documents'&&method==='GET')return json(res,200,await fileKnowledge.list());
      if(path==='/api/file-knowledge/documents'&&method==='POST'){
        const form=await readUpload(req);let metadata;try{metadata=JSON.parse(String(form.get('metadata')||'{}'));}catch{throw new HttpError(400,'文件信息格式无效。');}
        return json(res,201,await fileKnowledge.upload(form.get('file'),metadata));
      }
      const fileRoute=path.match(/^\/api\/file-knowledge\/documents\/([a-zA-Z0-9_-]+)(?:\/(parse|chunks|download))?$/);
      if(fileRoute){const [,id,action]=fileRoute;
        if(!action&&method==='PUT')return json(res,200,await fileKnowledge.update(id,await readJson(req)));
        if(!action&&method==='DELETE'){await fileKnowledge.remove(id);return res.writeHead(204).end();}
        if(action==='parse'&&method==='POST'){await readJson(req);return json(res,200,await fileKnowledge.parse(id));}
        if(action==='chunks'&&method==='GET')return json(res,200,await fileKnowledge.chunks(id,new URL(req.url,'http://'+host).searchParams.get('page')||1));
        if(action==='download'&&method==='GET'){
          const {response,filename}=await fileKnowledge.download(id);
          res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(filename)});
          try{for await(const part of response.body){if(res.destroyed)break;res.write(part);}}finally{res.end();}return;
        }
      }
      if (path === '/api/settings' && method === 'PUT') return json(res,200,workspace.settings(await readJson(req)));
      if (path === '/api/knowledge/import' && method === 'POST') {
        const input=await readJson(req);
        if(Array.isArray(input?.items))for(const item of input.items)knowledgeManagement.validateFolder(item?.folderId);
        const result=workspace.import(input?.items),plan=governanceConfig.plan();
        if(plan.settings.allowModelOnImport)void (async()=>{for(const id of result.ids)await workspace.enrichImported(id,plan);})().catch(()=>{});
        return json(res,201,{imported:result.imported});
      }
      if (path === '/api/run' && method === 'POST') {
        const input = await readJson(req);
        const streams = (req.headers.accept || '').split(',').some(type => type.trim().toLowerCase() === 'application/x-ndjson');
        if (!streams) return json(res,200,await runWorkflow(input,controller.signal));

        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
        });
        sendEvent(res, {type:'thinking'});
        // Keep reverse proxies connected while the knowledge search and reviewers are running.
        const heartbeat = setInterval(() => { if (!res.destroyed) res.write('\n'); }, 15000);
        try {
          const run = await runWorkflow(input,controller.signal,async text => {
            if (!sendEvent(res,{type:'delta',text})) await once(res,'drain',{signal:controller.signal});
          });
          sendEvent(res,{type:'done',run});
          return res.end();
        } finally {
          clearInterval(heartbeat);
        }
      }
      if (path === '/api/runs' && (method === 'GET' || method === 'DELETE')) {
        const runs = workspace.get().runs;
        if (method === 'GET' && !searchParams.size) return json(res,200,runs);
        const agentId = field(searchParams.get('agentId') ?? undefined,'智能体 ID',100,true);
        const profile = validateProfile(Object.fromEntries(searchParams));
        const selectedSession = searchParams.get('sessionId');
        const matches = session => session.every(run => run.agentId === agentId && profilesMatch(run.profile,profile));
        if (selectedSession !== null || method === 'DELETE') {
          const id = field(selectedSession ?? undefined,'会话 ID',100,true);
          const session = runs.filter(run => run.sessionId === id).reverse();
          if (!session.length || !matches(session)) throw new HttpError(404,'当前咨询范围内找不到这条会话。');
          if (method === 'DELETE') {
            if (runningSessions.has(id)) throw new HttpError(409,'该会话正在生成回复，请稍后再删除。');
            workspace.deleteSession(id);
            return res.writeHead(204).end();
          }
          const ordered=session.sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
          const enriched=await Promise.all(ordered.map(async run=>({...run,sources:await fileKnowledge.evidenceContexts(run.sources).catch(()=>run.sources||[])})));
          return json(res,200,enriched);
        }
        const sessions = new Map();
        for (const run of [...runs].reverse()) {
          if (!run.sessionId) continue;
          if (!sessions.has(run.sessionId)) sessions.set(run.sessionId,[]);
          sessions.get(run.sessionId).push(run);
        }
        const visible = [...sessions.values()].filter(matches);
        const query = field(searchParams.get('q') ?? undefined,'搜索词',100).replace(/\s+/g,' ').toLowerCase();
        const summaries = visible.flatMap(session => {
          session.sort((a,b) => a.createdAt.localeCompare(b.createdAt));
          const title = Array.from(session[0].question.replace(/\s+/g,' ').trim()).slice(0,80).join('');
          const summary = {sessionId:session[0].sessionId,title,updatedAt:session.at(-1).createdAt};
          if (!query) return [summary];
          for (let index=session.length-1; index>=0; index--) {
            const run = session[index];
            for (const [role,value] of [['user',run.question],['assistant',run.answer]]) {
              const text = (value || '').replace(/\s+/g,' ').trim();
              const offset = text.toLowerCase().indexOf(query);
              if (offset < 0) continue;
              const start = Math.max(0,offset-26);
              const end = Math.min(text.length,offset+query.length+58);
              const excerpt = (start ? '…' : '') + text.slice(start,end) + (end < text.length ? '…' : '');
              return [{...summary,match:{runId:run.id,role,excerpt}}];
            }
          }
          return [];
        }).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
        return json(res,200,summaries);
      }
      if (path === '/api/tickets' && method === 'GET') return json(res,200,workspace.get().tickets);
      if (path === '/api/analytics' && method === 'GET') return json(res,200,analytics(workspace.get()));
      const activity = path.match(/^\/api\/activity\/(analytics|runs|tickets|feedback)$/)?.[1];
      if (activity && method === 'GET') {
        const from = searchParams.get('from');
        const to = searchParams.get('to');
        const validDay = day => /^\d{4}-\d{2}-\d{2}$/.test(day || '') &&
          Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day;
        if (!validDay(from) || !validDay(to) || from > to) throw new HttpError(400,'请选择有效的起止日期。');
        const state = workspace.get();
        const runs = activityInRange(state.runs,{from,to});
        if (activity === 'feedback') {
          const rating = searchParams.get('rating');
          if (!['helpful','unhelpful'].includes(rating)) throw new HttpError(400,'请选择反馈类型。');
          const inScope = run => matchesAnalyticsScope(run,state.settings);
          const marked = runs.filter(run => run.feedback === rating && inScope(run));
          const runId = searchParams.get('runId');
          if (!runId) return json(res,200,marked.map(({id,question,createdAt}) => ({id,question,createdAt})));
          const selected = marked.find(run => run.id === runId);
          if (!selected) throw new HttpError(404,'这条反馈已更新或不在当前统计范围。');
          const session = (selected.sessionId ? state.runs.filter(run =>
            run.sessionId === selected.sessionId && run.agentId === selected.agentId && inScope(run)) : [selected])
            .reverse().sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
          return json(res,200,session.map(({id,question,answer,feedback,createdAt}) => ({id,question,answer,feedback,createdAt})));
        }
        const days = state.runs.map(run => beijingDay(run.createdAt)).filter(Boolean).sort();
        const earliest = days[0] || '';
        const retention = {earliest,limited:state.runs.length >= 500 && Boolean(earliest && from < earliest)};
        if (activity !== 'analytics') return json(res,200,{items:activityInRange(state[activity],{from,to}),retention});
        const filtered = {...state,runs,tickets:activityInRange(state.tickets,{from,to})};
        return json(res,200,{...analytics(filtered),retention});
      }
      const feedbackId=path.match(/^\/api\/runs\/([a-z0-9-]+)\/feedback$/)?.[1];
      if (feedbackId && method==='PUT') return json(res,200,workspace.feedback(feedbackId,(await readJson(req))?.rating));
      const ticketId=path.match(/^\/api\/tickets\/([a-z0-9-]+)$/)?.[1];
      if (ticketId && method==='PUT') return json(res,200,workspace.ticket(ticketId,await readJson(req)));
      const resourceMatch=path.match(/^\/api\/(specialists|workflows|knowledge)(?:\/([a-z0-9-]+))?$/);
      if (resourceMatch) {
        const [,resource,resourceId]=resourceMatch;
        if (!resourceId && method==='GET') return json(res,200,workspace.get()[resource]);
        if ((!resourceId && method==='POST') || (resourceId && method==='PUT')) {
          const input=await readJson(req);
          if(resource==='knowledge')knowledgeManagement.validateFolder(input?.folderId);
          const item=resourceId?workspace.update(resource,resourceId,input):workspace.create(resource,input);
          return json(res,resourceId?200:201,!resourceId&&resource==='knowledge'?await workspace.enrichImported(item.id):item);
        }
        if (resourceId && method==='DELETE') {
          if (resource==='workflows' && store.list().some(agent=>agent.workflowId===resourceId)) throw new HttpError(409,'此工作流仍被智能体使用，请先更换智能体的工作流。');
          workspace.delete(resource,resourceId);
          return res.writeHead(204).end();
        }
      }
      if (path === '/api/agents') {
        if (method === 'GET') return json(res, 200, store.list());
        if (method === 'POST') {
          const agent = validateAgent(await readJson(req), gateway.providers);
          return json(res, 201, store.create(agent));
        }
      }
      const id = path.match(/^\/api\/agents\/([a-z0-9-]+)$/)?.[1];
      if (id && method === 'PUT') {
        const agent = validateAgent(await readJson(req), gateway.providers);
        return json(res, 200, store.update(id, agent));
      }
      if (id && method === 'DELETE') {
        store.delete(id);
        return res.writeHead(204).end();
      }
      if (path === '/api/generate' && method === 'POST') {
        const input = await readJson(req);
        const brief = field(input?.brief, '智能体用途', 1200, true);
        const draft = await gateway.generate(input?.provider, brief, controller.signal);
        return json(res, 200, draft);
      }
      if (path === '/api/chat' && method === 'POST') {
        const input = await readJson(req);
        const agent = validateAgent(input?.agent, gateway.providers);
        const messages = validateMessages(input?.messages);
        const chunks = await gateway.chat(agent, messages, controller.signal);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
        res.flushHeaders();
        for await (const text of chunks) {
          if (controller.signal.aborted) return;
          sendEvent(res, { type: 'delta', text });
        }
        sendEvent(res, { type: 'done' });
        return res.end();
      }
      throw new HttpError(404, '找不到这个页面或接口。');
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) {
        sendEvent(res, { type: 'error', message: error instanceof HttpError ? error.message : '模型响应中断，请重试。' });
        return res.end();
      }
      if (error instanceof HttpError) return json(res, error.status, { error: error.message });
      console.error('工作台无法完成请求：' + (error.code || 'internal_error'));
      return json(res, 500, { error: '服务器无法完成请求，请查看运行窗口。' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const config = readEnvironment(atProject('./.env'));
  const port = Number(config.PORT || process.env.PORT || '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须在 1 到 65535 之间。');
  const server = createServer();
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? '端口 ' + port + ' 已被占用，请在 .env 中修改 PORT。' : error.message);
    process.exitCode = 1;
  });
  server.listen(port, '0.0.0.0', () => console.log('方格智能体工作台：http://127.0.0.1:' + port));
}
