import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from '../server.mjs';
import {createWebsiteImporter} from '../lib/website-import.mjs';

const pages={
  '/':'<a href="/department.htm">学部概况</a><a href="/admin.htm">行政服务</a><a href="/news/list.htm">通知公告</a><a href="/broken.htm">故障页</a><a href="/guide.pdf">附件.pdf</a><a href="/download.jsp?id=1">附件.docx</a><a href="https://outside.example/page.htm">外站</a>',
  '/department.htm':'<a href="/level2.htm">下属栏目</a><a href="/one.htm">其他栏目一</a><a href="/two.htm">其他栏目二</a><a href="/three.htm">其他栏目三</a>',
  '/level2.htm':'<a href="/short.htm">三级短网址文章</a>',
  '/short.htm':'<article><h1>三级短网址文章</h1><p>奖学金申请需要成绩单。</p><a href="/depth4.htm">更深页面</a><a href="/deep.pdf">附件</a></article>',
  '/admin.htm':'<article><h1>行政服务</h1><table><tr><th>部门</th><th>电话</th></tr><tr><td>学生工作办公室</td><td>67867917</td></tr></table><a href="/admin.htm?utm_source=duplicate#section">原文</a><a href="/payload">未知资源</a></article>',
  '/news/list.htm':'<a href="/info/1/1.htm">第一篇</a><a href="/info/1/2.htm">第二篇</a><a href="/info/1/3.htm">第三篇</a><a href="/news/list/2.htm">下一页</a>',
  '/news/list/2.htm':'<a href="/info/1/99.htm">较早文章</a><a href="/news/list.htm">上一页</a>',
  '/info/1/99.htm':'<article><h1>较早奖学金通知</h1><p>奖学金申请应当提交申请表。</p></article>',
  '/broken.htm':'<article><h1>恢复后的页面</h1><p>奖学金补充材料可以在线提交。</p></article>',
};
function htmlResource(source,body) {
  return {url:new URL(source),bytes:Buffer.from('<meta charset="utf-8"><title>测试网站</title>'+body),contentType:'text/html',html:true};
}
async function waitFor(status,finished) {
  for(let attempt=0;attempt<300;attempt++){
    const snapshot=await status();
    assert.notEqual(snapshot.state,'error',snapshot.error);
    if(snapshot.state===finished)return snapshot;
    await delay(100);
  }
  assert.fail('网站任务未按时完成');
}
test('only scanned article pages are offered and imported; columns traverse, attachments are never fetched', {timeout:90000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'counselor-articles-only-'));
  const reads=new Map();
  let broken=true;
  const server=createServer({
    dataFile:join(directory,'agents.json'),env:{},websiteOptions:{pause:0,readResource:async(source,options)=>{
      const url=new URL(source);
      reads.set(url.pathname,(reads.get(url.pathname)||0)+1);
      assert.equal(options.allowAttachment,false);
      if(url.pathname==='/broken.htm'&&broken)throw new Error('读取网页超时');
      if(url.pathname==='/payload')return {url,html:false};
      return htmlResource(source,pages[url.pathname]||'<article><h1>正文文章</h1><p>正文内容可以用于问答。</p></article>');
    }},
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
  const base='http://127.0.0.1:'+server.address().port+'/api/';
  const req=async(path,method='GET',body)=>{
    const response=await fetch(base+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:await response.json()};
  };
  const start=(await req('file-knowledge/websites','POST',{url:'https://campus.example/',maxPages:30,depth:3})).data;
  const status=async()=>(await req('file-knowledge/websites/'+start.id)).data;
  const scan=await waitFor(status,'ready');
  const find=path=>scan.items.find(entry=>new URL(entry.source).pathname===path);
  assert.equal(find('/short.htm').depth,3);
  assert(!find('/depth4.htm'));
  for(const path of ['/','/department.htm','/level2.htm','/news/list.htm','/news/list/2.htm','/guide.pdf','/download.jsp','/deep.pdf','/payload']) assert(!find(path),path);
  assert(find('/info/1/99.htm'));
  assert.equal(reads.get('/news/list.htm'),1);
  for(const path of ['/guide.pdf','/download.jsp','/deep.pdf'])assert(!reads.has(path),path);
  assert(scan.items.every(entry=>entry.type==='网页'&&entry.status==='ready'));
  assert.equal(scan.failures.length,1);
  assert.match(scan.failures[0].error,/超时/);
  const metadata={category:'通讯录',scopeLevel:'college',college:'人工智能教育学部'};
  const ids=[find('/admin.htm').id,find('/short.htm').id];
  assert.equal((await req('file-knowledge/websites/'+start.id+'/import','POST',{ids,metadata})).status,202);
  const imported=await waitFor(status,'done');
  assert.deepEqual(imported.summary,{success:2,skipped:0,failed:0});
  const documents=(await req('file-knowledge/documents')).data.documents;
  assert.equal(documents.length,2);
  const admin=documents.find(doc=>doc.source==='https://campus.example/admin.htm');
  const chunks=(await req('file-knowledge/documents/'+admin.id+'/chunks')).data.chunks;
  assert(chunks.some(chunk=>chunk.content.includes('67867917')&&chunk.content.includes('学生工作办公室')));
  await req('file-knowledge/documents/'+admin.id,'PUT',{enabled:true});
  const answer=(await req('run','POST',{agentId:'counselor',question:'学生工作办公室电话是多少？',profile:{college:'人工智能教育学部'}})).data;
  assert(answer.sources.some(source=>source.source===admin.source));
  await req('file-knowledge/websites/'+start.id+'/import','POST',{ids,metadata});
  assert.deepEqual((await waitFor(status,'done')).summary,{success:0,skipped:2,failed:0});
  broken=false;
  await req('file-knowledge/websites/'+start.id+'/retry','POST',{});
  assert((await waitFor(status,'ready')).items.some(entry=>entry.source.endsWith('/broken.htm')));
  const limited=(await req('file-knowledge/websites','POST',{url:'https://campus.example/',maxPages:1,depth:3})).data;
  const limitResult=await waitFor(async()=>(await req('file-knowledge/websites/'+limited.id)).data,'ready');
  assert.equal(limitResult.items.length,0);
  assert.equal(limitResult.limitReached,true);
});

