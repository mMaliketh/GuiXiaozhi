import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const general='通知公告与活动信息',award='奖助贷补与评优表彰';
async function fixture(t,modelResponse){
 const dir=await mkdtemp(join(tmpdir(),'governance-review-'));
 let server,calls=0;
 async function start(){
  server=createServer({dataFile:join(dir,'agents.json'),env:{DEEPSEEK_API_KEY:'test'},upstreamFetch:async(_url,{body})=>{
   calls++;const input=JSON.parse(JSON.parse(body).messages.at(-1).content);
   return Response.json({choices:[{message:{content:JSON.stringify(modelResponse(input))},finish_reason:'stop'}]});
  }});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
 }
 const close=()=>new Promise(r=>server.close(r));
 t.after(async()=>{if(server?.listening)await close();await rm(dir,{recursive:true,force:true});});
 await start();
 const req=async(path,method='GET',body)=>{
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method,...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  assert.ok(res.ok,await res.clone().text());return res.json();
 };
 const create=(title,content,category=general)=>req('knowledge','POST',{title,content,category,enabled:true,validTo:''});
 const run=async(items,modelProvider='deepseek')=>{
  const started=await req('knowledge-governance/jobs','POST',{items:items.map(d=>({id:d.id,kind:'text'})),modelProvider});
  for(let i=0;i<120;i++){const job=await req('knowledge-governance/jobs/'+started.id);if(job.state==='done')return job;await sleep(30);}
  assert.fail('report did not finish');
 };
 return {req,create,run,dir,calls:()=>calls,restart:async()=>{await close();await start();}};
}

test('分类建议只是优化建议，采纳后通过审核；独立的证据问题仍需复核',async t=>{
 const f=await fixture(t,input=>input.title.includes('矛盾')?{
  category:award,reason:'分类调整',review:'原文出现两个不一致截止日期',reviewSeverity:'review',reviewType:'content',reviewEvidence:'截止日期9月20日；截止日期9月25日'
 }:{category:award,reason:'分类调整',review:'建议人工确认分类',reviewSeverity:'review',reviewType:'classification',reviewEvidence:'奖学金'});
 const ordinary=await f.create('奖学金','奖学金评定须提交成绩单。');
 const conflict=await f.create('奖学金日期矛盾','截止日期9月20日；截止日期9月25日。');
 const job=await f.run([ordinary,conflict]);
 assert.deepEqual(job.results.map(r=>r.reviewStatus),['advice','review']);
 assert.equal(job.results[0].needsReview,false);
 assert.equal(job.results[1].needsReview,true);
 const applied=await f.req('knowledge-governance/jobs/'+job.id+'/apply','POST',{items:[ordinary,conflict].map(d=>({id:d.id,kind:'text'}))});
 assert.equal(applied.applied,2);
 assert.deepEqual(applied.job.results.map(r=>r.reviewStatus),['passed','review']);
 const doc=(await f.req('knowledge-management')).documents.find(d=>d.id===ordinary.id);
 assert.equal(doc.category,award);
 assert.equal(doc.governanceReview.reviewStatus,'passed');
 assert.equal(doc.validTo,'');
 assert.equal(f.calls(),2);
 await f.restart();
 const restored=await f.req('knowledge-governance/jobs');
 assert.equal(restored.id,job.id);
 assert.equal(restored.results[0].applied,true);
 assert.deepEqual(restored.results.map(r=>r.reviewStatus),['passed','review']);
 assert.equal(f.calls(),2);
});

test('模型未提供原文证据的泛化复核意见、旧式备注和正常内容不会被统计为待人工复核',async t=>{
 const f=await fixture(t,input=>({
  category:general,reason:'主题匹配',review:input.title==='正常内容'?'':input.title==='旧式意见'?'建议核实后续情况':'建议人工确认是否仍适用',...(input.title==='旧式意见'?{}:{reviewSeverity:'review',reviewType:'metadata',reviewEvidence:'不存在的原文证据'})
 }));
 const items=await Promise.all([f.create('一般意见','本资料为活动通知。'),f.create('旧式意见','这是另一份活动通知。'),f.create('正常内容','今日举行活动。')]);
 const job=await f.run(items);
 assert.deepEqual(job.results.map(r=>r.reviewStatus),['advice','advice','passed']);
 assert.equal(job.results.filter(r=>r.needsReview).length,0);
});

test('原文表格结构异常、明确属性冲突应复核，空单元格和重复资料只作优化建议',async t=>{
 const f=await fixture(t,()=>({category:general,reason:'',review:''}));
 const inputs=[
  ['正常材料','普通通知。'],
  ['空白表格','|事项|材料|\n|---|---|\n|A||'],
  ['坏表格','|事项|材料|\n|---|---|\n|A|B|C|'],
  ['重复通知','普通通知。'],
  ['属性冲突','适用对象：本科生。'],
 ];
 const items=[];for(const x of inputs)items.push(await f.create(...x));
 const job=await f.run(items,'local');
 assert.deepEqual(job.results.map(r=>r.reviewStatus),['passed','advice','review','advice','review']);
 assert.ok(job.results[3].duplicateOf);
 assert.ok(job.results[4].metadataSuggestions.length);
});
