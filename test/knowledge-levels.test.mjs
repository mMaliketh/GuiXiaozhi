import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateKnowledge,retrieveKnowledge,categories} from '../lib/workspace.mjs';
const base={title:'奖学金申请指南',category:'办事流程',content:'奖学金申请材料为申请表与成绩单。',enabled:true,school:'测试大学'};
test('three explicit levels require organization names and discard lower-level restrictions',()=>{
  assert.throws(()=>validateKnowledge({...base,scopeLevel:'college'}),/学院名称/);
  assert.throws(()=>validateKnowledge({...base,scopeLevel:'major',college:'计算机学院'}),/专业名称/);
  assert.throws(()=>validateKnowledge({...base,scopeLevel:'major',major:'软件工程'}),/学院名称/);
  assert.throws(()=>validateKnowledge({...base,scopeLevel:'grade'}),/层级/);
  const school=validateKnowledge({...base,scopeLevel:'school',college:'旧学院',major:'旧专业'});
  assert.equal(school.college,'');assert.equal(school.major,'');
  const college=validateKnowledge({...base,scopeLevel:'college',college:'计算机学院',major:'旧专业'});
  assert.equal(college.college,'计算机学院');assert.equal(college.major,'');
});
test('retrieval inherits school and college documents but isolates other colleges and majors',()=>{
  const entries=[
    {id:'school',scopeLevel:'school'},
    {id:'college',scopeLevel:'college',college:'计算机学院'},
    {id:'major',scopeLevel:'major',college:'计算机学院',major:'软件工程'},
    {id:'other-major',scopeLevel:'major',college:'计算机学院',major:'网络工程'},
    {id:'other-college',scopeLevel:'college',college:'外语学院'},
  ].map(e=>({...validateKnowledge({...base,...e}),id:e.id}));
  const profile={school:'测试大学',college:'计算机学院',major:'软件工程'};
  const hits=retrieveKnowledge(entries,'奖学金申请材料',profile,{threshold:0,topK:10});
  assert.deepEqual(hits.map(e=>e.id),['school','college','major']);
  const collegeHits=retrieveKnowledge(entries,'奖学金申请材料',{school:'测试大学',college:'计算机学院'},{threshold:0,topK:10});
  assert.deepEqual(collegeHits.map(e=>e.id),['school','college']);
});
test('legacy scope inference and all five business categories remain supported',()=>{
  assert.equal(validateKnowledge(base).scopeLevel,'school');
  assert.equal(validateKnowledge({...base,college:'计算机学院'}).scopeLevel,'college');
  const old=validateKnowledge({...base,major:'软件工程',grade:'2026',source:'原始来源',validTo:'2027-01-01'});
  assert.equal(old.scopeLevel,'major');assert.equal(old.grade,'2026');assert.equal(old.source,'原始来源');assert.equal(old.validTo,'2027-01-01');
  assert.deepEqual(categories,['通知','竞赛','通讯录','办事流程','常见问题']);
  for(const category of categories)assert.equal(validateKnowledge({...base,category,scopeLevel:'school'}).category,category);
});