test('a failed article import does not stop others and can be retried',async()=>{
  let fail=true;
  const documents=[];
  const importer=createWebsiteImporter({
    list:()=>({documents}),
    importWebsite:async(file,input)=>{
      if(input.title==='故障正文'&&fail)throw new Error('模拟解析失败');
      assert(file.name.endsWith('.html'));
      const document={id:input.title,source:input.source,processing:{run:'DONE'}};
      documents.push(document);
      return {document};
    },
  },{pause:0,readResource:async source=>htmlResource(source,new URL(source).pathname==='/'?
    '<a href="/good.htm">正常正文</a><a href="/bad.htm">故障正文</a>':
    '<article><h1>'+ (source.endsWith('/bad.htm')?'故障正文':'正常正文')+'</h1><p>可以导入的正文内容。</p></article>')});
  const {id}=importer.start({url:'https://campus.example/',maxPages:10,depth:2});
  const scan=await waitFor(()=>importer.status(id),'ready');
  const ids=scan.items.filter(entry=>entry.source!=='https://campus.example/').map(entry=>entry.id);
  const metadata={category:'通知',scopeLevel:'school'};
  importer.import(id,{ids,metadata});
  assert.deepEqual((await waitFor(()=>importer.status(id),'done')).summary,{success:1,skipped:0,failed:1});
  const failed=importer.status(id).items.filter(entry=>entry.importStatus==='failed').map(entry=>entry.id);
  fail=false;
  importer.import(id,{ids:failed,metadata});
  assert.deepEqual((await waitFor(()=>importer.status(id),'done')).summary,{success:1,skipped:0,failed:0});
});

test('scans discovered pages concurrently without exceeding the page limit',async()=>{
  let active=0, peak=0;
  const importer=createWebsiteImporter({list:()=>({documents:[]})},{pause:0,readResource:async source=>{
    active++;
    peak=Math.max(peak,active);
    try {
      await delay(40);
      const body=source.endsWith('/')
        ? Array.from({length:6},(_,index)=>`<a href="/article-${index}.htm">文章 ${index}</a>`).join('')
        : '<article><h1>文章</h1><p>这是一篇可导入的正文资料。</p></article>';
      return htmlResource(source,body);
    } finally { active--; }
  }});
  const {id}=importer.start({url:'https://campus.example/',maxPages:5,depth:1});
  const result=await waitFor(()=>importer.status(id),'ready');
  assert.equal(result.processed,5);
  assert.equal(result.items.length,4);
  assert.equal(result.limitReached,true);
  assert(peak>1,'正文页面应并发读取');
});
