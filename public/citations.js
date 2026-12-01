import {marked} from './vendor/marked.esm.js';

const citationPattern = /\[(\d{1,3}(?:\s*[,，]\s*\d{1,3})*)\]/g;
const tooltipStates = new WeakMap();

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
  const pages = [...new Set(sources.map(source => source.page).filter(page => Number(page) > 0))];
  const type = group.kind === 'file' ? '文件资料' : group.kind === 'web' ? '网页来源' : '知识资料';
  meta.textContent = type + (pages.length ? ' · 第 ' + pages.join('、') + ' 页' : '') +
    (sources.some(source => source.historical) ? ' · 已失效，仅供参考' : '');
  const excerpt = doc.createElement('p');
  excerpt.className = 'citation-tooltip-excerpt';
  excerpt.textContent = [...new Set(sources.map(source => String(source.excerpt || source.summary || '').trim()).filter(Boolean))]
    .join('\n\n').slice(0,420) || '此来源没有可预览的正文片段。';
  const action = doc.createElement('span');
  action.className = 'citation-tooltip-action';
  action.textContent = group.kind === 'file' ? '点击来源标记下载原文件' :
    group.href ? '点击来源标记打开原文' : '已保存的知识资料';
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

export function enhanceCitations(root, sources = [], answer = '') {
  if (!sources.length) return root;
  const doc = root.ownerDocument;
  const groups = groupSources(sources,answer);
  const byIndex = new Map(groups.flatMap(group => group.indexes.map(index => [index,group])));
  const walker = doc.createTreeWalker(root,4);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement.closest('pre, code, a, .answer-citation')) nodes.push(node);
  }
  for (const node of nodes) {
    const matches = [...node.textContent.matchAll(citationPattern)];
    if (!matches.length) continue;
    const fragment = doc.createDocumentFragment();
    let offset = 0;
    let adjacent = new Set();
    for (const match of matches) {
      const before = node.textContent.slice(offset,match.index);
      fragment.append(doc.createTextNode(before));
      if (before.trim()) adjacent = new Set();
      const indexes = match[1].split(/[,，]/).map(value => Number(value.trim()));
      if (indexes.some(index => !byIndex.has(index))) {
        fragment.append(doc.createTextNode(match[0]));
        adjacent = new Set();
      } else {
        const selected = new Map(indexes.map(index => [byIndex.get(index).key,byIndex.get(index)]));
        for (const group of selected.values()) {
          if (!adjacent.has(group.key)) fragment.append(citationBadge(doc,group,indexes.filter(index => byIndex.get(index) === group)));
          adjacent.add(group.key);
        }
      }
      offset = match.index + match[0].length;
    }
    fragment.append(doc.createTextNode(node.textContent.slice(offset)));
    node.replaceWith(fragment);
  }
  return root;
}
