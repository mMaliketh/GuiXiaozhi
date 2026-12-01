import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {openWorkspace, validateKnowledge} from '../lib/workspace.mjs';

const item = {title:'借阅指南', category:'办事流程', content:'学生证可用于图书借阅。'};
const question = '借书可以使用哪种证件？';

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), 'knowledge-question-'));
  t.after(() => rmSync(directory, {recursive:true, force:true}));
  return directory;
}

test('knowledge accepts an optional homepage question of up to 120 characters', () => {
  assert.equal(validateKnowledge(item).recommendedQuestion, '');
  const longest = '字'.repeat(120);
  assert.equal(validateKnowledge({...item, recommendedQuestion:longest}).recommendedQuestion, longest);
  assert.throws(() => validateKnowledge({...item, recommendedQuestion:longest+'字'}), /120/);
});

test('text recommendations persist through batch changes and can be withdrawn', t => {
  const store = join(temporaryDirectory(t), 'workspace.json');
  const workspace = openWorkspace(store, []);
  const text = workspace.create('knowledge', {...item, recommendedQuestion:' '+question+' '});
  workspace.updateKnowledgeMany([text.id], {validFrom:'2025-01-01'});
  const reopened = openWorkspace(store, []);
  const saved = reopened.snapshot().knowledge.find(record => record.id === text.id);
  assert.equal(saved.recommendedQuestion, question);
  reopened.update('knowledge', text.id, {...saved, recommendedQuestion:''});
  assert.equal(reopened.snapshot().knowledge.find(record => record.id === text.id).recommendedQuestion, '');
});

test('published file scopes expose the individual reviewed question and title after a batch update', async t => {
  const {createFileKnowledge} = await import('../lib/file-knowledge.mjs');
  const directory = temporaryDirectory(t);
  const folder = join(directory, 'file-knowledge');
  mkdirSync(folder);
  const file = {id:'guide', title:item.title, category:item.category, enabled:true, processing:{run:'DONE'}};
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify([file, {...file, id:'draft', enabled:false}]));

  const files = createFileKnowledge({directory});
  files.update(file.id, {recommendedQuestion:question});
  files.updateMany([file.id], {validTo:'2027-06-30'});
  const reopened = createFileKnowledge({directory});
  const published = reopened.status().publishedScopes;
  assert.equal(published.length, 1);
  assert.equal(published[0].title, item.title);
  assert.equal(published[0].recommendedQuestion, question);
  assert.equal(published[0].validTo, '2027-06-30');
  reopened.update(file.id, {recommendedQuestion:''});
  assert.equal(reopened.status().publishedScopes[0].recommendedQuestion, '');
});
