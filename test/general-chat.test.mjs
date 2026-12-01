import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';

async function setup(t,options={}) {
  const directory=await mkdtemp(join(tmpdir(),'counselor-general-'));
  const server=createServer({dataFile:join(directory,'agents.json'),env:{},...options});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port;
  const request=async(path,method='GET',body)=>{
    const result=await fetch(base+'/api/'+path,{method,...(body && {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
    return {status:result.status,data:result.status===204?null:await result.json()};
  };
  request.configure=async changes=>{
    const agent=(await request('agents')).data[0];
    return request('agents/'+agent.id,'PUT',{...agent,...changes});
  };
  request.run=async(question,extra={})=>request('run','POST',{agentId:'counselor',question,profile:{},...extra});
  return request;
}

test('generic greeting is answered once by the saved main model without specialist calls or ticket',async t=>{
  const calls=[];
  const request=await setup(t,{
    env:{DEEPSEEK_API_KEY:'test-key'},
    upstreamFetch:async(_url,{body})=>{
      calls.push(JSON.parse(body));
      return Response.json({choices:[{message:{content:'你好！有什么我能帮你的吗？'},finish_reason:'stop'}]});
    },
  });
  await request.configure({provider:'deepseek',model:'custom-test-model',maxTokens:1024,temperature:0.2});
  const response=await request.run('你好');
  assert.equal(response.status,200);
  assert.equal(response.data.route,'general');
  assert.equal(response.data.needsHuman,false);
  assert.equal(response.data.mode,'live');
  assert.equal(response.data.modelCalls,1);
  assert.equal(response.data.answer,'你好！有什么我能帮你的吗？');
  assert.equal(calls.length,1);
  assert.equal(calls[0].model,'custom-test-model');
  assert.equal(calls[0].temperature,0.2);
  assert.equal(calls[0].max_tokens,1024);
  assert.deepEqual(calls[0].messages.at(-1),{role:'user',content:'你好'});
  assert.ok(calls[0].messages[0].content.includes('校内'));
  assert.ok(response.data.trace.some(step=>step.detail.includes('通用回应')));
  for (const question of ['你是谁','解释一下光合作用','老师你好']) {
    const next=await request.run(question);
    assert.equal(next.status,200);
    assert.equal(next.data.route,'general');
    assert.equal(next.data.modelCalls,1);
  }
  assert.equal(calls.length,4);
  assert.equal((await request('tickets')).data.length,0);
});

test('generic demo is visibly fixed and guide mode changes the main model instruction',async t=>{
  let system='';
  const request=await setup(t,{
    env:{DEEPSEEK_API_KEY:'test-key'},
    upstreamFetch:async(_url,{body})=>{
      system=JSON.parse(body).messages[0].content;
      return Response.json({choices:[{message:{content:'可以聊一点，也欢迎继续问校园事务。'}}]});
    },
  });
  const demo=(await request.run('给我讲个笑话')).data;
  assert.equal(demo.route,'general');
  assert.equal(demo.mode,'demo');
  assert.equal(demo.modelCalls,0);
  assert.match(demo.answer,/本地演示/);
  assert.equal(demo.needsHuman,false);
  await request.configure({provider:'deepseek',offTopicMode:'guide'});
  const reply=await request.run('介绍一下太阳系');
  assert.equal(reply.status,200);
  assert.equal(reply.data.route,'general');
  assert.match(system,/简短承接/);
  assert.match(system,/引导/);
  assert.equal((await request('tickets')).data.length,0);
});

test('unknown campus facts and contextual followups never become ungrounded generic generation',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:()=>assert.fail('Campus facts require knowledge')});
  await request.configure({provider:'deepseek'});
  for (const question of [
    '学校教务处的电话是多少？','你好，奖学金申请什么时候截止？','转专业要什么材料？',
    '图书馆几点开门？','王老师的号码是多少？','宿舍晚上关门时间？','What is the university scholarship deadline?',
  ]) {
    const response=await request.run(question);
    assert.equal(response.status,200);
    assert.equal(response.data.needsHuman,true);
    assert.notEqual(response.data.route,'general');
    assert.equal(response.data.modelCalls,0);
  }
  const first=(await request.run('竞赛报名怎么操作？')).data;
  for (const question of ['那什么时候呢？','需要什么？','要带什么呢？']) {
    const next=(await request.run(question,{sessionId:first.sessionId})).data;
    assert.notEqual(next.route,'general');
    assert.equal(next.needsHuman,true);
  }
});

test('general followups retain same-session context while disabled mode preserves fallback',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
    calls.push(JSON.parse(body));return Response.json({choices:[{message:{content:'太阳系由太阳及围绕它运行的天体组成。'}}]});
  }});
  await request.configure({provider:'deepseek'});
  const first=(await request.run('介绍一下太阳系')).data;
  const second=(await request.run('那有多少颗行星？',{sessionId:first.sessionId})).data;
  assert.equal(second.route,'general');
  assert.equal(calls.length,2);
  assert.ok(calls[1].messages.some(message=>message.role==='user'&&message.content==='介绍一下太阳系'));
  await request.configure({offTopicMode:'disabled'});
  const disabled=(await request.run('你好')).data;
  assert.equal(disabled.needsHuman,true);
  assert.notEqual(disabled.route,'general');
  assert.equal(calls.length,2);
  assert.equal((await request.configure({offTopicMode:'anything'})).status,400);
});

