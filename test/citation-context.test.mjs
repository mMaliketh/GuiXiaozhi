import {test} from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {enhanceCitations} from '../public/citations.js';
const title='国家奖学金评选通知';
function preview(source){const dom=new JSDOM('<body><p>前30%的学生需要补交证明 [1]。</p></body>',{url:'http://127.0.0.1/'});const root=dom.window.document.querySelector('p');enhanceCitations(root,[source],root.textContent);root.querySelector('.answer-citation').dispatchEvent(new dom.window.Event('focus'));const tip=dom.window.document.querySelector('.citation-tooltip');return {dom,tip,body:tip.querySelector('.citation-evidence-body')};}
test('完整网页证据上下文按原文顺序展示，不能从第四条开始',()=>{const s0={ordinal:0,page:0,excerpt:'**（二）国家奖学金申请条件：**\n\n1.符合基本条件；\n\n2.学习成绩优异；\n\n3.排名位于前10%；'};const s1={ordinal:1,page:0,excerpt:'4.排名超出前10%但位于前30%，必须提供证明。\n\n**（三）国家励志奖学金条件**\n\n1.家庭经济困难。'};const {dom,tip,body}=preview({id:'w',title,sourceType:'webpage',source:'https://example.edu/a.htm',excerpt:s1.excerpt,previewPassages:[s1],contextPassages:[s1,s0],contextComplete:true});const text=tip.textContent;assert.ok(text.indexOf('国家奖学金申请条件')<text.indexOf('4.排名'));assert.match(text,/1\.符合基本条件/);assert.match(text,/3\.排名位于前10%/);assert.match(text,/4\.排名超出前10%/);assert.match(body.textContent,/国家奖学金申请条件/);dom.window.close();});
test('历史引用缺少前序片段时保留原编号并明确标记节选',()=>{const {dom,tip}=preview({id:'w',title,sourceType:'webpage',source:'https://example.edu/a.htm',excerpt:'4.排名超出前10%但位于前30%。'});assert.match(tip.textContent,/原文节选/);assert.match(tip.textContent,/4\.排名/);dom.window.close();});

test('旧版历史引用没有ordinal时从原始分块ID恢复原文顺序',()=>{const source={id:'document-2',documentId:'document',title,sourceType:'webpage',source:'https://example.edu/a.htm',excerpt:'后续证据',passages:[{id:'document-2',page:0,excerpt:'3.提交证明。'},{id:'document-0',page:0,excerpt:'**申请条件**\n\n1.基本条件。'},{id:'document-1',page:0,excerpt:'2.成绩优异。'}]};const {dom,tip}=preview(source);const text=tip.textContent;assert.ok(text.indexOf('1.基本条件')<text.indexOf('2.成绩优异'));assert.ok(text.indexOf('2.成绩优异')<text.indexOf('3.提交证明'));dom.window.close();});

test('PDF引用优先使用已加工的原文上下文，跨页标题与正文保持连续',()=>{
 const first={ordinal:0,page:1,kind:'text',excerpt:'一、申请条件\n\n符合申请资格。'};
 const heading={ordinal:1,page:1,kind:'text',excerpt:'其他要求。\n\n四、考核内容'};
 const continuation={ordinal:2,page:2,kind:'text',excerpt:'（一）硕士一年级\n\n按照录取成绩进行评定。'};
 const last={ordinal:9,page:5,kind:'text',excerpt:'五、附则\n\n本细则由委员会解释。'};
 const {dom,tip}=preview({id:'pdf',documentId:'pdf',filename:'细则.pdf',sourceType:'file',title,passages:[last,heading],previewPassages:[last,heading],contextPassages:[last,continuation,heading,first],contextComplete:false});
 const text=tip.textContent;assert.ok(text.indexOf('申请条件')>=0);assert.ok(text.indexOf('四、考核内容')<text.indexOf('按照录取成绩进行评定。'));assert.ok(text.indexOf('按照录取成绩进行评定。')<text.indexOf('五、附则'));assert.match(text,/此处省略部分原文/);assert.match(text,/原文节选/);dom.window.close();
});
test('历史片段只有标题而没有已保存的连续正文时明确标注，不拼接其他章节',()=>{
 const {dom,tip}=preview({id:'pdf-1',documentId:'pdf',filename:'细则.pdf',sourceType:'file',title,passages:[{id:'pdf-1',page:1,excerpt:'其他要求。\n\n四、考核内容'},{id:'pdf-8',page:5,excerpt:'五、附则\n\n本细则由委员会解释。'}]});
 assert.match(tip.textContent,/标题后的正文未包含在本次引用范围/);assert.match(tip.textContent,/原文节选/);assert.match(tip.textContent,/此处省略部分原文/);dom.window.close();
});
