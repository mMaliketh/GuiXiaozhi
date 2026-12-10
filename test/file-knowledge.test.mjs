import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from '../server.mjs';

test('local file upload indexes a draft, publishes it by scope and preserves the original', {timeout:90000}, async t => {
  const directory = await mkdtemp(join(tmpdir(),'counselor-local-library-'));
  const server = createServer({dataFile:join(directory,'agents.json'),env:{},
    upstreamFetch:async () => {throw new Error('This test must not call external services.');}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory,{force:true,recursive:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const documents = '/api/file-knowledge/documents';
  const request = (path,method,body) => fetch(base+path,{
    method,headers:body ? {'Content-Type':'application/json'} : {},body:body ? JSON.stringify(body) : undefined,
  });
  const source = '学业奖学金办理流程\n申请人需要填写申请表，并提交成绩单和科研成果证明。';
  const form = new FormData();
  form.set('file',new Blob([source],{type:'text/plain'}),'示例通知.txt');
  form.set('metadata',JSON.stringify({title:'示例学业奖学金',category:'通知',scopeLevel:'college',college:'计算机学院',enabled:true}));
  const upload = await fetch(base+documents,{method:'POST',body:form});
  assert.equal(upload.status,201);
  const {document:{id}} = await upload.json();
  const document = documents+'/'+id;
  const run = async (college,identity={}) => {
    const response = await request('/api/run','POST',{agentId:'counselor',question:'学业奖学金申请需要交哪些材料？',profile:{college,...identity}});
    assert.equal(response.status,200);
    return await response.json();
  };
  async function processed() {
    for (let i=0;i<150;i++) {
      const {documents:[doc]} = await (await request(documents)).json();
      if (doc.processing.run === 'DONE') return doc;
      assert.notEqual(doc.processing.run,'FAIL',doc.processing.message);
      await delay(250);
    }
    assert.fail('未在规定时间内完成索引');
  }
  assert.equal((await processed()).enabled,false);
  assert.equal((await run('计算机学院')).sources.length,0);
  const preview = await (await request(document+'/chunks')).json();
  assert.match(preview.chunks[0].content,/成绩单/);
  assert.equal((await request(document+'/download')).status,403);
  assert.equal((await request(document,'PUT',{enabled:true})).status,200);
  const answer = await run('计算机学院');
  assert(answer.sources.some(item => item.documentId === id && item.engine === 'lancedb'));
  const context=answer.sources.find(item=>item.documentId===id);
  assert.ok(context.contextPassages?.some(part=>part.excerpt.includes('提交成绩单')));
  assert.equal(context.contextComplete,true);
  assert(answer.sources.every(item => item.documentId !== id || !('fileUrl' in item)));
  assert.match(answer.answer,/成绩单/);
  assert(!answer.answer.includes('以下内容仅供参考'));
  assert.equal((await request(document,'PUT',{allowDownload:'yes'})).status,400);
  assert.equal((await request(document,'PUT',{allowDownload:true})).status,200);
  assert.equal(await (await request(document+'/download')).text(),source);
  const downloadable = await run('计算机学院');
  assert(downloadable.sources.some(item => item.documentId === id && item.fileUrl === document+'/download'));
  assert.equal((await run('其他学院')).sources.length,0);
  assert.equal((await request(document,'PUT',{educationLevels:['master','doctor']})).status,200);
  assert.equal((await run('计算机学院',{scopeMode:'school',educationLevel:'master'})).sources.length,0);
  assert.equal((await run('计算机学院',{scopeMode:'college',educationLevel:'undergraduate'})).sources.length,0);
  assert.ok((await run('计算机学院',{scopeMode:'college',educationLevel:'doctor'})).sources.some(source=>source.documentId===id));
  assert.equal((await request(document,'PUT',{educationLevels:[]})).status,200);
  assert.equal((await request(document,'PUT',{validTo:'2020-01-01'})).status,200);
  const expired = await run('计算机学院');
  assert(expired.sources.some(item => item.documentId === id && item.historical));
  assert.match(expired.answer, /^\*\*参考提醒：《示例学业奖学金》已于 2020 年 1 月失效。以下内容仅供参考。\*\*/);
  assert.match(expired.answer, /成绩单/);
  assert.equal((await run('其他学院')).sources.length, 0);
  assert.equal((await request(document+'/parse','POST',{})).status,200);
  assert.equal((await processed()).enabled,false);
  assert.equal((await request(document,'DELETE')).status,204);
  assert.equal((await request(document+'/download')).status,404);
});


test('a campus exam file remains retrievable among many uploaded notices', {timeout:120000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'counselor-exam-library-'));
  const server=createServer({dataFile:join(directory,'agents.json'),env:{},
    upstreamFetch:async()=>assert.fail('Campus evidence must precede public search')});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{force:true,recursive:true});
  });
  const base='http://127.0.0.1:'+server.address().port;
  async function upload(title,content){
    const form=new FormData();
    form.set('file',new Blob([content],{type:'text/plain'}),title+'.txt');
    form.set('metadata',JSON.stringify({title,category:'通知公告与活动信息',
      school:'华中师范大学',scopeLevel:'school',enabled:true}));
    const response=await fetch(base+'/api/file-knowledge/documents',{method:'POST',body:form});
    assert.equal(response.status,201);
    return (await response.json()).document.id;
  }
  const target=await upload('2026级新生入学体检安排',
    '2026级新生入学体检：请按学院通知的时间到校医院报到，携带身份证和体检表。');
  for(let index=0;index<21;index++)await upload('2026级新生入学通知'+index,
    '新生入学通知：请查看报到登记、宿舍入住、校园卡领取和迎新活动安排。');
  let documents;
  for(let attempt=0;attempt<300;attempt++){
    const response=await fetch(base+'/api/file-knowledge/documents');
    documents=(await response.json()).documents;
    if(documents.length===22&&documents.every(doc=>['DONE','FAIL'].includes(doc.processing.run)))break;
    await delay(250);
  }
  assert.equal(documents.length,22);
  assert.ok(documents.every(doc=>doc.processing.run==='DONE'),JSON.stringify(documents.filter(doc=>doc.processing.run!=='DONE')));
  for(const doc of documents){
    const response=await fetch(base+'/api/file-knowledge/documents/'+doc.id,{
      method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:true}),
    });
    assert.equal(response.status,200);
  }
  const question='新生体检需要做什么工作？';
  const response=await fetch(base+'/api/run',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'counselor',question,profile:{}}),
  });
  assert.equal(response.status,200);
  const answer=await response.json();
  assert.equal(answer.route,'knowledge');
  assert.equal(answer.question,question);
  assert.ok(answer.sources.some(source=>source.documentId===target));
  assert.match(answer.answer,/校医院/);
  assert.ok(!answer.webSearch);
});


