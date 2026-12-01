import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateProfile,validateKnowledge,profilesMatch,retrieveKnowledge,knowledgeAvailability,knowledgeFallbackHint} from '../lib/workspace.mjs';

const profile = {school:'测试大学',college:'教育学部',major:'教育技术',educationLevel:'master',scopeMode:'college'};
const base = {enabled:true,title:'奖学金',category:'办事流程',content:'奖学金办理材料',school:profile.school};
const doc = (id,fields) => ({...base,id,...fields});
const documents = [
  doc('school',{scopeLevel:'school'}),
  doc('master',{scopeLevel:'college',college:profile.college,educationLevels:['master','doctor']}),
  doc('undergrad',{scopeLevel:'college',college:profile.college,educationLevels:['undergraduate']}),
  doc('other',{scopeLevel:'college',college:'其他学院'}),
  doc('otherMajor',{scopeLevel:'major',college:profile.college,major:'其他专业'}),
];
const retrieved = identity => retrieveKnowledge(documents,'奖学金',identity,{topK:10,threshold:0}).map(d=>d.id);
test('school-only and college-with-school retrieval enforce audience, school and major together', () => {
  assert.deepEqual(retrieved(profile),['school','master']);
  assert.deepEqual(retrieved({...profile,scopeMode:'school'}),['school']);
  assert.deepEqual(retrieved({...profile,educationLevel:'undergraduate'}),['school','undergrad']);
  assert.deepEqual(retrieved({...profile,educationLevel:''}),['school']);
  assert.deepEqual(retrieved({...profile,school:'另一所大学'}),[]);
});
test('a missing degree is requested only when an applicable audience requires it', () => {
  const unknown={...profile,educationLevel:''};
  const status=knowledgeAvailability([documents[1]],'奖学金',unknown);
  assert.deepEqual(status.missingFields,['educationLevel']);
  assert.match(knowledgeFallbackHint(status,'奖学金'),/培养层次/);
  assert.equal(knowledgeAvailability([documents[1]],'奖学金',{...unknown,scopeMode:'school'}).reason,'scope_mismatch');
  assert.equal(knowledgeAvailability([documents[1]],'奖学金',{...profile,educationLevel:'undergraduate'}).reason,'scope_mismatch');
});
test('selected levels persist and partition sessions; older profiles still match an unselected level', () => {
  assert.equal(validateProfile(profile).educationLevel,'master');
  assert.equal(validateProfile(profile).scopeMode,'college');
  assert.deepEqual(validateKnowledge(documents[1]).educationLevels,['master','doctor']);
  assert.deepEqual(validateKnowledge(documents[0]).educationLevels,[]);
  assert.throws(()=>validateKnowledge({...base,educationLevels:'master'}),/培养层次/);
  assert.throws(()=>validateProfile({...profile,educationLevel:'bogus'}),/培养层次/);
  assert.throws(()=>validateProfile({...profile,scopeMode:'bogus'}),/咨询范围/);
  assert.ok(profilesMatch({school:'学校'},{school:'学校',educationLevel:'',scopeMode:''}));
  assert.ok(!profilesMatch(profile,{...profile,educationLevel:'doctor'}));
  assert.ok(!profilesMatch(profile,{...profile,scopeMode:'school'}));
});
