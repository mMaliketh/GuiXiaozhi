import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from '../server.mjs';

test('folders persist and mixed bulk operations report failures, preserve scope and detach contents on folder deletion', {timeout:90000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'counselor-kb-management-'));
  let server;
  async function start(){
    server=createServer({dataFile:join(directory,'agents.json'),env:{}});
    server.listen(0,'127.0.0.1');await once(server,'listening');
  }
  await start();
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  });
  async function req(path,method='GET',body){
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,
    });
    return {status:response.status,data:await response.json()};
  }
  const root=(await req('knowledge-folders','POST',{name:'学生事务'})).data;
  const child=(await req('knowledge-folders','POST',{name:'奖学金',parentId:root.id})).data;
  assert.equal((await req('knowledge-folders','POST',{name:'学生事务'})).status,409);
  assert.equal((await req('knowledge-folders/'+root.id,'PUT',{parentId:child.id})).status,400);
  const item={title:'奖学金申请材料',category:'办事流程',content:'奖学金需要申请表和成绩单。',scopeLevel:'college',college:'人工智能教育学部',enabled:false};
  assert.equal((await req('knowledge','POST',{...item,folderId:'missing'})).status,404);
  const text=(await req('knowledge','POST',{...item,folderId:child.id})).data;
  const future=(await req('knowledge','POST',{...item,title:'未来条目',validFrom:'2030-01-01',validTo:'2031-01-01'})).data;
  async function upload(name,content){
    const form=new FormData();
    form.append('file',new File([content],name));
    form.append('metadata',JSON.stringify({...item,folderId:child.id}));
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/file-knowledge/documents',{method:'POST',body:form});
    assert.equal(response.status,201);
    return (await response.json()).document;
  }
  const file=await upload('奖学金通知.txt','奖学金申请需要成绩单和申请表。');
  const invalid=await upload('损坏.pdf','invalid PDF bytes');
  for(let attempt=0;attempt<300;attempt++){
    const files=(await req('file-knowledge/documents')).data.documents;
    if(files.every(doc=>['DONE','FAIL'].includes(doc.processing.run)))break;
    await delay(100);
  }
  const chosen=[{kind:'text',id:text.id},{kind:'file',id:file.id},{kind:'file',id:invalid.id}];
  const published=(await req('knowledge-management/batch','POST',{items:chosen,action:'publish'})).data;
  assert.equal(published.success,2);assert.equal(published.failed,1);
  assert.match(published.results.find(result=>result.status==='failed').error,/处理完成/);
  const partial=(await req('knowledge-management/batch','POST',{
    items:[{kind:'file',id:file.id},{kind:'text',id:future.id}],action:'dates',validTo:'2025-05-31',
  })).data;
  assert.equal(partial.success,1);assert.equal(partial.failed,1);
  const snapshot=(await req('knowledge-management')).data;
  assert.equal(snapshot.documents.find(doc=>doc.id===future.id).validTo,'2031-01-01');
  assert.equal(snapshot.documents.find(doc=>doc.id===file.id).validTo,'2025-05-31');
  assert.equal(snapshot.documents.find(doc=>doc.id===file.id).college,'人工智能教育学部');
  assert.equal(snapshot.documents.find(doc=>doc.id===future.id).folderId,'');
  const permanent=(await req('knowledge-management/batch','POST',{
    items:[{kind:'file',id:file.id}],action:'dates',validTo:'',
  })).data;
  assert.equal(permanent.success,1);
  assert.equal((await req('knowledge-management')).data.documents.find(doc=>doc.id===file.id).validTo,'');
  assert.equal((await req('knowledge-management/batch','POST',{items:[chosen[0],chosen[0]],action:'delete'})).status,400);
  await new Promise(resolve=>server.close(resolve));await start();
  assert.equal((await req('knowledge-management')).data.folders.length,2);
  assert.equal((await req('knowledge-management')).data.documents.find(doc=>doc.id===file.id).folderId,child.id);
  const removed=(await req('knowledge-folders/'+root.id,'DELETE')).data;
  assert.equal(removed.removed,2);assert.equal(removed.moved,3);
  const detached=(await req('knowledge-management')).data;
  assert.equal(detached.folders.length,0);
  assert.equal(detached.documents.length,4);
  assert(detached.documents.every(doc=>!doc.folderId));
  const deleted=(await req('knowledge-management/batch','POST',{
    items:detached.documents.map(({kind,id})=>({kind,id})),action:'delete',
  })).data;
  assert.equal(deleted.success,4);assert.equal(deleted.failed,0);
  assert.equal((await req('knowledge-management')).data.documents.length,0);
});
