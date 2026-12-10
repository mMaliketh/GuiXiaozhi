import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {renderKnowledgeManager} from '../public/knowledge-manager.js';
import {renderGovernanceConfig} from '../public/governance-config-ui.js';
import {governanceSeed} from '../lib/governance-config.mjs';
import {assessDocumentReview} from '../lib/governance-review.mjs';

const tick=()=>new Promise(r=>setImmediate(r));
function uiFixture(t){
 const dom=new JSDOM('<body><main id="root"></main><dialog></dialog></body>',{url:'http://localhost'});
 const doc=dom.window.document;const prior={document:globalThis.document,matchMedia:globalThis.matchMedia,Option:globalThis.Option,confirm:globalThis.confirm};
 Object.assign(globalThis,{document:doc,matchMedia:()=>({matches:false}),Option:dom.window.Option,confirm:()=>true});
 t.after(()=>{dom.window.close();for(const [key,val] of Object.entries(prior)){if(val===undefined)delete globalThis[key];else globalThis[key]=val;}});
 const el=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const add=(n,...children)=>{n.append(...children.filter(Boolean));return n;};
 const button=(text,cb,style='',type='button')=>{const b=el('button','button '+style,text);b.type=type;if(cb)b.addEventListener('click',cb);return b;};
 const field=(label,obj,key,options={})=>{const control=el(options.options?'select':'input');control.setAttribute('aria-label',label);for(const option of options.options||[]){const [v,n]=Array.isArray(option)?option:[option,option];control.append(new dom.window.Option(n,v));}control.value=obj[key]??'';control.addEventListener('input',()=>{obj[key]=control.value;options.change?.(control.value);});const labelNode=add(el('label','field'),el('span','',label),control);labelNode.inputNode=control;return labelNode;};
 const ui={root:doc.querySelector('main'),dialog:doc.querySelector('dialog'),el,add,button,field,stack:(...x)=>add(el('div'),...x),grid:(...x)=>add(el('div'),...x),check:(label)=>el('span','',label),small:t=>el('span','',t),note:t=>el('p','',t),actions:(...x)=>add(el('div'),...x),badge:t=>el('span','',t),toast:()=>{},task:async(_c,work)=>work(),knowledgeScopeText:()=>'',knowledgeValidity:()=>el('span','','长期有效')};
 return {doc,ui,dom};
}
test('知识治理工作台刷新按钮重新读取已保存配置并重绘，不触发写入或治理任务',async t=>{
 const {doc,ui}=uiFixture(t);let config=governanceSeed();let loads=0,renders=0;
 const draw=()=>{renders++;ui.root.replaceChildren();renderGovernanceConfig({...ui,config,providers:[],api:()=>{assert.fail('Refresh must not use a write action');},reload:async()=>{loads++;config={...config,revision:config.revision+1};},render:draw},'studio');};
 draw();
 const refresh=[...doc.querySelectorAll('button')].find(b=>b.textContent==='刷新数据');
 assert.ok(refresh,'knowledge governance must expose refresh control');
 refresh.click();await tick();
 assert.equal(loads,1);assert.equal(renders,2);assert.match(ui.root.textContent,/配置版本 2/);
});
test('知识库列表审核状态筛选四类真实资料，与现有分类组合并重置批量勾选',async t=>{
 const {doc,ui,dom}=uiFixture(t);
 const make=(id,title,reviewStatus,category='通知公告与活动信息')=>({id,title,kind:'text',category,enabled:true,scopeLevel:'school',educationLevels:[],governance:{version:1,workflow:{}},governanceReview:reviewStatus?{reviewStatus,reviewReasons:[],adviceReasons:[]}:null});
 const documents=[make('a','审核通过资料','passed'),make('b','优化建议资料','advice'),make('c','待复核资料','review'),make('d','另一分类复核','review','学生事务与生活服务'),make('e','处理失败资料','failed'),make('f','尚未审核资料',null)];
 const view=renderKnowledgeManager({...ui,api:async()=>({documents,folders:[],connection:{online:true}})});t.after(()=>view.dispose());await tick();
 const filter=()=>doc.querySelector('.kb-selection-toolbar select[aria-label="审核状态"]');
 const titles=()=>[...doc.querySelectorAll('.kb-document-title > strong')].map(el=>el.textContent);
 const choose=(control,val)=>{control.value=val;control.dispatchEvent(new dom.window.Event('input',{bubbles:true}));control.dispatchEvent(new dom.window.Event('change',{bubbles:true}));};
 assert.ok(filter(),'review filter must exist in the bulk action toolbar');
 assert.equal(titles().length,6);
 for(const [status,expected] of [['passed',['审核通过资料']],['advice',['优化建议资料']],['review',['待复核资料','另一分类复核']],['failed',['处理失败资料']]]){
  choose(filter(),status);assert.deepEqual(titles(),expected);
 }
 choose(filter(),'review');
 [...doc.querySelectorAll('button')].find(b=>b.textContent==='全选筛选结果').click();
 assert.match(doc.querySelector('.kb-selection-toolbar').textContent,/已选 2 条/);
 const category=doc.querySelector('select[aria-label="业务分类"]');choose(category,'学生事务与生活服务');
 assert.deepEqual(titles(),['另一分类复核']);assert.match(doc.querySelector('.kb-selection-toolbar').textContent,/已选 0 条/);
 [...doc.querySelectorAll('button')].find(b=>b.textContent==='清除筛选').click();assert.equal(filter().value,'');assert.equal(titles().length,6);
});
test('历史治理处理失败但原资料保留时仍能从知识列表识别失败状态',()=>{
 const review=assessDocumentReview({id:'old',category:'通知公告与活动信息'},{status:'failed',error:'原文件无法解析'});
 assert.equal(review?.reviewStatus,'failed');
});