test('generic response cannot silently fall back to demo when its selected model lacks a key',async t=>{
  const request=await setup(t,{upstreamFetch:()=>assert.fail('No key should stop locally')});
  await request.configure({provider:'deepseek'});
  const response=await request.run('你好');
  assert.equal(response.status,409);
  assert.match(response.data.error,/密钥|API Key/);
  const runs=(await request('runs')).data;
  assert.equal(runs[0].status,'error');
  assert.equal(runs[0].modelCalls,0);
  assert.equal((await request('tickets')).data.length,0);
});

test('evidence challenges re-retrieve campus facts and explicit new campus topics replace the prior topic',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
    calls.push(JSON.parse(body));return Response.json({choices:[{message:{content:'测试回答[1]'}}]});
  }});
  await request.configure({provider:'deepseek'});
  await request('knowledge','POST',{title:'论文加分细则',category:'通知',content:'学业奖学金论文加分分值表：A级20分；作者排名按N、N/2计分。',enabled:true});
  const first=(await request.run('奖学金申请需要什么材料？')).data;
  const second=(await request.run('那学业奖学金的论文怎么加分？细则是什么？',{sessionId:first.sessionId})).data;
  assert.equal(second.contextQuestion,'那学业奖学金的论文怎么加分？细则是什么？');
  for(const question of ['你看不到具体的分值表吗','但是我pdf里是有的呀']){
    const result=(await request.run(question,{sessionId:first.sessionId})).data;
    assert.equal(result.route,'knowledge');assert.equal(result.modelCalls,3);assert.ok(result.sources.length);
    assert.match(result.contextQuestion,/论文/);
    assert.equal(result.trace.find(step=>step.type==='retrieve').status,'completed');
  }
  assert.match(calls.at(-1).messages[0].content,/不得推断整份PDF没有/);
  const greeting=(await request.run('你好',{sessionId:first.sessionId})).data;assert.equal(greeting.route,'general');
  const newTopic=(await request.run('那转专业要什么材料？',{sessionId:first.sessionId})).data;
  assert.equal(newTopic.contextQuestion,'那转专业要什么材料？');assert.notEqual(newTopic.route,'general');
});

test('explicit manual routing still takes priority over general responses',async t=>{
  const request=await setup(t,{upstreamFetch:()=>assert.fail('Handoff should not call a model')});
  const response=(await request.run('你好，请转人工')).data;
  assert.equal(response.needsHuman,true);
  assert.notEqual(response.route,'general');
  assert.equal(response.modelCalls,0);
});

for (const offTopicMode of ['brief','guide']) {
  test('generic '+offTopicMode+' routing ignores coincidental matches in a nonempty campus knowledge base',async t=>{
    const calls=[];
    const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
      calls.push(JSON.parse(body));
      return Response.json({choices:[{message:{content:'你好！我可以帮你聊聊问题或查询校园事务。'}}]});
    }});
    await request('knowledge','POST',{
      title:'迎新常见问题',category:'常见问题',content:'你好，同学。欢迎来到学校，请按迎新安排办理报到。',
      source:'回归测试资料，不是实际校规',enabled:true,
    });
    await request.configure({provider:'deepseek',offTopicMode});
    const response=await request.run('你好');
    assert.equal(response.status,200);
    assert.equal(response.data.route,'general');
    assert.equal(response.data.modelCalls,1);
    assert.equal(calls.length,1);
    assert.deepEqual(response.data.sources,[]);
    assert.equal(response.data.needsHuman,false);
    assert.equal(response.data.trace.find(step=>step.type==='retrieve').status,'skipped');
    assert.ok(response.data.trace.filter(step=>['agent','parallel'].includes(step.type)).every(step=>step.status==='skipped'));
    assert.equal((await request('tickets')).data.length,0);
    assert.deepEqual(calls[0].messages.at(-1),{role:'user',content:'你好'});
    assert.ok(!calls[0].messages.some(message=>message.content.includes('欢迎来到学校，请按迎新安排办理报到')));
  });
}

test('a custom handoff condition still overrides generic intent after skipped knowledge nodes',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:()=>assert.fail('Manual condition must override generic reply')});
  await request('knowledge','POST',{title:'欢迎语',category:'常见问题',content:'你好，同学。请阅读迎新说明。',enabled:true});
  const workflow=(await request('workflows')).data[0];
  const condition=workflow.nodes.find(node=>node.type==='condition');
  condition.keywords='你好';
  workflow.nodes=workflow.nodes.filter(node=>node.id!==condition.id);
  workflow.nodes.splice(workflow.nodes.length-1,0,condition);
  assert.equal((await request('workflows/'+workflow.id,'PUT',workflow)).status,200);
  await request.configure({provider:'deepseek',offTopicMode:'guide'});
  const response=await request.run('你好');
  assert.equal(response.status,200);
  assert.equal(response.data.route,'handoff');
  assert.equal(response.data.modelCalls,0);
  assert.equal(response.data.needsHuman,true);
  assert.equal((await request('tickets')).data.length,1);
});
