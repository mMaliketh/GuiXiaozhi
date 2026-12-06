import {copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {planKnowledgeCategoryMigration} from '../lib/knowledge-category-migration.mjs';

const dataDir = resolve(process.argv[2] || './data');
const apply = process.argv.includes('--apply');
const paths = {
  folders:join(dataDir,'knowledge-folders.json'),
  files:join(dataDir,'file-knowledge','manifest.json'),
  workspace:join(dataDir,'workspace.json'),
};
const original = Object.fromEntries(Object.entries(paths).map(([key,path]) => {
  if (!existsSync(path)) throw new Error('缺少资料清单：' + path);
  return [key,readFileSync(path,'utf8')];
}));
const plan = planKnowledgeCategoryMigration({
  folders:JSON.parse(original.folders),
  files:JSON.parse(original.files),
  workspace:JSON.parse(original.workspace),
});
console.log(JSON.stringify(plan.summary,null,2));
if (!apply) {
  console.log('仅预览；停止网站服务并备份整个 data 目录后，使用 --apply 执行。');
  process.exit(0);
}
const stamp = new Date().toISOString().replace(/[:.]/g,'-');
const backup = join(dataDir,'category-migration-backup-'+stamp);
mkdirSync(backup,{recursive:true});
for (const [key,path] of Object.entries(paths)) copyFileSync(path,join(backup,key+'.json'));
const next = {
  folders:plan.folders,
  files:plan.files,
  workspace:plan.workspace,
};
try {
  for (const [key,path] of Object.entries(paths)) {
    const temp = path+'.category-migration.tmp';
    writeFileSync(temp,JSON.stringify(next[key],null,2)+'\n',{flag:'wx'});
    renameSync(temp,path);
  }
} catch (error) {
  for (const [key,path] of Object.entries(paths)) copyFileSync(join(backup,key+'.json'),path);
  throw error;
}
console.log('迁移完成；原始清单备份：'+backup);
