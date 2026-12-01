import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {extractKnowledgePage, isPublicAddress, readKnowledgePage} from '../lib/knowledge-links.mjs';
import {createServer} from '../server.mjs';

const source = 'https://mp.weixin.qq.com/s/example';
const markup = `<!doctype html><meta charset="utf-8"><h1 id="activity-name">学业奖学金申报通知</h1>
  <nav>其他新闻</nav><div id="js_content"><p>请准备申请表和成绩单。</p>
  <table><tr><th>成果等级</th><th>奖学金加分</th></tr><tr><td>特等奖</td><td>17 分</td></tr></table>
  <script>alert('测试脚本')</script><a href="javascript:alert(1)" onclick="alert(2)">附件说明</a></div>`;

test('extracts Chinese website and WeChat articles and keeps table structure without active content', () => {
  const page = extractKnowledgePage(Buffer.from(markup), new URL(source));
  assert.equal(page.title, '学业奖学金申报通知');
  assert.match(page.text, /特等奖 .*17 分/);
  assert.match(page.html, /<td>特等奖<\/td>/);
  assert.doesNotMatch(page.html, /script|onclick|其他新闻/);
  const standard = extractKnowledgePage(Buffer.from(`<title>校园通知</title>
    <header>网站栏目</header><article><h1>校园通知</h1><p>${'新生请在报到现场核验材料。'.repeat(6)}</p></article>`), new URL('https://example.org/notice'));
  assert.match(standard.text, /在报到现场核验材料/);
  assert.doesNotMatch(standard.text, /网站栏目/);
  assert.throws(() => extractKnowledgePage(Buffer.from('<title>Access denied</title>'), new URL(source)), {status:422});
});

test('blocks nonpublic addresses and WeChat links outside individual articles', async () => {
  for (const address of ['0.0.0.0','10.1.2.3','100.64.0.1','169.254.169.254','127.0.0.1','192.168.1.1',
    '::1','::ffff:127.0.0.1','fe80::1','fc00::1','2001:db8::1','64:ff9b::7f00:1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('1.1.1.1'), true);
  assert.equal(isPublicAddress('2606:4700::1111'), true);
  for (const url of ['http://127.1/', 'http://[::1]/', 'file:///C:/Windows/', 'https://mp.weixin.qq.com/']) {
    await assert.rejects(readKnowledgePage(url), {status:400});
  }
  await assert.rejects(readKnowledgePage('https://mp.weixin.qq.com/mp/wappoc_appmsgcaptcha'), /微信要求安全验证/);
});

test('previews an article once, indexes the table and cites its source after publication', {timeout:90000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'counselor-knowledge-link-'));
  const server = createServer({
    dataFile:join(directory, 'agents.json'), env:{},
    readKnowledgePage:async url => ({...extractKnowledgePage(Buffer.from(markup), new URL(url)), source:url}),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory, {force:true, recursive:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const request = (path, method, data) => fetch(base + path, {
    method, ...(data && {headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)}),
  });
  const links = 'file-knowledge/links/';
  const documents = 'file-knowledge/documents';
  const previewResponse = await request(links+'preview', 'POST', {url:source});
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.source, source);
  assert.equal((await (await request(documents)).json()).documents.length, 0);

  const payload = {previewId:preview.previewId, metadata:{category:'通知',scopeLevel:'college',college:'计算机学院'}};
  const imported = await request(links+'import', 'POST', payload);
  assert.equal(imported.status, 201);
  const {document:{id, enabled}} = await imported.json();
  assert.equal(enabled, false);
  assert.equal((await request(links+'import', 'POST', payload)).status, 409);
  for (let attempt = 0; attempt < 150; attempt++) {
    const {documents:[doc]} = await (await request(documents)).json();
    assert.notEqual(doc.processing.run, 'FAIL', doc.processing.message);
    if (doc.processing.run === 'DONE') break;
    if (attempt === 149) assert.fail('未在规定时间内完成索引');
    await delay(250);
  }

  const documentPath = documents+'/'+id;
  const {chunks} = await (await request(documentPath+'/chunks')).json();
  assert(chunks.some(chunk => /特等奖.*17 分/.test(chunk.content)));
  assert.equal((await request(documentPath, 'PUT', {enabled:true})).status, 200);
  const run = async college => (await request('run', 'POST', {
    agentId:'counselor', question:'学业奖学金特等奖加多少分？', profile:{college},
  })).json();
  const allowed = await run('计算机学院');
  assert(allowed.sources.some(item => item.documentId === id && item.source === source));
  assert.equal((await run('其他学院')).sources.length, 0);
});
