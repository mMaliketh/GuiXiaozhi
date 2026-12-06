import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {planKnowledgeCategoryMigration} from '../lib/knowledge-category-migration.mjs';

test('migration assigns folder categories, unfiles records, and backs up original manifests', () => {
  const data = mkdtempSync(join(tmpdir(),'guixiaozhi-categories-'));
  const folder = {id:'folder-02',name:'02 奖助贷补与评优表彰',parentId:''};
  const retained = {id:'department',name:'人工智能教育学部',parentId:''};
  const file = {id:'file-1',title:'奖学金办法',category:'通知',folderId:folder.id,source:'original.pdf'};
  const text = {id:'text-1',title:'本科生个人课表查询（智慧教务）',category:'办事流程',folderId:'',content:'保留正文'};
  const departmentText = {id:'text-2',title:'现任领导-华中师范大学人工智能教育学部',category:'通知',folderId:retained.id,content:'学部领导信息'};
  const workspace = {knowledge:[text,departmentText],settings:{school:'测试大学'},runs:[]};
  try {
    mkdirSync(join(data,'file-knowledge'));
    writeFileSync(join(data,'knowledge-folders.json'),JSON.stringify([folder,retained]));
    writeFileSync(join(data,'file-knowledge','manifest.json'),JSON.stringify([file]));
    writeFileSync(join(data,'workspace.json'),JSON.stringify(workspace));
    const cli=resolve('scripts/migrate-knowledge-categories.mjs');
    execFileSync(process.execPath,[cli,data],{encoding:'utf8'});
    assert.equal(JSON.parse(readFileSync(join(data,'knowledge-folders.json')).toString()).length,2);
    execFileSync(process.execPath,[cli,data,'--apply'],{encoding:'utf8'});
    const files=JSON.parse(readFileSync(join(data,'file-knowledge','manifest.json')));
    const migrated=JSON.parse(readFileSync(join(data,'workspace.json')));
    assert.equal(files[0].category,'奖助贷补与评优表彰');
    assert.equal(files[0].folderId,'');
    assert.equal(files[0].source,'original.pdf');
    assert.equal(migrated.knowledge[0].category,'学业发展与科研创新');
    assert.equal(migrated.knowledge[0].content,'保留正文');
    assert.equal(migrated.knowledge[1].category,'学生事务与生活服务');
    assert.equal(migrated.knowledge[1].folderId,retained.id);
    assert.deepEqual(JSON.parse(readFileSync(join(data,'knowledge-folders.json'))),[retained]);
    const backup=readdirSync(data).find(name=>name.startsWith('category-migration-backup-'));
    assert.ok(backup);
    assert.deepEqual(JSON.parse(readFileSync(join(data,backup,'folders.json'))),[folder,retained]);
  } finally {
    rmSync(data,{recursive:true,force:true});
  }
});

test('migration refuses unknown folder and ambiguous unfiled category', () => {
  assert.throws(() => planKnowledgeCategoryMigration({
    folders:[{id:'other',name:'其他'}],
    files:[{id:'x',title:'未知',category:'通知',folderId:'other'}],
    workspace:{knowledge:[]},
  }),/需要明确新分类/);
  assert.throws(() => planKnowledgeCategoryMigration({
    folders:[],files:[{id:'x',title:'未知',category:'通知',folderId:''}],
    workspace:{knowledge:[]},
  }),/需要明确新分类/);
});
