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

test('all model branches receive the selected education level without asking for it again',async t=>{
  const prompts=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
    prompts.push(JSON.parse(body).messages[0].content);
    return Response.json({choices:[{message:{content:'已记录。'}}]});
  }});
  await request.configure({provider:'deepseek'});
  const profile={educationLevel:'master',scopeMode:'school'};
  assert.equal((await request.run('介绍一下光合作用',{profile})).status,200);
  await request('knowledge','POST',{title:'奖学金要求',category:'通知',content:'硕士研究生须提交申请表。',educationLevels:['master']});
  assert.equal((await request.run('奖学金要什么材料？',{profile})).status,200);
  assert.ok(prompts.length>1);
  for(const prompt of prompts) assert.match(prompt,/硕士研究生.{0,28}不.{0,8}询问/);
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

test('switching campus topics in one session isolates model history; short followups keep the new topic',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
    calls.push(JSON.parse(body).messages);
    return Response.json({choices:[{message:{content:'已根据本轮资料回答。[1]'}}]});
  }});
  await request.configure({provider:'deepseek'});
  const firstQuestion='奖学金怎么评定？';
  const nextQuestion='去校医院看病什么流程？';
  await request('knowledge','POST',{title:'奖学金评定细则',content:'本科生奖学金以学业成绩和综合表现评定。',category:'通知'});
  await request('knowledge','POST',{title:'校医院就诊指南',content:'去校医院看病，须先凭校园卡挂号。',category:'办事流程'});
  const first=(await request.run(firstQuestion)).data;
  calls.length=0;
  const {sessionId}=first;
  const next=(await request.run(nextQuestion,{sessionId})).data;
  assert.equal(next.contextQuestion,nextQuestion);
  assert.ok(calls.length);
  assert.ok(calls.every(messages=>!messages.some(m=>m.role==='user' && m.content===firstQuestion)));
  const followup='那需要带什么材料？';
  calls.length=0;
  const third=(await request.run(followup,{sessionId})).data;
  assert.equal(third.contextQuestion,nextQuestion);
  assert.ok(calls.length);
  assert.ok(calls.every(messages=>messages.some(m=>m.role==='user' && m.content===nextQuestion)));
  assert.ok(calls.every(messages=>!messages.some(m=>m.role==='user' && m.content===firstQuestion)));
  const fourth=(await request.run('具体什么时候去？',{sessionId})).data;
  assert.equal(fourth.contextQuestion,nextQuestion);
  const change='那奖学金的资料里写了分数要求吗？';
  assert.equal((await request.run(change,{sessionId})).data.contextQuestion,change);
});

test('a doctoral followup narrows scholarship evidence without assigning a degree to the student',async t=>{
  const request=await setup(t);
  const profile={school:'华中师范大学',college:'人工智能教育学部',scopeMode:'college'};
  const base={school:profile.school,scopeLevel:'school',category:'通知'};
  const both=await request('knowledge','POST',{...base,title:'研究生学业奖学金评审工作通知',source:'https://zizhu.ccnu.edu.cn/info/1071/7146.htm',
    educationLevels:['master','doctor'],content:'研究生学业奖学金：博士生按照本项博士生标准评定。'});
  const undergrad=await request('knowledge','POST',{...base,title:'本科生国家奖学金评定办法',source:'https://zizhu.ccnu.edu.cn/info/1071/7066.htm',
    educationLevels:['undergraduate'],content:'本科生奖学金须满足本科生评定要求。'});
  const first=(await request.run('奖学金怎么评定？',{profile})).data;
  assert.deepEqual(new Set(first.sources.map(x=>x.id)),new Set([both.data.id,undergrad.data.id]));
  const next=(await request.run('那博士呢？',{profile,sessionId:first.sessionId})).data;
  assert.equal(next.contextQuestion,first.question);
  assert.equal(next.profile.educationLevel,'');
  assert.deepEqual(next.sources.map(x=>x.id),[both.data.id]);
  const after=(await request.run('需满足哪些条件？',{profile,sessionId:first.sessionId})).data;
  assert.deepEqual(after.sources.map(x=>x.id),[both.data.id]);
  const reset=(await request.run(first.question,{profile,sessionId:first.sessionId})).data;
  assert.equal(reset.sources.length,2);
});