test('引用上下文直接使用加工后的短文档完整索引，不因分块数超过8而漏正文',async t=>{
  const {mkdir,writeFile}=await import('node:fs/promises');
  const {connect}=await import('@lancedb/lancedb');
  const {createFileKnowledge}=await import('../lib/file-knowledge.mjs');
  const directory=await mkdtemp(join(tmpdir(),'counselor-context-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const root=join(directory,'file-knowledge');await mkdir(root,{recursive:true});
  const doc={id:'pdf',revision:'v1',enabled:true,title:'评定细则',filename:'细则.pdf',processing:{run:'DONE',chunkCount:21}};
  await writeFile(join(root,'manifest.json'),JSON.stringify([doc]));
  const db=await connect(join(root,'lancedb'));const rows=Array.from({length:21},(_,ordinal)=>({document_id:'pdf',revision:'v1',ordinal,page:Math.floor(ordinal/2)+1,kind:'text',content:'加工后的原文片段 '+ordinal,vector:[0.1,0.2]}));
  await db.createTable('passages',rows);
  const library=createFileKnowledge({directory});
  const [context]=await library.evidenceContexts([{documentId:'pdf',revision:'v1',ordinal:1,excerpt:'截断片段'}]);
  assert.equal(context.contextComplete,true);assert.equal(context.contextPassages.length,21);assert.deepEqual(context.contextPassages.map(p=>p.excerpt),rows.map(r=>r.content));
  const [historical]=await library.evidenceContexts([{documentId:'pdf',revision:'v0',ordinal:1,excerpt:'旧版原文'}]);assert.equal(historical.contextPassages,undefined);assert.equal(historical.excerpt,'旧版原文');
});
