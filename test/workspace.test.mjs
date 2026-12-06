import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';

async function setup(t, overrides={}) {
  const directory=await mkdtemp(join(tmpdir(),'counselor-test-'));
  const server=createServer({dataFile:join(directory,'agents.json'),env:{},...overrides});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  return async(path,method='GET',body)=>{
    const response=await fetch(base+'/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:response.status===204?null:await response.json()};
  };
}
const item={title:'测试奖学金办理',category:'办事流程',content:'测试奖学金申请需要提交申请表与成绩单。',source:'测试材料，非实际校规',school:'测试大学',college:'计算机学院',major:'软件工程',grade:'2026',enabled:true};
const profile={school:'测试大学',college:'计算机学院',major:'软件工程',grade:'2026',studentId:'anonymous-1'};

test('workspace starts with one counselor, a runnable workflow and empty knowledge',async t=>{
  const request=await setup(t);
  const workspace=await request('workspace');
  assert.equal(workspace.status,200);
  assert.equal(workspace.data.knowledge.length,0);
  assert.equal(workspace.data.settings.cohortSize,60);
  const agents=(await request('agents')).data;
  assert.equal(agents.length,1);
  assert.equal(agents[0].id,'counselor');
  const run=await request('run','POST',{agentId:'counselor',question:'教务处电话是多少？',profile});
  assert.equal(run.status,200);
  assert.equal(run.data.needsHuman,true);
  assert.equal(run.data.sources.length,0);
  assert.match(run.data.answer,/资料|确认/);
  assert.equal((await request('tickets')).data.length,1);
});

test('knowledge retrieval isolates scope, uses expired references and excludes disabled or future documents',async t=>{
  const request=await setup(t);
  const created=(await request('knowledge','POST',item)).data;
  const expired=(await request('knowledge','POST',{...item,title:'过期资料',validTo:'2020-01-01'})).data;
  await request('knowledge','POST',{...item,title:'停用资料',enabled:false});
  await request('knowledge','POST',{...item,title:'未来资料',validFrom:'2099-01-01'});
  await request('knowledge','POST',{...item,title:'其他学校',school:'其他大学'});
  const run=(await request('run','POST',{agentId:'counselor',question:'奖学金申请需要什么？',profile})).data;
  assert.deepEqual(run.sources.map(source=>source.id),[created.id]);
  assert(!run.answer.includes('以下内容仅供参考'));
  assert.match(run.answer,/申请表/);
  assert.equal(run.mode,'demo');
  await request('knowledge/'+created.id,'DELETE');
  const oldOnly=(await request('run','POST',{agentId:'counselor',question:'奖学金申请需要什么？',profile})).data;
  assert.deepEqual(oldOnly.sources.map(source=>source.id),[expired.id]);
  assert.match(oldOnly.answer,/^\*\*参考提醒：《过期资料》已于 2020 年 1 月失效。以下内容仅供参考。\*\*/);
  const unspecified=(await request('run','POST',{agentId:'counselor',question:'奖学金申请需要什么？',profile:{}})).data;
  assert.equal(unspecified.sources.length,0);
  assert.equal(unspecified.needsHuman,false);
  assert.equal(unspecified.route,'clarify');
  assert.match(unspecified.answer,/当前咨询范围暂时没有适用资料/);
});

test('workflow validation rejects broken references before calling a provider',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'secret'},upstreamFetch:()=>assert.fail('Invalid workflow called upstream')});
  const bad=await request('workflows','POST',{name:'坏流程',nodes:[{id:'s',type:'start',label:'开始'},{id:'a',type:'agent',label:'助手',agentId:'missing'},{id:'e',type:'end',label:'结束'}]});
  assert.equal(bad.status,400);
  const work=(await request('workspace')).data;
  const role=work.specialists[0];
  await request('specialists/'+role.id,'PUT',{...role,enabled:false});
  const run=await request('run','POST',{agentId:'counselor',question:'奖学金',profile});
  assert.equal(run.status,400);
});

