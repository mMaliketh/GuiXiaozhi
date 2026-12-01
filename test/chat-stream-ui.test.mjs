import test from 'node:test';
import assert from 'node:assert/strict';
import {readChatRun, createAnswerReveal, studentReplyPresentation} from '../public/chat-stream.js';

test('a non-model reply reveals only the answer, retaining its status separately and the original record', async () => {
  const answer = '【未调用模型】\n建议核对当年的学生手册。正文里的【未调用模型】示例应保留。';
  const run = {answer, modelCalls:0, mode:'demo', route:'self_service', needsHuman:false};
  const display = studentReplyPresentation(run);
  assert.equal(display.body, answer.slice(answer.indexOf('\n')+1));
  assert.match(display.statusLabel, /未调用模型/);
  assert.equal(display.showScopeAction, false);
  const frames = [];
  await createAnswerReveal(text => frames.push(text)).finish(display.body);
  assert.ok(frames.every(text => !text.startsWith('【')));
  assert.equal(run.answer, answer);
  assert.equal(studentReplyPresentation({answer, mode:'demo'}).body, display.body);
  assert.equal(studentReplyPresentation({answer, mode:'live', modelCalls:1}).body, answer);
  assert.equal(studentReplyPresentation({answer:'正常内容',modelCalls:1}).statusLabel, '');
});

test('scope controls are available only for scope clarification; existing expired-reference notices survive', () => {
  const prefix = '**参考提醒：《指南》已于 2026 年 1 月失效。以下内容仅供参考。**\n\n';
  const answer = prefix+'【未调用模型】\n原文说明。';
  const original = {route:'clarify', modelCalls:0, answer};
  assert.equal(studentReplyPresentation(original).body, prefix+'原文说明。');
  for (const reason of ['missing_scope','scope_mismatch']) {
    assert.equal(studentReplyPresentation({...original, knowledgeStatus:{reason}}).showScopeAction, true);
  }
  assert.equal(studentReplyPresentation({...original, knowledgeStatus:{reason:'no_match'}}).showScopeAction, false);
  assert.equal(studentReplyPresentation({...original, route:'self_service', knowledgeStatus:{reason:'missing_scope'}}).showScopeAction, false);
});

const headers = {'Content-Type':'application/x-ndjson'};
const encode = value => new TextEncoder().encode(value);

test('topic clarifications and their old history records never ask to change consultation scope', () => {
  const base = {route:'clarify', answer:'你想查考试时间，还是报名资格？', modelCalls:0};
  for (const metadata of [
    {knowledgeStatus:{reason:'ambiguous_topic'}},
    {clarificationKey:'calendar-or-credential'},
    {clarificationKey:'calendar-or-credential', knowledgeStatus:{reason:'missing_scope'}},
    {},
  ]) {
    assert.equal(studentReplyPresentation({...base,...metadata}).showScopeAction, false);
  }
});

test('student chat renders a split UTF-8 delta before the final record arrives', async () => {
  let writer, delivered;
  const first = new Promise(resolve => { delivered = resolve; });
  const stream = new ReadableStream({start(controller) { writer = controller; }});
  const record = {id:'x', answer:'可查询。', sources:[]};
  const result = readChatRun(new Response(stream, {headers}), delivered);
  const prefix = '{"type":"thinking"}\r\n\n{"type":"delta","text":"可查询。"}\n';
  const bytes = encode(prefix);
  const cut = encode(prefix.slice(0, prefix.indexOf('可'))).length + 1;
  writer.enqueue(bytes.slice(0, cut));
  writer.enqueue(bytes.slice(cut));
  assert.equal(await first, record.answer);
  writer.enqueue(encode(JSON.stringify({type:'done', run:record})));
  writer.close();
  assert.deepEqual(await result, record);
});

test('student chat accepts an older JSON response and reports interrupted or failed streams', async () => {
  const record = {answer:'完整答案'};
  assert.deepEqual(await readChatRun(Response.json(record), () => {}), record);
  await assert.rejects(readChatRun(new Response('{"type":"thinking"}\n', {headers}), () => {}), /中断/);
  await assert.rejects(readChatRun(new Response('{"type":"error","message":"模型连接超时"}\n', {headers}), () => {}), /模型连接超时/);
});

test('a single complete answer still reveals in steps and ends with the exact original Unicode text', async () => {
  const text = '人🙂工智能'.repeat(8);
  const frames = [];
  const reveal = createAnswerReveal(value => frames.push(value));
  await reveal.finish(text);
  assert.ok(frames.length > 1);
  assert.equal(frames.at(-1), text);
  assert.ok(frames.every((f,i) => text.startsWith(f) && f.isWellFormed() && (!i || frames[i-1].length < f.length)));
});

test('stopping discards pending frames; reduced motion reveals the complete answer at once', async () => {
  const frames = [];
  const reveal = createAnswerReveal(value => frames.push(value));
  reveal.append('这是正在生成的文字');
  const drained = reveal.finish('这是正在生成的文字。');
  reveal.dispose();
  await drained;
  assert.equal(frames.length, 0);
  const reduced = createAnswerReveal(value => frames.push(value), () => true);
  await reduced.finish('马上显示。');
  assert.deepEqual(frames, ['马上显示。']);
});