test('scholarship overview gives each specialist the audience and issuing scope of each source and dates the notice',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
    calls.push(JSON.parse(body).messages);
    return Response.json({choices:[{message:{content:'测试回答。'}}]});
  }});
  await request.configure({provider:'deepseek'});
  const profile={school:'华中师范大学',college:'人工智能教育学部'};
  await request('knowledge','POST',{...profile,scopeLevel:'college',title:'院内评审说明',source:'https://foaie.ccnu.edu.cn/info/1046/14813.htm',
    educationLevels:['undergraduate'],category:'通知',content:'国家奖学金按院内评审程序推选。'});
  await request('knowledge','POST',{school:profile.school,scopeLevel:'school',title:'全校评奖通知',source:'https://zizhu.ccnu.edu.cn/info/1071/7146.htm',
    educationLevels:['master','doctor'],category:'通知',content:'研究生学业奖学金根据校级要求分层分类组织。'});
  const run=(await request.run('奖学金怎么评定？',{profile})).data;
  assert.equal(run.sources.length,2);
  assert.equal(calls.length,3);
  for(const messages of calls){
    const facts=messages.at(-1).content;
    assert.match(facts,/院内评审说明\n适用范围：院级（人工智能教育学部）\n适用对象：本科生/);
    assert.match(facts,/全校评奖通知\n适用范围：校级（华中师范大学）\n适用对象：硕士研究生、博士研究生/);
    const instructions=messages[0].content;
    assert.match(instructions,/分别概括本科生、硕士研究生、博士研究生/);
    assert.match(instructions,/今天是\d{4}-\d{2}-\d{2}/);
  }
  calls.length=0;
  await request.run('那博士呢？',{profile,sessionId:run.sessionId});
  assert.ok(calls.length);
  assert.ok(calls.every(messages=>!messages[0].content.includes('分别概括本科生')));
});

test('ambiguous 学历表 asks one clarifying question even with contest evidence, then searches the selected meaning',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
    calls.push(JSON.parse(body).messages);
    return Response.json({choices:[{message:{content:'根据本轮资料回复。'}}]});
  }});
  await request.configure({provider:'deepseek'});
  const contest='职业规划大赛院赛报名通知';
  for (const [title,content] of [[contest,'请在学校平台填写职业规划大赛院赛报名表，附个人学历。'],['学校校历','学校官网的校历提供学年开学、放假安排。'],['个人学历证明查询','学校毕业生可通过学信网查询个人学历信息。']]){
    assert.equal((await request('knowledge','POST',{title,content,category:'通知'})).status,201);
  }
  const previous=(await request.run('职业规划大赛院赛怎么报名？')).data;
  for(const [sessionId,choice,expected] of [[previous.sessionId,'前者','学校校历'],[undefined,'后者','个人学历证明查询'],
    [undefined,'我指的是校历','学校校历'],[undefined,'我是说学历证明','个人学历证明查询']]){
    calls.length=0;
    const ambiguous=(await request.run('学校的学历表',{sessionId})).data;
    assert.equal(ambiguous.route,'clarify');
    assert.equal(ambiguous.knowledgeStatus?.reason,'ambiguous_topic');
    assert.equal(ambiguous.needsHuman,false);
    assert.equal(ambiguous.modelCalls,0);
    assert.deepEqual(ambiguous.sources,[]);
    assert.match(ambiguous.answer,/校历.*学历证明/);
    const answer=(await request.run(choice,{sessionId:ambiguous.sessionId})).data;
    assert.ok(answer.sources.some(item=>item.title===expected));
    assert.ok(!answer.sources.some(item=>item.title===contest));
    assert.ok(calls.length);
    assert.ok(calls.every(messages=>!messages.some(m=>m.content.includes('职业规划'))));
    assert.ok(calls.every(messages=>messages.at(-1).content.split('学生问题：').at(-1).includes(expected==='学校校历'?'校历':'学历证明')));
    const continued=(await request.run('具体在哪查？',{sessionId:ambiguous.sessionId})).data;
    assert.equal(continued.contextQuestion,answer.contextQuestion);
  }
});

