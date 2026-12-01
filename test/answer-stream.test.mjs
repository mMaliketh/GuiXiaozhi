import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGateway} from '../lib/models.mjs';
import {createRunner} from '../lib/runner.mjs';
import {counselorAgent,workspaceSeed} from '../lib/seeds.mjs';

function sse(packet) {
  return new TextEncoder().encode('data: '+JSON.stringify(packet)+'\r\n\r\n');
}

function setup(fetchModel) {
  const state=workspaceSeed();
  const agent={...counselorAgent,provider:'deepseek'};
  const gateway=createGateway({DEEPSEEK_API_KEY:'test'},fetchModel);
  const workspace={get:()=>state,recordRun:run=>{state.runs.unshift(run);return run;}};
  const run=createRunner(workspace,{list:()=>[agent]},gateway);
  return {state,ask:(question,onDelta)=>run({agentId:agent.id,question,profile:{}},new AbortController().signal,onDelta)};
}

test('knowledge chat emits reviewed text before the model finishes, preserving expiry and truncation notices in history',async()=>{
  const requests=[],deltas=[];
  let upstream;
  const {state,ask}=setup(async(url,options)=>{
    const payload=JSON.parse(options.body);
    requests.push(payload.stream);
    if (!payload.stream) return Response.json({choices:[{message:{content:'内部草稿'}}]});
    return new Response(new ReadableStream({start(controller){
      upstream=controller;
      controller.enqueue(sse({choices:[{delta:{reasoning_content:'隐含推理'}}]}));
      controller.enqueue(sse({choices:[{delta:{content:'核实后'}}]}));
    }}),{headers:{'Content-Type':'text/event-stream'}});
  });
  state.knowledge.push({id:'old',title:'奖学金申请办法',content:'奖学金申请办法，需要填写申请表。',enabled:true,validTo:'2020-02-01'});
  const record=await ask('奖学金申请办法是什么？',part=>{
    deltas.push(part);
    if (part.includes('核实后')){
      assert.equal(state.runs.length,0);
      upstream.enqueue(sse({choices:[{delta:{content:'请填表。[1]'},finish_reason:'length'}]}));
      upstream.close();
    }
  });
  assert.deepEqual(requests,[false,false,true]);
  assert.match(deltas.join(''),/^\*\*参考提醒.*2020 年 2 月[\s\S]+核实后请填表。\[1\]/);
  assert.match(record.answer,/达到长度上限/);
  assert.doesNotMatch(deltas.join(''),/内部草稿|隐含推理/);
  assert.equal(deltas.join(''),record.answer);
  assert.equal(state.runs[0].answer,record.answer);
});

test('general chat streams and a broken upstream leaves an error record rather than a successful partial answer',async()=>{
  const {state,ask}=setup(async(url,options)=>{
    if (!JSON.parse(options.body).stream) return Response.json({choices:[{message:{content:'普通完整回答'}}]});
    return new Response(sse({choices:[{delta:{content:'未完'}}]}),{headers:{'Content-Type':'text/event-stream'}});
  });
  const partial=[];
  await assert.rejects(ask('你好',text=>partial.push(text)),/中断/);
  assert.deepEqual(partial,['未完']);
  assert.equal(state.runs[0].status,'error');
  assert.notEqual(state.runs[0].answer,'未完');
});

test('a later handoff supersedes all drafted answers and emits no specialist text',async()=>{
  const requests=[];
  const {state,ask}=setup(async(url,options)=>{
    requests.push(JSON.parse(options.body).stream);
    return Response.json({choices:[{message:{content:'内部草稿'}}]});
  });
  const flow=state.workflows[0].nodes;
  flow.splice(-1,0,{id:'late',type:'condition',label:'人工',keywords:'留档',action:'handoff'});
  state.knowledge.push({id:'k',title:'奖学金申请办法',content:'奖学金申请办法，需要填写申请表。',enabled:true});
  const deltas=[];
  const record=await ask('奖学金申请办法怎么留档？',text=>deltas.push(text));
  assert.equal(record.route,'handoff');
  assert.deepEqual(requests,[false,false,false]);
  assert.doesNotMatch(deltas.join(''),/内部草稿/);
});
