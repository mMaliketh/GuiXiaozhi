import {marked} from './vendor/marked.esm.js';
import DOMPurify from './vendor/purify.es.mjs';
import {enhanceCitations} from './citations.js';

export function renderAnswer(value,className='',sources=[]){
  const root=document.createElement('div');root.className=['markdown-body',className].filter(Boolean).join(' ');
  const text=String(value??'').replace(/^[\u200B\uFEFF]+/,'');
  const purifier=typeof DOMPurify.sanitize==='function'?DOMPurify:DOMPurify(document.defaultView);
  const fragment=purifier.sanitize(marked.parse(text,{gfm:true,breaks:true}),{
    RETURN_DOM_FRAGMENT:true,
    ALLOWED_TAGS:['p','br','strong','b','em','i','del','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','pre','code','table','thead','tbody','tr','th','td','hr','a','sup','sub'],
    ALLOWED_ATTR:['href','title','colspan','rowspan','start'],
    ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,
  });
  root.append(fragment);
  for(const anchor of root.querySelectorAll('a')){
    const href=anchor.getAttribute('href')||'';
    let safe=false;try{safe=['http:','https:','mailto:','tel:'].includes(new URL(href,location.href).protocol);}catch{}
    if(!safe){anchor.replaceWith(document.createTextNode(anchor.textContent));continue;}
    anchor.target='_blank';anchor.rel='noopener noreferrer';
  }
  for(const table of root.querySelectorAll('table')){const wrap=document.createElement('div');wrap.className='answer-table-wrap';wrap.setAttribute('role','region');wrap.setAttribute('aria-label','回答表格，可横向滚动');wrap.tabIndex=0;table.replaceWith(wrap);wrap.append(table);}
  enhanceCitations(root,sources,text);
  return root;
}