test('a referenced form follows only the current topic and later questions can build on that specific form',async t=>{
  const request=await setup(t);
  await request('knowledge','POST',{category:'通知',title:'机器人竞赛报名说明',content:'机器人竞赛分为报名和审核环节，参赛学生按通知报名。'});
  const form=(await request('knowledge','POST',{category:'通知',title:'机器人竞赛报名表下载与提交',content:'机器人竞赛报名表可在附件下载，填妥后交给团队指导老师。'})).data;
  const first=(await request.run('机器人竞赛怎么报名？')).data;
  const second=(await request.run('报名表在哪里下载？',{sessionId:first.sessionId})).data;
  assert.equal(second.contextQuestion,first.question);
  assert.ok(second.sources.some(item=>item.id===form.id));
  const third=(await request.run('交给谁？',{sessionId:first.sessionId})).data;
  assert.equal(third.contextQuestion,first.question);
  assert.ok(third.sources.some(item=>item.id===form.id));
  for (const followup of ['报名什么时候截止？','还有哪些要求？']) {
    const reply=(await request.run(followup,{sessionId:first.sessionId})).data;
    assert.equal(reply.contextQuestion,first.question);
  }
  const independent='另外，怎么查询图书馆的开放时间？';
  const next=(await request.run(independent,{sessionId:first.sessionId})).data;
  assert.equal(next.contextQuestion,independent);
  assert.ok(!next.sources.some(item=>item.id===form.id));
});

test('a pointer to an already identified calendar or credential keeps that service',async t=>{
  const request=await setup(t);
  for(const topic of ['学校的校历在哪里查？','学信网的学历证明在哪查？']){
    const first=(await request.run(topic)).data;
    const second=(await request.run('那张学历表在哪下载？',{sessionId:first.sessionId})).data;
    assert.equal(second.contextQuestion,topic);
    assert.ok(!second.clarificationKey);
  }
});

test('a bare form without an owner asks which activity and searches that form after it is named',async t=>{
  const request=await setup(t);
  const form=(await request('knowledge','POST',{category:'通知',title:'机器人竞赛报名表下载',content:'机器人竞赛报名表在通知附件下载。'})).data;
  const first=(await request.run('报名表在哪里下载？')).data;
  assert.equal(first.route,'clarify');
  assert.equal(first.knowledgeStatus?.reason,'ambiguous_topic');
  assert.equal(first.needsHuman,false);
  const second=(await request.run('机器人竞赛',{sessionId:first.sessionId})).data;
  assert.match(second.contextQuestion,/机器人竞赛.*报名表/);
  assert.ok(second.sources.some(source=>source.id===form.id));
});

test('procedural followups retain the activity through modal and first-person phrasing; named new subjects replace it',async t=>{
  const request=await setup(t);
  const contest=(await request('knowledge','POST',{category:'竞赛',title:'大学生职业规划大赛院赛报名及材料',
    content:'大学生职业规划大赛院赛报名需提交报名表、求职简历等报名材料。'})).data;
  const first=(await request.run('大学生职业规划大赛院赛怎么报名？')).data;
  assert.deepEqual(first.sources.map(s=>s.id),[contest.id]);
  for(const question of ['那要提交什么材料？','我还得补交哪些文件？','我应当提供哪些证明？','还可以线上提交吗？']){
    const next=(await request.run(question,{sessionId:first.sessionId})).data;
    assert.equal(next.contextQuestion,first.question,question);
    assert.ok(next.sources.some(s=>s.id===contest.id),question);
    assert.equal(next.needsHuman,false,question);
  }
  const fresh='那我要提交的奖学金材料有哪些？';
  const next=(await request.run(fresh,{sessionId:first.sessionId})).data;
  assert.equal(next.contextQuestion,fresh);
  assert.ok(!next.sources.some(s=>s.id===contest.id));
});

