import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';
import {isPublicQuestion,webQuery,webSources} from '../lib/web-search.mjs';
test('asking to register for a campus career competition uses campus knowledge',()=>{
 assert.equal(isPublicQuestion('大学生职业规划大赛院赛怎么报名？'),false);
 assert.equal(isPublicQuestion('职业规划如何入门？'),true);
});
async function setup(t,{failure=false,empty=false}={}){
 const dir=await mkdtemp(join(tmpdir(),'student-web-')),calls=[];
 const server=createServer({dataFile:join(dir,'agents.json'),env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(url,{body})=>{
  const request=JSON.parse(body);calls.push({url,request});
  if(url.endsWith('/tools/search'))return failure?new Response('private-provider-error',{status:429}):Response.json({results:empty?[]:[{title:'CCF 官网目录',url:'https://www.ccf.org.cn/Academic_Evaluation/AI/',content:'CCF A类人工智能会议示例：AAAI、IJCAI。',summary:'来自官网的公开分类信息。'}]});
  return Response.json({choices:[{message:{content:'CCF-A 是目录中的 A 类。会议示例可查官网[1]。'},finish_reason:'stop'}]});
 }});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
 const api=async(path,method='GET',body)=>{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method,...(body&&{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});assert.equal(response.status,200);return response.json();};
 const agent=(await api('agents'))[0];await api('agents/'+agent.id,'PUT',{...agent,provider:'deepseek'});
 const workspace=await api('workspace');await api('settings','PUT',{...workspace.settings,webSearchEnabled:true});
 return {api,calls,agent,run:(question,extra={})=>api('run','POST',{agentId:agent.id,question,profile:{},...extra})};
}
test('public concept followup searches real web endpoint and uses cited sources, not a campus-policy refusal',async t=>{
 const f=await setup(t);await f.run('奖学金申请要什么材料？');const first=(await f.api('runs'))[0];
 const result=await f.run('那什么是CCFA啊？有哪些会议',{sessionId:first.sessionId});
 assert.equal(result.route,'web');assert.equal(result.webSearch.status,'completed');assert.equal(result.modelCalls,1);assert.equal(result.needsHuman,false);assert.equal(result.sources[0].engine,'web');
 const search=f.calls.find(call=>call.url.endsWith('/tools/search'));assert.equal(search.request.need_content,true);assert.match(search.request.query,/site:ccf.org.cn/);assert.ok(!search.request.query.includes('奖学金'));
 const completion=f.calls.at(-1).request;assert.ok(completion.messages.some(message=>message.content.includes('以下是本轮真实联网检索结果')));assert.match(completion.messages[0].content,/资料未收录不是拒答理由/);
});
test('search failure gives a concept answer and accurately reports failure without leaking provider details',async t=>{
 const f=await setup(t,{failure:true}),result=await f.run('CCF-A有哪些会议？');
 assert.equal(result.route,'general');assert.equal(result.webSearch.status,'error');assert.equal(result.modelCalls,1);assert.match(result.answer,/联网搜索暂未成功/);assert.ok(!JSON.stringify(result).includes('private-provider-error'));assert.equal(result.needsHuman,false);
});
test('no results never counts as successful web grounding',async t=>{
 const f=await setup(t,{empty:true}),result=await f.run('CCF-A有哪些会议？');assert.equal(result.route,'general');assert.equal(result.webSearch.status,'empty');assert.deepEqual(result.sources,[]);
});
test('greetings, disabled search, private identifiers and explicit handoff do not trigger search',async t=>{
 const f=await setup(t);await f.run('你好');await f.run('推荐方案，我的学号是123456789');await f.run('请转人工，CCFA有哪些会议');assert.ok(!f.calls.some(call=>call.url.endsWith('/tools/search')));
 const workspace=await f.api('workspace');await f.api('settings','PUT',{...workspace.settings,webSearchEnabled:false});await f.run('CCF-A有哪些会议');assert.ok(!f.calls.some(call=>call.url.endsWith('/tools/search')));
});
test('web routing preserves local award rules and filters unsafe source URLs',()=>{
 assert.equal(isPublicQuestion('CCF-A是什么？有哪些会议？'),true);assert.equal(isPublicQuestion('CCF-A在本校奖学金怎么加分？'),false);assert.equal(isPublicQuestion('介绍我校奖学金申请资格'),false);assert.equal(webQuery('我的学号12345678，推荐哪些比赛？'),'');
 assert.equal(webSources([{url:'javascript:alert(1)'},{url:'http://127.0.0.1/x'},{url:'https://user:password@example.com'},{url:'https://www.ccf.org.cn',title:'官方'}]).length,1);
});