test('knowledge import is atomic, settings and numeric parameters validate ranges',async t=>{
  const request=await setup(t);
  assert.equal((await request('knowledge/import','POST',{items:[item,{...item,title:''}]})).status,400);
  assert.equal((await request('knowledge')).data.length,0);
  assert.equal((await request('knowledge/import','POST',{items:[item]})).data.imported,1);
  assert.equal((await request('settings','PUT',{cohortSize:-1})).status,400);
  const counselor=(await request('agents')).data[0];
  assert.equal((await request('agents/counselor','PUT',{...counselor,temperature:5})).status,400);
  assert.equal((await request('agents/counselor','PUT',{...counselor,historyTurns:2.5})).status,400);
});

test('session scope cannot change; feedback and human resolution affect analytics',async t=>{
  const request=await setup(t);
  const first=(await request('run','POST',{agentId:'counselor',question:'竞赛报名？',profile})).data;
  assert.equal((await request('run','POST',{agentId:'counselor',sessionId:first.sessionId,question:'继续',profile:{...profile,studentId:'another'}})).status,400);
  const second=(await request('run','POST',{agentId:'counselor',sessionId:first.sessionId,question:'需要什么材料？',profile})).data;
  assert.equal(second.sessionId,first.sessionId);
  assert.equal((await request('runs/'+first.id+'/feedback','PUT',{rating:'helpful'})).status,200);
  const tickets=(await request('tickets')).data;
  await request('tickets/'+tickets[0].id,'PUT',{status:'resolved',note:'已线下答复'});
  const analytics=(await request('analytics')).data;
  assert.equal(analytics.totalRuns,2);
  assert.equal(analytics.totalSessions,1);
  assert.equal(analytics.activeStudents,1);
  assert.equal(analytics.helpful,1);
  assert.equal(analytics.unresolved,1);
  assert.equal(analytics.demoRuns,2);
});

test('parallel specialists really call models and final review receives their outputs and parameters',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'secret'},upstreamFetch:async(url,{body})=>{
    const call=JSON.parse(body); calls.push(call);
    return Response.json({choices:[{message:{content:'审核结果：申请表和成绩单。[1]'}}],usage:{prompt_tokens:10,completion_tokens:8,total_tokens:18}});
  }});
  await request('knowledge','POST',item);
  const agent=(await request('agents')).data[0];
  await request('agents/counselor','PUT',{...agent,provider:'deepseek',temperature:.2,maxTokens:1024});
  const result=await request('run','POST',{agentId:'counselor',question:'奖学金申请需要什么？',profile});
  assert.equal(result.status,200);
  assert.equal(calls.length,3);
  assert.equal(result.data.mode,'live');
  assert.equal(calls[0].temperature,.2);
  assert.equal(calls[0].max_tokens,1024);
  assert.ok(calls[2].messages.some(message=>message.content.includes('审核结果：申请表和成绩单。')));
  assert.equal(result.data.trace.filter(node=>node.type==='parallel')[0].status,'completed');
});

test('analytics applies configured cohort scope and explicit historical queries label expired notices',async t=>{
  const request=await setup(t);
  const expired=(await request('knowledge','POST',{...item,category:'通知',title:'往年竞赛报名通知',content:'2022 年历史竞赛于 2022 年 5 月报名。',validTo:'2022-06-01'})).data;
  const contact=(await request('knowledge','POST',{...item,category:'通讯录',title:'旧竞赛办公室电话',validTo:'2022-06-01'})).data;
  const historical=(await request('run','POST',{agentId:'counselor',question:'查询往年竞赛报名的历史通知',profile})).data;
  assert(historical.sources.some(source=>source.id===expired.id));
  assert(!historical.sources.some(source=>source.id===contact.id));
  assert.equal(historical.sources[0].historical,true);
  assert.match(historical.answer,/历史资料/);
  const current=(await request('run','POST',{agentId:'counselor',sessionId:historical.sessionId,question:'现在的竞赛报名？',profile})).data;
  assert(current.sources.some(source=>source.id===expired.id));
  assert.match(current.answer,/^\*\*参考提醒：.*2022 年 6 月失效.*以下内容仅供参考。\*\*/);
  await request('run','POST',{agentId:'counselor',question:'请问怎么报名？',profile:{...profile,major:'其他专业',studentId:'other'}});
  await request('settings','PUT',{...profile,cohortSize:60});
  const stats=(await request('analytics')).data;
  assert.equal(stats.totalRuns,2);
  assert.equal(stats.activeStudents,1);
  assert.equal(stats.unresolved,0);
});