test('a question about a new detail on a reviewed card searches beyond its original doc while preserving its audience',async t=>{
  const request=await setup(t);
  const base={school:'华中师范大学',scopeLevel:'school',category:'通知'};
  const profile={school:base.school};
  const overview=(await request('knowledge','POST',{...base,title:'本科生国家奖学金评定办法',source:'https://zizhu.ccnu.edu.cn/info/1071/7066.htm',
    educationLevels:['undergraduate'],content:'本科生国家奖学金按年度综合表现评定。'})).data;
  const detail=(await request('knowledge','POST',{...base,title:'本科生奖学金申请材料及申请表下载',
    educationLevels:['undergraduate'],content:'本科生奖学金申请表在本科学生资助平台下载。申请材料包括申请表和成绩单。'})).data;
  const first=(await request.run('奖学金怎么评定？',{profile})).data;
  assert.deepEqual(first.sources.map(s=>s.id),[overview.id]);
  const next=(await request.run('申请表在哪里下载？',{sessionId:first.sessionId,profile})).data;
  assert.equal(next.contextQuestion,first.question);
  assert.ok(next.sources.some(s=>s.id===detail.id));
  assert.equal(next.profile.educationLevel,'');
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

test('editable student question context retrieves a campus exam notice before public search',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(url,{body})=>{
    calls.push({url,body:JSON.parse(body)});
    return Response.json({choices:[{message:{content:'请按学校通知参加新生体检。[1]'},finish_reason:'stop'}]});
  }});
  await request.configure({provider:'deepseek'});
  const workspace=(await request('workspace')).data;
  assert.match(workspace.settings.studentQuestionPrefix,/华中师范大学/);
  const custom='默认是华中师范大学学生。先查校内知识库，再考虑公开网页。';
  const saved=await request('settings','PUT',{...workspace.settings,webSearchEnabled:true,studentQuestionPrefix:custom});
  assert.equal(saved.data.studentQuestionPrefix,custom);
  const notice=(await request('knowledge','POST',{
    title:'2026级新生入学体检安排',category:'通知公告与活动信息',
    content:'新生体检请按学院通知的时间到校医院报到，并携带身份证和体检表。',
    school:'华中师范大学',scopeLevel:'school',enabled:true,
  })).data;
  const question='新生体检需要做什么工作？';
  const result=(await request.run(question)).data;
  assert.equal(result.route,'knowledge');
  assert.equal(result.question,question);
  assert.equal(result.contextQuestion,question);
  assert.ok(result.sources.some(source=>source.id===notice.id));
  assert.ok(!calls.some(call=>call.url.endsWith('/tools/search')));
  assert.ok(calls.some(call=>call.body.messages[0].content.includes(custom)));
  const other=(await request.run('我是北京大学的学生，新生体检需要做什么工作？')).data;
  assert.ok(!other.sources.some(source=>source.id===notice.id));
});

