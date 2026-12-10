import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildDocumentPreview,readDocumentPreview,attachDocumentPreview} from '../lib/document-preview.mjs';

test('文件预览与检索索引独立，保持人工内容和原文件，并限制到相同版本和完整来源页',async t=>{
  const root=await mkdtemp(join(tmpdir(),'counselor-document-preview-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const original=join(root,'file.pdf');await writeFile(original,'original bytes');
  const record={id:'file',revision:'v1',filename:'file.pdf',title:'示例说明',allowDownload:false};
  const chunks=[{ordinal:0,page:1,kind:'text',content:'说明：以下为计分标准。'},{ordinal:1,page:1,kind:'table',content:'| A 级 | |\n| --- | --- |\n| B 级 | 15 |'},{ordinal:2,page:1,kind:'verified',content:'人工核对备注：以正式通知为准。'},{ordinal:3,page:2,kind:'text',content:'后续条款。'}];
  const backup=structuredClone(chunks);
  const nativeLayout=async (_path,pages)=>{assert.deepEqual(pages,[1]);return [{page:1,blocks:[{type:'text',text:'说明：以下为计分标准。'},{type:'table',header:true,rows:[[{text:'等级'},{text:'分值'}],[{text:'B 级'},{text:'15'}]]}]}];};
  const preview=await buildDocumentPreview({root,record,chunks,originalPath:original,nativeLayout});
  assert.equal(preview.summary.nativePages,1);assert.equal(preview.summary.tables,1);assert.equal(preview.summary.uncertainTables,0);
  assert.equal(preview.pages[0].blocks[0].text,chunks[2].content);assert.deepEqual(chunks,backup);assert.equal(await readFile(original,'utf8'),'original bytes');assert.equal(record.allowDownload,false);
  assert.deepEqual(readDocumentPreview(root,record),preview);
  const source={documentId:'file',revision:'v1',contextPassages:chunks.map(c=>({ordinal:c.ordinal,page:c.page,excerpt:c.content}))};
  assert.equal(attachDocumentPreview(root,record,source).documentPreview.pages.length,2);
  assert.equal(attachDocumentPreview(root,record,{...source,revision:'v0'}).documentPreview,undefined);
  const partial=attachDocumentPreview(root,record,{...source,contextPassages:source.contextPassages.slice(1)});assert.deepEqual(partial.documentPreview.pages.map(p=>p.page),[2]);
});

test('没有 PDF 几何能力时安全重排其他文件和不可信表格，网站不改变',async t=>{
  const root=await mkdtemp(join(tmpdir(),'counselor-document-preview-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const chunks=[{page:0,kind:'table',content:'| 项目 | 分值 |\n| --- | --- |\n| A | |\n| B | 15 |'},{page:0,kind:'text',content:'请按照通知提交。'}];
  const preview=await buildDocumentPreview({root,record:{id:'doc',revision:'r1',filename:'通知.docx'},chunks});
  assert.equal(preview.summary.uncertainTables,1);assert.equal(preview.pages[0].blocks[0].type,'uncertain-table');assert.deepEqual(preview.pages[0].blocks[0].rows,[['项目','分值'],['A'],['B','15']]);
  assert.equal(await buildDocumentPreview({root,record:{id:'web',revision:'r1',filename:'通知.html'},chunks}),null);
});
