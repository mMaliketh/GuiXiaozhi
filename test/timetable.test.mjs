import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceSeed,counselorAgent} from '../lib/seeds.mjs';
import {createRunner} from '../lib/runner.mjs';

function chat(knowledge=[],educationLevel='') {
  const state=workspaceSeed();
  state.knowledge=knowledge;
  const store={get:()=>state,recordRun:record=>{state.runs.unshift(record);return record;}};
  const run=createRunner(store,{list:()=>[counselorAgent]},{providers:[{id:'demo',configured:true}]});
  const profile={college:'人工智能教育学部',scopeMode:'college',educationLevel};
  return (question,sessionId)=>run({agentId:'counselor',question,profile,sessionId},new AbortController().signal);
}
const offices=[
  {id:'u',title:'本科生个人课表查询（智慧教务）',content:'本科生登录智慧教务，在我的课表中查看本学期安排。',educationLevels:['undergraduate'],enabled:true},
  {id:'g',title:'研究生个人课程表查询（研究生网上事务大厅）',content:'硕士和博士可登录研究生网上事务大厅查看个人课程表。',educationLevels:['master','doctor'],enabled:true},
  {id:'other',title:'课程作业和评定',content:'学生需要交个人课程表给竞赛组织方，评比结果到网站查看。',enabled:true},
];
test('routine timetable lookup with missing evidence offers a next step without creating a ticket',async()=>{
  const ask=chat([offices[2]],'undergraduate');
  const reply=await ask('课程表在哪里看');
  assert.equal(reply.route,'self_service');
  assert.equal(reply.needsHuman,false);
  assert.deepEqual(reply.sources,[]);
  assert.match(reply.answer,/门户|教务/);
  assert.equal((await ask('看课表，想转人工')).route,'handoff');
  assert.equal((await ask('换宿舍找谁审批？')).needsHuman,true);
});
test('timetable scope follows the question, student selection and elliptical degree followups',async()=>{
  const ids=r=>r.sources.map(s=>s.id).sort();
  const ask=chat(offices);
  const overview=await ask('课程表在哪里看');
  assert.deepEqual(ids(overview),['g','u']);
  assert.deepEqual(ids(await ask('我是研究生',overview.sessionId)),['g']);
  assert.deepEqual(ids(await ask('入口在哪？',overview.sessionId)),['g']);
  assert.deepEqual(ids(await ask('那本科呢？',overview.sessionId)),['u']);
  const selected=chat(offices,'undergraduate');
  assert.deepEqual(ids(await selected('这个学期的课表要去哪儿查？')),['u']);
  const grad=await selected('硕士研究生在哪里查课程安排？');
  assert.deepEqual(ids(grad),['g']);
  assert.equal(grad.profile.educationLevel,'undergraduate');
  assert.deepEqual(ids(await selected('那登录入口呢？',grad.sessionId)),['g']);
});

test('direct timetable lookup respects organisational boundaries and excludes inactive guides',async()=>{
  const graduate=offices[1];
  const ask=chat([...offices,
    {...graduate,id:'future',validFrom:'2099-01-01'},
    {...graduate,id:'past',validTo:'2000-01-01'},
    {...graduate,id:'off',enabled:false},
    {...graduate,id:'elsewhere',scopeLevel:'college',college:'其他学院'},
  ],'doctor');
  const result=await ask('在哪里看我的课程安排？');
  assert.deepEqual(result.sources.map(source=>source.id),['g']);
  assert.deepEqual((await ask('上课时间和地点从哪儿查？')).sources.map(source=>source.id),['g']);
});