test('editing the campus topics in the prefix changes routing before model generation',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async()=>
    Response.json({choices:[{message:{content:'请按校内资料参加活动。[1]'},finish_reason:'stop'}]})});
  await request.configure({provider:'deepseek'});
  const settings=(await request('workspace')).data.settings;
  const prefix='默认是华中师范大学学生。涉及社团嘉年华等校内事务时，先查知识库。';
  await request('settings','PUT',{...settings,studentQuestionPrefix:prefix});
  const notice=(await request('knowledge','POST',{title:'社团嘉年华活动安排',
    category:'通知公告与活动信息',content:'社团嘉年华在大学生活动中心举行，可参加现场体验活动。',
    school:'华中师范大学',scopeLevel:'school',enabled:true})).data;
  const question='社团嘉年华有什么活动？';
  const grounded=(await request.run(question)).data;
  assert.equal(grounded.route,'knowledge');
  assert.ok(grounded.sources.some(source=>source.id===notice.id));
  await request('settings','PUT',{...settings,studentQuestionPrefix:''});
  const withoutPrefix=(await request.run(question)).data;
  assert.equal(withoutPrefix.route,'general');
  assert.deepEqual(withoutPrefix.sources,[]);
});

test('campus assessment workflow is grounded even when asked after a different topic',async t=>{
  const calls=[];
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async(_url,{body})=>{
    calls.push(JSON.parse(body));
    return Response.json({choices:[{message:{content:'按测评手册操作。[1]'},finish_reason:'stop'}]});
  }});
  await request.configure({provider:'deepseek'});
  const profile={school:'华中师范大学',college:'人工智能教育学部',scopeMode:'college',educationLevel:'master'};
  const assessment=(await request('knowledge','POST',{title:'心理测评系统操作指导',category:'办事流程',
    content:'在企业微信工作台搜索心理中心，打开学生测评页面，按照系统提示完成并提交。',
    school:'华中师范大学',scopeLevel:'school',enabled:true})).data;
  const award=(await request('knowledge','POST',{title:'研究生奖学金评定办法',category:'通知',
    content:'研究生奖学金按综合成绩排名评定。',school:'华中师范大学',scopeLevel:'school',enabled:true})).data;
  const prior=(await request.run('研究生奖学金怎么评定？',{profile})).data;
  const result=(await request.run('研究生秋季心理测评怎么完成',{profile,sessionId:prior.sessionId})).data;
  assert.equal(result.route,'knowledge');
  assert.equal(result.contextQuestion,'研究生秋季心理测评怎么完成');
  assert.ok(result.sources.some(source=>source.id===assessment.id));
  assert.ok(!result.sources.some(source=>source.id===award.id));
  assert.ok(result.trace.some(step=>step.type==='retrieve'&&step.status==='completed'));
  assert.ok(calls.at(-1).messages.some(message=>message.content.includes('工作台搜索心理中心')));
  assert.equal(result.needsHuman,false);
});

test('campus assessment without applicable evidence does not invent a procedure',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:()=>assert.fail('Do not invent campus assessment instructions')});
  await request.configure({provider:'deepseek'});
  const result=(await request.run('研究生秋季心理测评怎么完成',{profile:{educationLevel:'master'}})).data;
  assert.equal(result.route,'fallback');
  assert.equal(result.modelCalls,0);
  assert.equal(result.needsHuman,true);
});

test('unlisted operational subjects consult applicable records before a general answer',async t=>{
  const request=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async()=>Response.json({choices:[{message:{content:'按资料操作。'},finish_reason:'stop'}]})});
  await request.configure({provider:'deepseek'});
  const guide=(await request('knowledge','POST',{title:'运动打卡操作指引',category:'办事流程',
    content:'运动打卡的记录可以进入运动服务应用查看，点击个人打卡记录。',enabled:true})).data;
  const actual=(await request.run('运动打卡在哪里看？')).data;
  assert.equal(actual.route,'knowledge');
  assert.ok(actual.sources.some(source=>source.id===guide.id));
  const unrelated=(await request.run('树莓派怎么连接 WiFi？')).data;
  assert.equal(unrelated.route,'general');
  assert.deepEqual(unrelated.sources,[]);
  const concept=(await request.run('心理测评是什么意思？')).data;
  assert.equal(concept.route,'general');
});
