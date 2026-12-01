import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {groupSources,citedSourceIndexes,sourceDownloadUrl} from '../public/citations.js';

const sources=[
  {id:'a-1',documentId:'a',title:'行政服务.pdf',sourceType:'file',fileUrl:'/api/file-knowledge/documents/a/download',source:'https://campus.example/admin.htm',page:1,excerpt:'办公室联系电话 67867917。'},
  {id:'a-2',documentId:'a',title:'行政服务.pdf',sourceType:'file',fileUrl:'/api/file-knowledge/documents/a/download',source:'https://campus.example/admin.htm',page:2,excerpt:'学生工作办公室主任。'},
  {id:'w-1',title:'行政服务官网',source:'https://campus.example/admin.htm#one',excerpt:'官网片段一。'},
  {id:'w-2',title:'行政服务官网',source:'https://campus.example/admin.htm#two',excerpt:'官网片段二。'},
  {id:'bad',title:'异常来源',source:'javascript:alert(1)',fileUrl:'/api/file-knowledge/documents/a/download?bad=1',excerpt:'仅可显示资料信息。'},
];

test('citation grouping counts original documents and pages, while excluding code and linked labels',()=>{
  const answer='电话67867917[1]，主任见[2]。官网[3,4]。\n\n`[5]`\n\n[链接里的[5]](https://example.org/)\n\n```text\n[5]\n```';
  assert.deepEqual([...citedSourceIndexes(answer)].sort(),[1,2,3,4]);
  const groups=groupSources(sources,answer);
  assert.equal(groups.length,3);
  assert.equal(groups.filter(group=>group.referenced).length,2);
  assert.deepEqual(groups[0].referencedIndexes,[1,2]);
  assert.equal(groups[0].href,'/api/file-knowledge/documents/a/download');
  assert.equal(groups[1].sources.length,2);
  assert.equal(groups[2].href,'');
  assert.equal(sourceDownloadUrl('/api/ragflow/documents/a/download'),'/api/file-knowledge/documents/a/download');
  for(const unsafe of ['https://example.org/a.pdf','//example.org/a.pdf','/api/file-knowledge/documents/../download','/api/file-knowledge/documents/a/download?x=1'])assert.equal(sourceDownloadUrl(unsafe),'');
});

test('webpage knowledge opens its original URL while file citations retain direct downloads',()=>{
  const groups=groupSources([
    {documentId:'html-new',sourceType:'webpage',source:'https://campus.example/admin.htm',fileUrl:'/api/file-knowledge/documents/html-new/download'},
    {documentId:'html-old',source:'https://campus.example/admin.htm#old',fileUrl:'/api/file-knowledge/documents/html-old/download'},
    {documentId:'attachment',source:'https://campus.example/admin.htm',originalUrl:'https://campus.example/attachment.pdf',fileUrl:'/api/file-knowledge/documents/attachment/download'},
    {engine:'web',source:'https://campus.example/results',fileUrl:'/api/file-knowledge/documents/search/download'},
  ],'[1][2][3][4]');
  assert.equal(groups.length,3);
  assert.equal(groups[0].kind,'web');
  assert.equal(groups[0].href,'https://campus.example/admin.htm');
  assert.deepEqual(groups[0].indexes,[1,2]);
  assert.equal(groups[1].kind,'file');
  assert.equal(groups[1].href,'/api/file-knowledge/documents/attachment/download');
  assert.equal(groups[2].kind,'web');
  assert.equal(groups[2].href,'https://campus.example/results');
});

test('answer citation chips separate phone digits, preserve markdown and reveal the exact cited fragment',async()=>{
  const dom=new JSDOM('<!doctype html><body></body>',{url:'http://127.0.0.1:3000/'});
  const oldWindow=globalThis.window,oldDocument=globalThis.document,oldLocation=globalThis.location;
  globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.location=dom.window.location;
  try {
    const {renderAnswer}=await import('../public/answer-renderer.js');
    const markdown='电话 **67867917**[1][2]，官网[3]。未知[99]，年份[2026]。\n\n`[1]`\n\n[原文[2]](https://campus.example/admin.htm)\n\n| 项目 | 来源 |\n| --- | --- |\n| 主任 | [2] |';
    const rendered=renderAnswer(markdown,'message-text',sources);
    dom.window.document.body.append(rendered);
    const chips=[...rendered.querySelectorAll('.answer-citation')];
    assert.equal(chips.length,3);
    assert.equal(rendered.querySelector('strong').textContent,'67867917');
    assert.equal(chips[0].getAttribute('href'),'/api/file-knowledge/documents/a/download');
    assert.equal(chips[1].getAttribute('href'),'https://campus.example/admin.htm#one');
    assert.equal(rendered.querySelector('code').textContent,'[1]');
    assert(rendered.textContent.includes('未知[99]'));
    assert(rendered.textContent.includes('年份[2026]'));
    assert(rendered.querySelector('a[href="https://campus.example/admin.htm"]').textContent.includes('[2]'));
    assert.equal(rendered.querySelectorAll('.answer-table-wrap table').length,1);
    chips[2].dispatchEvent(new dom.window.Event('focus'));
    const tooltip=dom.window.document.querySelector('.citation-tooltip');
    assert.equal(tooltip.hidden,false);
    assert(tooltip.textContent.includes('学生工作办公室主任。'));
    assert(tooltip.textContent.includes('第 2 页'));
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape'}));
    assert.equal(tooltip.hidden,true);
    assert.equal(renderAnswer('电话67867917[1]').querySelectorAll('.answer-citation').length,0);
  } finally {
    dom.window.close();
    if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;
    if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;
    if(oldLocation===undefined)delete globalThis.location;else globalThis.location=oldLocation;
  }
});
