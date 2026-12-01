import {test} from 'node:test';
import assert from 'node:assert/strict';
import {knowledgeAvailability,knowledgeFallbackHint} from '../lib/workspace.mjs';
const date=new Date('2026-11-21T01:00:00Z');
const document={enabled:true,college:'人工智能教育学部',category:'通知',validFrom:'',validTo:''};
test('published external documents distinguish missing identity from absent knowledge',()=>{
  const status=knowledgeAvailability([document],'学业奖学金考察什么方面',{},date);
  assert.equal(status.publishedCount,1);assert.equal(status.reason,'missing_scope');assert.deepEqual(status.missingFields,['college']);
  const hint=knowledgeFallbackHint(status,'学业奖学金考察什么方面');assert.match(hint,/人工智能教育学部/);assert.match(hint,/填写学院/);assert.ok(!hint.includes('没有已发布'));
  assert.equal(knowledgeAvailability([document],'奖学金',{college:'人工智能教育学部'},date).eligibleCount,1);
  assert.equal(knowledgeAvailability([document],'奖学金',{college:'其他学院'},date).reason,'scope_mismatch');
});
test('fallback messages distinguish no documents, dates and missing relevant evidence',()=>{
  assert.equal(knowledgeAvailability([],'奖学金',{},date).reason,'no_published');
  assert.equal(knowledgeAvailability([{...document,validTo:'2020-01-01'}],'奖学金',{},date).reason,'missing_scope');
  assert.equal(knowledgeAvailability([{...document,validFrom:'2030-01-01'}],'奖学金',{},date).reason,'not_current');
  assert.equal(knowledgeAvailability([{...document,validTo:'2020-01-01'}],'往年通知',{college:'人工智能教育学部'},date).eligibleCount,1);
  const current=knowledgeAvailability([document],'教务电话',{college:'人工智能教育学部'},date);
  assert.equal(current.reason,'no_match');assert.match(knowledgeFallbackHint(current,'教务电话'),/教务电话/);
});
