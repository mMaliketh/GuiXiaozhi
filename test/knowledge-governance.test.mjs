import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';
import {JSDOM} from 'jsdom';
import {enhanceCitations} from '../public/citations.js';
import {selectSources} from '../lib/source-selection.mjs';

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function setup(t,options={}){
  const dir=await mkdtemp(join(tmpdir(),'governance-test-'));
  const server=createServer({dataFile:join(dir,'agents.json'),env:{},upstreamFetch:async()=>{throw new Error('No external calls');},...options});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const req=async(path,method='GET',body)=>{const response=await fetch(base+path,{method,...(body!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json()};};
  req.upload=async(metadata,content)=>{const form=new FormData();form.set('file',new Blob([content],{type:'text/plain'}),'奖学金说明.txt');form.set('metadata',JSON.stringify(metadata));const response=await fetch(base+'file-knowledge/documents',{method:'POST',body:form});return {status:response.status,data:await response.json()};};
  req.wait=async(id)=>{for(let i=0;i<240;i++){const job=(await req('knowledge-governance/jobs/'+id)).data;if(job.state==='done')return job;await pause(100);}assert.fail('治理任务未完成');};
  return req;
}
const award='奖助贷补与评优表彰', general='通知公告与活动信息';
test('新文字知识自动加工且仅在明确选择自动分类时调整分类',async t=>{
  const req=await setup(t);
  const {data:manual}=await req('knowledge','POST',{title:'学业奖学金',category:general,content:'奖学金申请条件。\n\n\n提交成绩单。',validTo:'',scopeLevel:'school'});
  assert.equal(manual.category,general);assert.ok(manual.governance.manualFields.includes('validTo'));assert.ok(manual.governance.manualFields.includes('category'));
  const {data:auto}=await req('knowledge','POST',{title:'学业奖学金',category:general,autoCategory:true,content:'奖学金申请条件。\n\n\n提交成绩单。',validTo:'',scopeLevel:'school'});
  assert.equal(auto.category,award);assert.equal(auto.content,'奖学金申请条件。\n\n\n提交成绩单。');assert.match(auto.governance.normalizedContent,/成绩单/);assert.ok(!auto.governance.manualFields.includes('category'));
});
test('存量治理报告不覆盖人工长期有效、发布、范围和分类；采纳分类必须明确且过期建议不能覆盖新修改',async t=>{
  const req=await setup(t);const {data:item}=await req('knowledge','POST',{title:'奖学金政策',category:general,content:'奖学金评定须提交成绩单。',validTo:'2027-01-01',enabled:true,scopeLevel:'college',college:'测试学院'});
  await req('knowledge-management/batch','POST',{items:[{kind:'text',id:item.id}],action:'dates',validTo:''});
  const started=await req('knowledge-governance/jobs','POST',{items:[{kind:'text',id:item.id}]});assert.equal(started.status,202);
  const job=await req.wait(started.data.id);assert.equal(job.completed,1);assert.equal(job.results[0].suggestedCategory,award);assert.equal(job.results[0].categoryProtected,true);
  let current=(await req('knowledge-management')).data.documents.find(x=>x.id===item.id);assert.equal(current.validTo,'');assert.equal(current.enabled,true);assert.equal(current.college,'测试学院');assert.equal(current.category,general);
  await req('knowledge-management/batch','POST',{items:[{kind:'text',id:item.id}],action:'dates',validTo:'2028-01-01'});
  const stale=await req('knowledge-governance/jobs/'+job.id+'/apply','POST',{items:[{kind:'text',id:item.id}]});assert.equal(stale.data.applied,0);assert.equal(stale.data.skipped,1);
  const second=await req('knowledge-governance/jobs','POST',{items:[{kind:'text',id:item.id}]});const done=await req.wait(second.data.id);
  const applied=await req('knowledge-governance/jobs/'+done.id+'/apply','POST',{items:[{kind:'text',id:item.id}]});assert.equal(applied.data.applied,1);
  current=(await req('knowledge-management')).data.documents.find(x=>x.id===item.id);assert.equal(current.category,award);assert.equal(current.validTo,'2028-01-01');assert.ok(current.governance.manualFields.includes('category'));
});
test('自动入库治理及存量重建保留原文、发布状态和人工有效期', {timeout:90000},async t=>{
  const req=await setup(t);const source='奖学金评定\n\n申请条件：提交成绩单。\n\n材料：申请表。';
  const {data:uploaded}=await req.upload({category:general,autoCategory:true,scopeLevel:'school',validTo:'',allowDownload:true},source);const id=uploaded.document.id;
  let item;for(let i=0;i<180;i++){item=(await req('file-knowledge/documents')).data.documents.find(x=>x.id===id);if(item.processing.run==='DONE')break;assert.notEqual(item.processing.run,'FAIL',item.processing.message);await pause(250);}
  assert.equal(item.processing.run,'DONE');assert.equal(item.category,award);assert.equal(item.governance.version,1);
  await req('file-knowledge/documents/'+id,'PUT',{enabled:true,validTo:''});
  const start=await req('knowledge-governance/jobs','POST',{items:[{id,kind:'file'}]});assert.equal(start.status,202);assert.equal((await req('file-knowledge/documents')).data.documents.find(x=>x.id===id).enabled,true);
  const job=await req.wait(start.data.id);assert.equal(job.results[0].status,'processed');item=(await req('file-knowledge/documents')).data.documents.find(x=>x.id===id);assert.equal(item.enabled,true);assert.equal(item.validTo,'');assert.ok(item.governance.manualFields.includes('validTo'));
  const run=await req('run','POST',{agentId:'counselor',question:'奖学金申请需要什么材料？',profile:{}});assert.ok(run.data.sources.some(s=>s.documentId===id));
});
test('引用悬停安全渲染 Markdown 表格，保留多片段及全部引用页',()=>{
  const dom=new JSDOM('<body><div id="a">查看 [1][2]。</div></body>');const root=dom.window.document.querySelector('#a');
  const sources=[{id:'a',documentId:'x',title:'资料',page:2,excerpt:'| 项目 | 分值 |\n| --- | --- |\n| A | 10 |',kind:'table'},{id:'b',documentId:'x',title:'资料',page:1,excerpt:'**申请条件**：提交成绩单。'}];
  enhanceCitations(root,sources,root.textContent);const badges=root.querySelectorAll('.answer-citation');assert.equal(badges.length,1);badges[0].dispatchEvent(new dom.window.Event('focus'));const tip=dom.window.document.querySelector('.citation-tooltip');assert.ok(tip.querySelector('table'));assert.ok(tip.querySelector('strong'));assert.match(tip.textContent,/成绩单/);assert.match(tip.textContent,/第 1、2 页/);dom.window.close();
});
test('证据按原文页与片段顺序组织，悬停优先定位最高相关证据',()=>{
 const [source]=selectSources([{id:'p3',documentId:'x',title:'奖学金',page:3,ordinal:12,score:.98,excerpt:'科研成果加分：10分。'},{id:'p1',documentId:'x',title:'奖学金',page:1,ordinal:1,score:.75,excerpt:'前置信息。'}],'科研成果加分',{reviewed:true});assert.deepEqual(source.pages,[1,3]);assert.equal(source.passages[0].page,1);assert.equal(source.previewPassages[0].page,3);
});

test('模型辅助明确启用才调用，并且仅返回待人工确认的分类建议',async t=>{
  let calls=0;const req=await setup(t,{env:{DEEPSEEK_API_KEY:'test-key'},upstreamFetch:async()=>{calls++;return Response.json({choices:[{message:{content:JSON.stringify({category:'心理健康与成长关怀',reason:'模型建议',review:'需人工检查适用对象'})},finish_reason:'stop'}]});}});
  const {data:item}=await req('knowledge','POST',{title:'专题通知',category:general,content:'这是需要人工确认的资料。',validTo:''});
  const base=await req('knowledge-governance/jobs','POST',{items:[{kind:'text',id:item.id}]});await req.wait(base.data.id);assert.equal(calls,0);
  const start=await req('knowledge-governance/jobs','POST',{items:[{kind:'text',id:item.id}],modelProvider:'deepseek'});assert.equal(start.status,202);const job=await req.wait(start.data.id);assert.equal(calls,1);assert.equal(job.results[0].suggestedCategory,'心理健康与成长关怀');assert.match(job.results[0].modelNote,/需人工检查/);const current=(await req('knowledge-management')).data.documents.find(x=>x.id===item.id);assert.equal(current.category,general);assert.equal(current.validTo,'');
});

test('同一资料的多处引用合并为一个卡片，并保留各处对应证据',()=>{
  const dom=new JSDOM('<body><p>奖学金需提交成绩单 [1]。科研成果加分10分 [1]。</p></body>');const root=dom.window.document.querySelector('p');
  const sources=[{id:'x',title:'奖学金',pages:[1,3],previewPassages:[{page:1,excerpt:'申请奖学金需提交成绩单。'},{page:3,excerpt:'科研成果加分10分。'}]}];
  enhanceCitations(root,sources,root.textContent);const chips=root.querySelectorAll('.answer-citation');assert.equal(chips.length,1);chips[0].dispatchEvent(new dom.window.Event('focus'));const tip=dom.window.document.querySelector('.citation-tooltip');
  assert.match(tip.textContent,/科研成果加分10分/);assert.match(tip.textContent,/提交成绩单/);assert.equal(tip.querySelectorAll('.citation-evidence-block').length,2);dom.window.close();
});

test('存量研究生学业奖学金通知优先按明确业务标题分类，有效期长期仍保留',async()=>{
  const {governText}=await import('../lib/knowledge-governance.mjs');const item={title:'关于开展2026年研究生学业奖学金评定工作的通知',category:'通知',content:'申请条件：学业成绩、科研论文、学术成果、奖学金。有效期至2026年12月31日。',validTo:'',enabled:true,educationLevels:['master','doctor']};
  const result=governText(item);assert.equal(result.governance.categorySuggestion,award);assert.equal(result.category,'通知');assert.equal(result.validTo,'');assert.ok(result.governance.manualFields.includes('validTo'));assert.ok(result.governance.metadataSuggestions.some(s=>s.field==='validTo'&&s.value==='2026-12-31'&&s.protected));
});