test('real model answers to expired documents receive a persistent bold notice and explicit reference instructions',async t=>{
  const calls=[];
  const request=await setup(t,{
    env:{DEEPSEEK_API_KEY:'synthetic-key'},
    upstreamFetch:async(_url,{body})=>{
      calls.push(JSON.parse(body));
      return Response.json({choices:[{message:{content:'申请需要提交申请表与成绩单。[1]'}}]});
    },
  });
  await request('knowledge','POST',{...item,title:'旧版奖学金办法',validTo:'2024-09-30'});
  const [agent]=(await request('agents')).data;
  await request('agents/'+agent.id,'PUT',{...agent,provider:'deepseek'});
  const first=(await request('run','POST',{agentId:agent.id,question:'奖学金需要交什么材料？',profile})).data;
  assert.equal(first.mode,'live');
  assert.equal(first.needsHuman,false);
  assert.match(first.answer,/^\*\*参考提醒：《旧版奖学金办法》已于 2024 年 9 月失效。以下内容仅供参考。\*\*\n\n申请需要提交/);
  for(const call of calls) assert.match(call.messages[0].content,/不因过期而整段拒答/);
  const followup=(await request('run','POST',{agentId:agent.id,sessionId:first.sessionId,question:'那要带什么？',profile})).data;
  assert.match(followup.answer,/^\*\*参考提醒：.*2024 年 9 月失效/);
  assert.equal((await request('runs')).data.find(run=>run.id===first.id).answer,first.answer);
});

test('truncated model answers disclose their incompleteness',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'secret'},upstreamFetch:async()=>Response.json({choices:[{message:{content:'这是未完成的答案'},finish_reason:'length'}]})});
  await request('knowledge','POST',item);
  const agent=(await request('agents')).data[0];
  await request('agents/counselor','PUT',{...agent,provider:'deepseek'});
  const result=(await request('run','POST',{agentId:'counselor',question:'奖学金申请需要什么？',profile})).data;
  assert.match(result.answer,/长度上限/);
});

test('all model credentials are checked before a parallel node can spend a call',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'secret'},upstreamFetch:()=>assert.fail('Missing Ark key must reject before any live request')});
  await request('knowledge','POST',item);
  const state=(await request('workspace')).data;
  await request('specialists/notice-guide','PUT',{...state.specialists[0],provider:'deepseek'});
  await request('specialists/procedure-guide','PUT',{...state.specialists[1],provider:'doubao'});
  const result=await request('run','POST',{agentId:'counselor',question:'奖学金申请',profile});
  assert.equal(result.status,409);
});

test('independent specialists start concurrently and a failed branch waits for its sibling',async t=>{
  let calls=0;
  let finishSibling;
  let releaseStarted;
  const bothStarted=new Promise(resolve=>releaseStarted=resolve);
  const sibling=new Promise(resolve=>finishSibling=resolve);
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'secret'},upstreamFetch:async()=>{
    calls++;
    if (calls===1) return new Response('',{status:500});
    releaseStarted();
    await sibling;
    return Response.json({choices:[{message:{content:'已完成的并行分析'}}]});
  }});
  await request('knowledge','POST',item);
  const agent=(await request('agents')).data[0];
  await request('agents/counselor','PUT',{...agent,provider:'deepseek'});
  let settled=false;
  const running=request('run','POST',{agentId:'counselor',question:'奖学金申请',profile}).then(result=>{settled=true;return result;});
  await bothStarted;
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(settled,false);
  finishSibling();
  assert.equal((await running).status,502);
  assert.equal((await request('runs')).data[0].status,'error');
});
