import {marked} from './vendor/marked.esm.js';
import createPurifier from './vendor/purify.es.mjs';
import {formatEvidenceExcerpt} from './evidence-format.js';
import {appendLayoutBlocks,isFilePreview,layoutBlocks} from './document-preview.js';

const citationPattern = /\[(\d{1,3}(?:\s*[,，]\s*\d{1,3})*)\]/g;
const tooltipStates = new WeakMap();
let citationSequence=0;

function webUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

export function sourceDownloadUrl(value) {
  const path = String(value || '').replace(/^\/api\/ragflow\//,'/api/file-knowledge/');
  return /^\/api\/file-knowledge\/documents\/[a-zA-Z0-9_-]+\/download$/.test(path) ? path : '';
}

function sourceIdentity(source) {
  const target = sourceTarget(source);
  // Distinct attachments may share the publishing page. Do not merge their
  // document identities just because neither permits downloading the file.
  if (source.sourceType === 'file' && source.documentId) return 'file:' + source.documentId;
  if (target.kind === 'web' && target.sourceUrl) {
    const url = new URL(target.sourceUrl);
    url.hash = '';
    return 'web:' + url.href;
  }
  if (source.documentId) return 'file:' + source.documentId;
  if (target.downloadUrl) return 'file:' + target.downloadUrl;
  return 'text:' + (source.id || source.title || source.excerpt || '');
}

function sourceTarget(source) {
  const downloadUrl = sourceDownloadUrl(source.fileUrl);
  const sourceUrl = webUrl(source.source || source.url);
  const legacyPage = !source.sourceType && !source.originalUrl && sourceUrl &&
    /\.html?$/i.test(new URL(sourceUrl).pathname);
  const webpage = source.sourceType === 'webpage' || source.engine === 'web' || legacyPage;
  const kind = webpage && sourceUrl ? 'web' : downloadUrl ? 'file' : sourceUrl ? 'web' : 'text';
  return {kind,href:kind === 'file' ? downloadUrl : sourceUrl,sourceUrl,downloadUrl};
}

function markers(text) {
  return [...String(text || '').matchAll(citationPattern)].flatMap(match =>
    match[1].split(/[,，]/).map(value => Number(value.trim()))
  );
}

export function citedSourceIndexes(answer) {
  const found = new Set();
  function visit(token) {
    if (!token || typeof token !== 'object') return;
    if (Array.isArray(token)) {
      for (const child of token) visit(child);
      return;
    }
    if (['code','codespan','link','image','html'].includes(token.type)) return;
    if (token.type === 'text' && !token.tokens) {
      for (const index of markers(token.text)) found.add(index);
    }
    for (const key of ['tokens','items','header','rows']) visit(token[key]);
  }
  visit(marked.lexer(String(answer || ''),{gfm:true}));
  return found;
}

export function groupSources(sources = [], answer = '') {
  const cited = citedSourceIndexes(answer);
  const groups = new Map();
  for (const [offset, source] of sources.entries()) {
    if (!source || typeof source !== 'object') continue;
    const index = offset + 1;
    const key = sourceIdentity(source);
    if (!groups.has(key)) {
      const target = sourceTarget(source);
      const kind = target.kind;
      groups.set(key, {
        key, title:String(source.title || (kind === 'file' ? '资料文件' : kind === 'web' ? '网页来源' : '知识资料')),
        ...target,
        indexes:[], sources:[], referencedIndexes:[], referencedSources:[], referenced:false,
      });
    }
    const group = groups.get(key);
    group.indexes.push(index);
    group.sources.push(source);
    if (cited.has(index)) {
      group.referenced = true;
      group.referencedIndexes.push(index);
      group.referencedSources.push(source);
    }
  }
  return [...groups.values()];
}

function tooltipState(doc) {
  if (tooltipStates.has(doc)) return tooltipStates.get(doc);
  const panel = doc.createElement('div');
  panel.className = 'citation-tooltip';
  panel.id = 'answer-citation-tooltip';
  panel.setAttribute('role','tooltip');
  panel.hidden = true;
  doc.body.append(panel);
  const state = {panel, active:null, timer:null};
  state.hide = () => {
    clearTimeout(state.timer);
    state.active?.removeAttribute('aria-describedby');
    state.active = null;
    panel.hidden = true;
  };
  state.hideLater = () => {
    clearTimeout(state.timer);
    state.timer = setTimeout(state.hide,160);
  };
  panel.addEventListener('pointerenter',() => clearTimeout(state.timer));
  panel.addEventListener('pointerleave',state.hideLater);
  doc.addEventListener('keydown',event => { if (event.key === 'Escape') state.hide(); });
  doc.addEventListener('scroll',event => {
    if (!panel.contains(event.target)) state.hide();
  },{capture:true,passive:true});
  doc.defaultView?.addEventListener('resize',state.hide,{passive:true});
  const observer = new doc.defaultView.MutationObserver(() => {
    if (state.active && !state.active.isConnected) state.hide();
  });
  observer.observe(doc.body,{childList:true,subtree:true});
  tooltipStates.set(doc,state);
  return state;
}

// The preview is document reading, not another relevance-ranked search. Use the
// governed index snapshot in its original order, including adjacent pages.
function ordinalOf(part,source){
  if(Number.isInteger(part.ordinal)&&part.ordinal>=0)return part.ordinal;
  const prefix=source.documentId?source.documentId+'-':'';
  const suffix=prefix&&String(part.id||'').startsWith(prefix)?String(part.id).slice(prefix.length):'';
  return /^\d{1,5}$/.test(suffix)?Number(suffix):null;
}
function endsInHeading(text){
  const line=String(text||'').trim().split('\n').at(-1)?.trim()||'';
  const plain=line.replace(/^\*\*(.*?)\*\*$/,'$1').replace(/^#{1,6}\s+/,'');
  if(/^#{1,6}\s+\S/.test(line))return true;
  return plain.length<=38&&!/[。；！？,;!?]/.test(plain)&&/^(?:[一二三四五六七八九十百]+[、．.]|[（(][一二三四五六七八九十百]+[）)]|第[一二三四五六七八九十百\d]+[章节条])\s*\S/.test(plain);
}
function orderedContext(parts,source,complete){
  const ordered=parts.map((part,index)=>({...part,position:index,ordinal:ordinalOf(part,source),excerpt:formatEvidenceExcerpt(part.excerpt,source,part)})).filter(part=>part.excerpt.trim()).sort((a,b)=>{
    if(a.ordinal!==null&&b.ordinal!==null)return a.ordinal-b.ordinal;
    return (Number(a.page)||0)-(Number(b.page)||0)||a.position-b.position;
  });
  const blocks=[];
  for(const part of ordered){
    const previous=blocks.at(-1);
    const contiguous=Boolean(previous&&previous.lastOrdinal!==null&&part.ordinal!==null&&part.ordinal===previous.lastOrdinal+1);
    if(contiguous&&part.page===previous.page&&part.kind===previous.kind){previous.excerpt+='\n\n'+part.excerpt;previous.lastOrdinal=part.ordinal;continue;}
    const gap=previous?(previous.lastOrdinal!==null&&part.ordinal!==null?!contiguous:Number(part.page)>Number(previous.page)+1):part.ordinal!==null&&part.ordinal>0;
    blocks.push({...part,lastOrdinal:part.ordinal,gap,contiguous});
  }
  for(const [index,block] of blocks.entries()){
    if(endsInHeading(block.excerpt)&&!blocks[index+1]?.contiguous){
      block.headingContinuationMissing=true;
      block.headingNote=complete?'未识别到标题后的正文，请核对原文。':'标题后的正文未包含在本次引用范围，请核对原文。';
    }
  }
  return blocks;
}
function citationPreview(sources){
  const passages=[];let partial=false,context=false;
  for(const source of sources){
    const actual=source.contextPassages?.length?source.contextPassages:null;
    const parts=actual||(source.passages?.length?source.passages:source.previewPassages?.length?source.previewPassages:[{id:source.id,page:source.page,ordinal:source.ordinal,kind:source.kind,excerpt:source.excerpt||source.summary||''}]);
    const complete=Boolean(actual&&source.contextComplete);
    const ordered=orderedContext(parts,source,complete);
    if(isFilePreview(source)){
      const layout=source.documentPreview?.revision&&source.documentPreview.revision===source.revision?source.documentPreview.pages||[]:[];
      const byPage=new Map(layout.map(page=>[page.page,page]));const rendered=new Set();
      for(const part of ordered){
        const pageLayout=byPage.get(part.page);
        if(pageLayout?.blocks?.length){
          if(rendered.has(part.page))continue;rendered.add(part.page);
          // A full, version-matched display page replaces its disordered
          // retrieval chunks. Original evidence remains in the run record.
          const last=ordered.filter(item=>item.page===part.page).at(-1);
          passages.push({...part,excerpt:ordered.filter(item=>item.page===part.page).map(item=>item.excerpt).join('\n\n'),layoutBlocks:pageLayout.blocks,layoutMethod:pageLayout.method,headingContinuationMissing:last?.headingContinuationMissing,headingNote:last?.headingNote});
        }else passages.push({...part,layoutBlocks:layoutBlocks(part.excerpt)});
      }
    }else passages.push(...ordered);
    context=context||Boolean(actual);partial=partial||!complete;
  }
  return {passages,partial,context};
}
function showTooltip(anchor, group, sources) {
  const doc = anchor.ownerDocument;
  const state = tooltipState(doc);
  clearTimeout(state.timer);
  state.active?.removeAttribute('aria-describedby');
  state.active = anchor;
  const container = anchor.closest('dialog[open]') || doc.body;
  if (state.panel.parentElement !== container) container.append(state.panel);
  anchor.setAttribute('aria-describedby',state.panel.id);
  const title = doc.createElement('strong');
  title.className = 'citation-tooltip-title';
  title.textContent = group.title;
  const meta = doc.createElement('span');
  meta.className = 'citation-tooltip-meta';
  const pages = [...new Set(sources.flatMap(source=>source.pages?.length?source.pages:[source.page]).filter(page=>Number(page)>0))].sort((a,b)=>a-b);
  const type = group.kind === 'file' ? '文件资料' : group.kind === 'web' ? '网页来源' : '知识资料';
  meta.textContent = type + (pages.length ? ' · 第 ' + pages.join('、') + ' 页' : '') +
    (sources.some(source => source.historical) ? ' · 已失效，仅供参考' : '');
  const excerpt = doc.createElement('div');
  excerpt.className='citation-tooltip-excerpt';
  const {passages,partial,context}=citationPreview(sources);
  if(partial)meta.textContent+=' · 原文节选（部分内容）';else if(context)meta.textContent+=' · 原文上下文';
  const seen=new Set();
  const purifier=typeof createPurifier.sanitize==='function'?createPurifier:createPurifier(doc.defaultView);
  for(const part of passages){
    const text=String(part.excerpt||'').trim();const fingerprint=String(part.page||0)+'|'+text;
    if(!text||seen.has(fingerprint))continue;seen.add(fingerprint);
    const section=doc.createElement('section');section.className='citation-evidence-block';
    if(part.gap){const gap=doc.createElement('span');gap.className='citation-evidence-page';gap.textContent='… 此处省略部分原文 …';section.append(gap);}
    if(Number(part.page)>0){const page=doc.createElement('span');page.className='citation-evidence-page';page.textContent='原文第 '+part.page+' 页';section.append(page);}
    const body=doc.createElement('div');body.className='citation-evidence-body';
    const renderMarkdown=value=>purifier.sanitize(marked.parse(value,{gfm:true,breaks:true}),{RETURN_DOM_FRAGMENT:true,
      ALLOWED_TAGS:['p','br','strong','b','em','i','h1','h2','h3','h4','h5','h6','ul','ol','li','blockquote','pre','code','table','thead','tbody','tr','th','td','hr','sup','sub'],
      ALLOWED_ATTR:['colspan','rowspan','start'],ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false});
    if(part.layoutBlocks?.length)appendLayoutBlocks(body,part.layoutBlocks,renderMarkdown);else body.append(renderMarkdown(text));
    section.append(body);
    if(part.headingContinuationMissing){const note=doc.createElement('span');note.className='citation-evidence-page';note.textContent=part.headingNote;section.append(note);}
    excerpt.append(section);
  }
  if(!excerpt.childElementCount)excerpt.textContent='此来源没有可预览的正文片段。';
  const action = doc.createElement('span');
  action.className = 'citation-tooltip-action';
  action.textContent = group.kind === 'file' ? '点击来源标记下载原文件' :
    group.href ? '点击来源标记打开原文' : '已保存的知识资料';
  const alternative = group.kind === 'file' ? group.sourceUrl : group.downloadUrl;
  if (alternative && alternative !== group.href) {
    const link = doc.createElement('a');
    link.href = alternative;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = group.kind === 'file' ? '打开发布网页 ↗' : '下载已保存副本';
    if (group.kind !== 'file') link.setAttribute('download','');
    action.append(doc.createTextNode(' · '),link);
  }
  state.panel.replaceChildren(title,meta,excerpt,action);
  state.panel.hidden = false;
  const box = anchor.getBoundingClientRect();
  const viewport = doc.defaultView;
  const panel = state.panel.getBoundingClientRect();
  const width = viewport.innerWidth;
  const height = viewport.innerHeight;
  state.panel.style.left = Math.max(12,Math.min(box.left,width-panel.width-12)) + 'px';
  const below = box.bottom + 8;
  state.panel.style.top = Math.max(12,below+panel.height <= height-12 ? below : box.top-panel.height-8) + 'px';
}

function citationBadge(doc, group, indexes) {
  const badge = doc.createElement(group.href ? 'a' : 'button');
  badge.className = 'answer-citation';
  badge.dataset.citation = indexes.join(',');
  badge.dataset.sourceKey = group.key;
  const action = group.kind === 'file' ? '下载原文件' : group.href ? '打开原文' : '查看资料';
  badge.setAttribute('aria-label','来源：' + group.title + '，' + action);
  if (group.href) {
    badge.href = group.href;
    badge.target = '_blank';
    badge.rel = 'noopener noreferrer';
    if (group.kind === 'file') badge.setAttribute('download','');
  } else {
    badge.type = 'button';
  }
  const icon = doc.createElement('span');
  icon.className = 'answer-citation-icon';
  icon.setAttribute('aria-hidden','true');
  icon.textContent = group.kind === 'file' ? '▤' : group.kind === 'web' ? '↗' : '▧';
  const label = doc.createElement('span');
  label.className = 'answer-citation-label';
  label.textContent = group.title;
  badge.append(icon,label);
  const excerpts = group.sources.filter((_source,offset) => indexes.includes(group.indexes[offset]));
  const reveal = () => showTooltip(badge,group,excerpts);
  badge.addEventListener('pointerenter',reveal);
  badge.addEventListener('focus',reveal);
  badge.addEventListener('pointerleave',() => tooltipState(doc).hideLater());
  badge.addEventListener('blur',() => tooltipState(doc).hideLater());
  badge.addEventListener('click',() => {
    if (group.href) tooltipState(doc).hide();
    else reveal();
  });
  return badge;
}

// Number documents by their first citation in this answer, independently of
// underlying fragment indexes. Keep the original stored answer untouched.
function inlineReference(doc,root,entry){
  const link=doc.createElement('a');
  link.className='answer-reference';
  link.href='#'+entry.targetId;
  link.textContent='['+entry.number+']';
  link.setAttribute('aria-label','引用 '+link.textContent+'：'+entry.group.title+'，跳转到文末来源');
  link.addEventListener('click',event=>{
    event.preventDefault(); // The app uses its hash for page navigation.
    const target=entry.target;
    if(!target?.isConnected)return;
    tooltipStates.get(doc)?.hide();
    for(const previous of root.querySelectorAll('.is-reference-target'))previous.classList.remove('is-reference-target');
    target.classList.add('is-reference-target');
    // Focus the source container, not the tooltip-enabled file link.
    target.focus({preventScroll:true});
    const reduceMotion=doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    target.scrollIntoView?.({behavior:reduceMotion?'auto':'smooth',block:'center',inline:'nearest'});
  });
  return link;
}

export function enhanceCitations(root, sources = [], answer = '') {
  if (!sources.length) return root;
  const doc = root.ownerDocument;
  const groups = groupSources(sources,answer);
  const byIndex = new Map(groups.flatMap(group => group.indexes.map(index => [index,group])));
  const walker = doc.createTreeWalker(root,4);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement.closest('pre, code, a, .answer-citation, .answer-citation-footer')) nodes.push(node);
  }
  const sequence=++citationSequence;
  const referenced=new Map();
  const indicesOf=match=>match[1].split(/[,，]/).map(value=>Number(value.trim()));
  for(const node of nodes){
    const text=node.textContent, matches=[...text.matchAll(citationPattern)];
    const fragment=doc.createDocumentFragment();
    let offset=0,changed=false;
    for(let i=0;i<matches.length;i++){
      const match=matches[i], first=indicesOf(match);
      // Unknown indices are not invented or silently removed.
      if(first.some(index=>!byIndex.has(index)))continue;
      const start=match.index;
      let end=start+match[0].length, indexes=[...first];
      // Merge neighboring citation markers, including [1],[2] and [1,2].
      // Normal sentence punctuation and text must remain untouched.
      while(i+1<matches.length){
        const next=matches[i+1], nextIndexes=indicesOf(next);
        if(!/^[ \t,，]*$/u.test(text.slice(end,next.index))||nextIndexes.some(index=>!byIndex.has(index)))break;
        indexes.push(...nextIndexes);
        end=next.index+next[0].length;
        i++;
      }
      fragment.append(doc.createTextNode(text.slice(offset,start).replace(/[ \t]+$/u,'')));      const entries=new Map();
      for(const index of indexes){
        const group=byIndex.get(index);
        if(!referenced.has(group.key)){
          const number=referenced.size+1;
          referenced.set(group.key,{group,number,targetId:'answer-source-'+sequence+'-'+number,indexes:new Set()});
        }
        const entry=referenced.get(group.key);
        entry.indexes.add(index);        entries.set(group.key,entry);
      }
      const inline=doc.createElement('span');
      inline.className='answer-reference-group';
      for(const entry of entries.values()){
        if(inline.childNodes.length)inline.append(doc.createTextNode(','));
        inline.append(inlineReference(doc,root,entry));
      }
      fragment.append(inline);
      offset=end;changed=true;
    }
    if(changed){fragment.append(doc.createTextNode(text.slice(offset)));node.replaceWith(fragment);}
  }
  if (referenced.size) {
    const footer = doc.createElement('div');
    footer.className = 'answer-citation-footer';
    const heading = doc.createElement('span');
    heading.className = 'answer-citation-heading';
    heading.textContent = '本次引用 · ' + referenced.size + ' 个来源';
    const list = doc.createElement('div');
    list.className = 'answer-citation-list';
    for (const entry of referenced.values()) {
      const {group,indexes,number,targetId}=entry;
      const source=doc.createElement('div');
      source.className='answer-citation-entry';
      source.id=targetId;
      source.tabIndex=-1;
      source.setAttribute('aria-label','参考文献 ['+number+']：'+group.title);
      const badge=citationBadge(doc,group,[...indexes]);
      const label=doc.createElement('span');
      label.className='answer-citation-number';
      label.textContent='['+number+']';
      badge.prepend(label);
      source.append(badge);list.append(source);
      entry.target=source;
    }
    footer.append(heading,list);
    root.append(footer);
  }
  return root;
}
