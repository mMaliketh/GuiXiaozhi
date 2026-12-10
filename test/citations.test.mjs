import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {enhanceCitations,groupSources,citedSourceIndexes,sourceDownloadUrl} from '../public/citations.js';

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

test('numbered inline references map to unique footer sources, preserving markdown and cited fragments',async()=>{
  const dom=new JSDOM('<!doctype html><body></body>',{url:'http://127.0.0.1:3000/'});
  const oldWindow=globalThis.window,oldDocument=globalThis.document,oldLocation=globalThis.location;
  globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.location=dom.window.location;
  try {
    const {renderAnswer}=await import('../public/answer-renderer.js');
    const markdown='电话 **67867917**[1][2]，官网[3]。未知[99]，年份[2026]。\n\n`[1]`\n\n[原文[2]](https://campus.example/admin.htm)\n\n| 项目 | 来源 |\n| --- | --- |\n| 主任 | [2] |';
    const rendered=renderAnswer(markdown,'message-text',sources);
    dom.window.document.body.append(rendered);
    const chips=[...rendered.querySelectorAll('.answer-citation')];
    assert.equal(chips.length,2);
    const footer=rendered.lastElementChild;
    assert.equal(footer.className,'answer-citation-footer');
    assert.equal(footer.querySelectorAll('.answer-citation').length,2);
    assert.match(footer.textContent,/本次引用.*2 个来源/);
    assert.equal(rendered.querySelector('p').querySelectorAll('.answer-citation').length,0);
    assert.equal(rendered.querySelector('p').textContent,'电话 67867917[1]，官网[2]。未知[99]，年份[2026]。');
    assert.equal(rendered.querySelector('td:last-child').textContent,'[1]');
    const refs=[...rendered.querySelectorAll('.answer-reference')];
    assert.deepEqual(refs.map(ref=>ref.textContent),['[1]','[2]','[1]']);
    assert.deepEqual([...footer.querySelectorAll('.answer-citation-number')].map(el=>el.textContent),['[1]','[2]']);
    assert.equal(refs[0].getAttribute('href'),refs[2].getAttribute('href'));
    assert.equal(dom.window.document.querySelector(refs[0].getAttribute('href')).querySelector('.answer-citation'),chips[0]);
    assert.equal(chips[0].dataset.citation,'1,2');
    assert.equal(rendered.querySelector('strong').textContent,'67867917');
    assert.equal(chips[0].getAttribute('href'),'/api/file-knowledge/documents/a/download');
    assert.equal(chips[1].getAttribute('href'),'https://campus.example/admin.htm#one');
    assert.equal(rendered.querySelector('code').textContent,'[1]');
    assert(rendered.textContent.includes('未知[99]'));
    assert(rendered.textContent.includes('年份[2026]'));
    assert(rendered.querySelector('a[href="https://campus.example/admin.htm"]').textContent.includes('[2]'));
    assert.equal(rendered.querySelectorAll('.answer-table-wrap table').length,1);
    chips[0].dispatchEvent(new dom.window.Event('focus'));
    const tooltip=dom.window.document.querySelector('.citation-tooltip');
    assert.equal(tooltip.hidden,false);
    assert(tooltip.textContent.includes('学生工作办公室主任。'));
    assert(tooltip.textContent.includes('办公室联系电话 67867917。'));
    assert(tooltip.textContent.includes('第 1、2 页'));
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

test('same-title different documents remain separate, repeated web fragments combine, and uncited sources stay out of the footer',()=>{
  const dom=new JSDOM('<body><div id="answer"><p>第一项 [2]。</p><p>第二项 [1][2]，另见 [3,4]。</p><p>再次引用 [4]。</p></div></body>');
  const root=dom.window.document.querySelector('#answer');
  const items=[
    {...sources[0],id:'b-1',documentId:'b',fileUrl:'/api/file-knowledge/documents/b/download'},
    sources[0],sources[2],sources[3],sources[4],
  ];
  enhanceCitations(root,items,root.textContent);
  const chips=[...root.querySelectorAll('.answer-citation')];
  assert.deepEqual(chips.map(chip=>chip.dataset.sourceKey),['file:a','file:b','web:https://campus.example/admin.htm']);
  assert.equal(root.querySelector('.answer-citation-footer').querySelectorAll('.answer-citation').length,3);
  assert.deepEqual([...root.querySelectorAll('p')].map(p=>p.textContent),['第一项[1]。','第二项[2],[1]，另见[3]。','再次引用[3]。']);
  assert.equal(chips[2].dataset.citation,'3,4');
  chips[2].dispatchEvent(new dom.window.Event('focus'));
  const preview=dom.window.document.querySelector('.citation-tooltip');
  assert.match(preview.textContent,/官网片段一。/);
  assert.match(preview.textContent,/官网片段二。/);
  dom.window.close();
});

test('clicking inline references scrolls to that answer’s matching source without a popup or a hash-route change',()=>{
  const dom=new JSDOM('<body><div id="first"><p>甲[2]，乙[3,4]，再引用[1]。</p></div><div id="second"><p>甲[1]。</p></div></body>',{url:'http://127.0.0.1:3000/#chat'});
  const {document}=dom.window,first=document.querySelector('#first'),second=document.querySelector('#second');
  enhanceCitations(first,sources,first.textContent);
  enhanceCitations(second,sources,second.textContent);
  const firstRefs=[...first.querySelectorAll('.answer-reference')],secondRef=second.querySelector('.answer-reference');
  assert.deepEqual(firstRefs.map(a=>a.textContent),['[1]','[2]','[1]']);
  assert.notEqual(firstRefs[0].hash,secondRef.hash);
  const target=document.querySelector(firstRefs[1].hash);
  assert.ok(target.closest('#first'));
  assert.equal(target.querySelector('.answer-citation').dataset.sourceKey,'web:https://campus.example/admin.htm');
  const calls=[];target.scrollIntoView=options=>calls.push(options);
  firstRefs[1].dispatchEvent(new dom.window.Event('pointerenter'));
  firstRefs[1].focus();
  assert.ok(!document.querySelector('.citation-tooltip')||document.querySelector('.citation-tooltip').hidden);
  firstRefs[1].click();
  assert.equal(calls.length,1);
  assert.equal(document.activeElement,target);
  assert.equal(dom.window.location.hash,'#chat');
  assert.ok(target.classList.contains('is-reference-target'));
  assert.ok(!document.querySelector('.citation-tooltip')||document.querySelector('.citation-tooltip').hidden);
  dom.window.close();
});

test('multiple adjacent raw source indices collapse by document and invalid markers are preserved',()=>{
  const dom=new JSDOM('<body><div id="answer"><p>依据[2]，[1] [3,4]。[99]与[2,99]保留。</p></div></body>');
  const root=dom.window.document.querySelector('#answer');
  enhanceCitations(root,sources,root.textContent);
  assert.equal(root.querySelector('p').textContent,'依据[1],[2]。[99]与[2,99]保留。');
  assert.equal(root.querySelectorAll('.answer-citation').length,2);
  assert.equal(root.querySelectorAll('.answer-reference').length,2);
  dom.window.close();
});
test('different file documents from the same publication page keep separate reference numbers even without download permission',()=>{
  const dom=new JSDOM('<body><div id="refs"><p>甲[1]，乙[2]。</p></div></body>');
  const root=dom.window.document.querySelector('#refs');
  const samePage='https://campus.example/notice.htm';
  enhanceCitations(root,[
    {documentId:'doc-one',sourceType:'file',filename:'附件一.pdf',title:'附件一',source:samePage,excerpt:'第一份材料'},
    {documentId:'doc-two',sourceType:'file',filename:'附件二.pdf',title:'附件二',source:samePage,excerpt:'第二份材料'}
  ],root.textContent);
  assert.equal(root.querySelector('p').textContent,'甲[1]，乙[2]。');
  assert.equal(root.querySelectorAll('.answer-citation-entry').length,2);
  assert.notEqual(...[...root.querySelectorAll('.answer-reference')].map(r=>r.getAttribute('href')));
  dom.window.close();
});
