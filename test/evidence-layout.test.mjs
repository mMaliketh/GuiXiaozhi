import {test} from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {processKnowledge} from '../lib/knowledge-governance.mjs';import {enhanceCitations} from '../public/citations.js';
const title='学部-2025-人工智能教育学部硕士研究生学业奖学金评定细则（2025年修订）';
const raw='（一）有违法犯罪行为或其他违纪现象，受到违纪处分\n\n的；\n\n（二）出现论文抄袭、造假等学术不端行为的；\n\n四、考核内容\n\n\\- 1 -\n\n人工智能教育学部硕士研究生学业奖学金\n\n评定细则 (\n\n年\n\ni] )';
test('PDF知识加工移除确认的页码及重复标题碎片，拼接断句但保留真实条款',()=>{const chunk={page:1,kind:'text',content:raw};const {chunks}=processKnowledge([chunk],{record:{title,filename:'评定细则.pdf'}});assert.equal(chunk.content,raw);assert.match(chunks[0].content,/受到违纪处分的；/);assert.match(chunks[0].content,/四、考核内容/);assert.doesNotMatch(chunks[0].content,/\\- 1 -|评定细则 \(|i\] \)/);});
test('PDF版面整理不吞掉页码后的真实备注、签发日期、表格数值或人工核对内容',()=>{const chunks=[{page:2,kind:'text',content:'申请条件：提交成绩单。\n\n\\- 2 -\n\n备注：每项加分为 1.5 分。\n\n2026 年 1 月 7 日'},{page:2,kind:'table',content:'| 项目 | 分值 |\n| --- | --- |\n| 发明专利 | 4 |'},{page:2,kind:'verified',content:'人工校对：\n\n一等 10 分'}];const result=processKnowledge(chunks,{record:{title,filename:'细则.pdf'}}).chunks;assert.match(result[0].content,/备注：每项加分为 1\.5 分/);assert.match(result[0].content,/2026 年 1 月 7 日/);assert.equal(result[1].content,chunks[1].content);assert.equal(result[2].content,chunks[2].content);});
test('历史对话PDF引用立即按干净版面显示，并保持标题和来源页码',()=>{const dom=new JSDOM('<body><p>考核内容 [1]。</p></body>');const root=dom.window.document.querySelector('p');const sources=[{id:'pdf-1',title,filename:'评定细则.pdf',sourceType:'file',page:1,excerpt:raw}];enhanceCitations(root,sources,root.textContent);root.querySelector('.answer-citation').dispatchEvent(new dom.window.Event('focus'));const tip=dom.window.document.querySelector('.citation-tooltip'),body=tip.querySelector('.citation-evidence-body');assert.match(body.textContent,/受到违纪处分的；/);assert.match(body.textContent,/四、考核内容/);assert.doesNotMatch(body.textContent,/\- 1 -|评定细则 \(|i\] \)/);assert.match(tip.textContent,/原文第 1 页/);assert.ok(body.querySelector('h3,strong'));dom.window.close();});

test('生成的图片占位符不会阻断页脚标题噪声识别',async()=>{const {normalizePdfLayout}=await import('../public/evidence-format.js');const withImages=raw.replace('人工智能教育学部硕士研究生学业奖学金','![](image_0.png)\n\n![](image_1.png)\n\n人 工 智 能 教育 学 部 硕士 研究 生 学 业 奖 学 金').replace('评定细则 (','![](image_2.png)\n\n评定 细则 (').replace('年\n\ni] )','![](image_3.png)\n\n年\n\n![](image_4.png)\n\ni] )');const repaired=normalizePdfLayout(withImages,{page:1,title});assert.doesNotMatch(repaired.text,/image_\d|评定细则 \(|i\] \)/);assert.match(repaired.text,/四、考核内容/);});


test('文件历史引用不再将无法确认合并关系的空白表格画成错误网格',()=>{
 const dom=new JSDOM('<body><p>科研成果 [1]。</p></body>');const root=dom.window.document.querySelector('p');
 const source={documentId:'file',revision:'rev',sourceType:'file',filename:'细则.pdf',title,contextPassages:[{page:3,ordinal:2,kind:'table',excerpt:'| A1 重大科研成果 | |\n| --- | --- |\n| A 级 A2 顶级科技论文 | 20 |\n| 期刊论文 | |\n| B 级 | 15 |'}],contextComplete:true};
 enhanceCitations(root,[source],root.textContent);root.querySelector('.answer-citation').dispatchEvent(new dom.window.Event('focus'));const tip=dom.window.document.querySelector('.citation-tooltip');
 assert.equal(tip.querySelectorAll('table').length,0);assert.match(tip.textContent,/表格结构待核对/);for(const item of ['A1 重大科研成果','A 级 A2 顶级科技论文','20','15','期刊论文'])assert.ok(tip.textContent.includes(item));dom.window.close();
});
test('已核对几何的独立文件预览保留表头、合并单元格和原始文件链接',()=>{
 const dom=new JSDOM('<body><p>科研成果 [1]。</p></body>');const root=dom.window.document.querySelector('p');
 const source={documentId:'file',revision:'rev',sourceType:'file',filename:'细则.pdf',title,fileUrl:'/api/file-knowledge/documents/file/download',contextPassages:[{page:3,ordinal:2,kind:'table',excerpt:'| 错误两列 | |\n| --- | --- |'}],contextComplete:true,documentPreview:{revision:'rev',pages:[{page:3,ordinals:[2],blocks:[{type:'table',widths:[12,70,18],rows:[[{text:'分级'},{text:'论文成果'},{text:'每篇分值'}],[{text:'A 级',rowspan:2},{text:'A1 重大科研成果'},{text:'20',rowspan:2}],[{text:'A2 顶级科技论文'}]],header:true}]}]}};
 enhanceCitations(root,[source],root.textContent);const badge=root.querySelector('.answer-citation');assert.equal(badge.getAttribute('href'),source.fileUrl);badge.dispatchEvent(new dom.window.Event('focus'));const tip=dom.window.document.querySelector('.citation-tooltip');
 assert.equal(tip.querySelectorAll('table').length,1);assert.equal(tip.querySelectorAll('[rowspan="2"]').length,2);assert.match(tip.textContent,/每篇分值/);assert.match(tip.textContent,/A2 顶级科技论文/);assert.doesNotMatch(tip.textContent,/错误两列/);dom.window.close();
});

test('宽表格自动纵向显示实际列名与对应值，避免横向滚动',()=>{
 const dom=new JSDOM('<body><p>记录 [1]。</p></body>');const root=dom.window.document.querySelector('p');
 const excerpt='| 编号 | 类别 | 名称 | 等级 | 学院 | 备注 |\n| --- | --- | --- | --- | --- | --- |\n| 1 | 科研 | 期刊 | A | 教育学部 | 查看\u003cbr\u003e原文 |';
 enhanceCitations(root,[{id:'xlsx',sourceType:'file',filename:'目录.xlsx',title:'目录',excerpt}],root.textContent);root.querySelector('.answer-citation').dispatchEvent(new dom.window.Event('focus'));
 const tip=dom.window.document.querySelector('.citation-tooltip'),record=tip.querySelector('.citation-table-records dl');
 assert.ok(record);assert.deepEqual([...record.querySelectorAll('dt')].map(el=>el.textContent),['编号','类别','名称','等级','学院','备注']);assert.deepEqual([...record.querySelectorAll('dd')].map(el=>el.textContent),['1','科研','期刊','A','教育学部','查看\n原文']);dom.window.close();
});
