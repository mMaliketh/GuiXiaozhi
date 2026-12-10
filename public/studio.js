import {formatEvidenceExcerpt} from './evidence-format.js';
import {renderGovernanceConfig} from './governance-config-ui.js';
import {renderAnswer} from './answer-renderer.js';
import {readChatRun, createAnswerReveal, studentReplyPresentation} from './chat-stream.js';
import {activityDates,datePresets,distributionChart,trendChart} from './activity.js';
import {openWebsiteImport} from './website-import.js';
import {renderKnowledgeManager} from './knowledge-manager.js';
import {groupSources} from './citations.js';
import {eligibleHomeMaterials, homeQuestionLabels} from './home-questions.js';
import {educationLabels, matchesKnowledgeScope} from './knowledge-scope.js';
import {knowledgeCategories} from './knowledge-categories.js';
const $ = id => document.getElementById(id);
const app = $('app');
const dialog = $('dialog');
const sections = [
  ['chat', '学生问答', '✦'], ['studio', '工作台', '▦'],
  ['knowledge', '知识库', '▤'], ['activity', '对话与数据', '▥'],
  ['workflows', '工作流', '⑂'], ['team', '协作团队', '◇'],
  ['models', '模型接入', '⌁'], ['docs', '使用文档', '▧'],
];
const primarySections=[['chat','学生问答'],['knowledge','知识库'],['activity','对话与数据']];
const managementViews=['studio','workflows','team','models','docs'];
const categoryNames = knowledgeCategories;
const nodeNames = { start: '开始', retrieve: '知识检索', agent: '智能体处理', parallel: '并行协作', condition: '条件判断', end: '结束' };
const nodeIcons = { start: '▷', retrieve: '▤', agent: '✦', parallel: '◇', condition: '⑂', end: '□' };
const defaults = { temperature: 0.3, maxTokens: 2048, historyTurns: 5, topK: 5, threshold: 0.08, offTopicMode: 'brief' };
let state = { providers: [], agents: [], workspace: { settings: {}, specialists: [], workflows: [], knowledge: [] } };
let view = 'chat';
let managementApplication=sessionStorage.getItem('guixiaozhi.management.application')==='governance'?'governance':'student';
let agentDraft, agentBaseline;
let agentSaving = false;
let flowId, nodeId, flowDrafts = new Map();
let profile = { school:'', college:'', major:'', grade:'', studentId:'', educationLevel:'', scopeMode:'' };
const scopeModes = {'':'按所填范围匹配', school:'仅校级', college:'本学部＋校级'};
const educationPreference = 'guixiaozhi.student.educationLevel';
let turns = [], sessionId = '', running = false, runController;
let chatDraft='';
const sessionDrafts = new Map();
const narrowChat = matchMedia('(max-width: 720px)');
let desktopHistoryOpen = false, mobileHistoryOpen = false;
let chatHistory, historySelection;
let profileSettingsPending = false;
let recordsTab = 'runs', recordsQuery = '';
let activityTab = 'analytics', activityPreset = '15d', activityRange = activityDates(activityPreset);
let customActivityRange;
const knowledgeLevelNames={school:'校级',college:'院级',major:'专业'};
let knowledgeView, knowledgeFolders=[];
let toastTimer, loadSequence = 0;
const providerActivity = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['nav-icon', 'panel-icon', 'agent-avatar', 'placeholder-icon'].includes(className) || className?.startsWith('node-icon ')) node.setAttribute('aria-hidden', 'true');
  if (text !== undefined) node.textContent = text;
  return node;
}
function appIcon(name){
  const paths={chat:'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z',studio:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',knowledge:'M4 3h13a3 3 0 0 1 3 3v15H7a3 3 0 0 1-3-3V3z M4 17h16 M8 7h8 M8 11h6',records:'M12 8v4l3 2 M21 12a9 9 0 1 1-3-6.7 M21 3v6h-6',analytics:'M4 20h17 M7 16V9 M12 16V4 M17 16v-5',workflows:'M6 3v12a3 3 0 0 0 3 3h8 M6 8h11 M14 5l3 3-3 3 M14 15l3 3-3 3',team:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.9 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',models:'M8 3v5 M16 3v5 M6 8h12v3a6 6 0 0 1-12 0V8z M12 17v4',docs:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h6'};
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');icon.setAttribute('stroke-width','1.7');icon.setAttribute('stroke-linecap','round');icon.setAttribute('stroke-linejoin','round');icon.setAttribute('aria-hidden','true');icon.classList.add('app-icon');
  const chatPaths = {
    plus:'M12 5v14 M5 12h14',
    search:'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
    send:'M12 19V5 M5 12l7-7 7 7',
    stop:'M7 7h10v10H7z',
    copy:'M8 8h12v12H8z M16 4H4v12',
    check:'m5 12 4 4L19 6',
  };
  const path=document.createElementNS(icon.namespaceURI,'path');path.setAttribute('d',paths[name]||chatPaths[name]||paths.chat);icon.append(path);return icon;
}
function add(parent, ...children) { parent.append(...children.filter(Boolean)); return parent; }
function button(text, action, style = 'secondary', type = 'button') {
  const node = el('button', 'button ' + style, text);
  node.type = type;
  if (action) node.addEventListener('click', action);
  return node;
}
function grid(...children) { return add(el('div', 'grid two'), ...children); }
function stack(...children) { return add(el('div', 'form-stack'), ...children); }
function badge(text, style = '') { return el('span', 'badge ' + style, text); }
function note(text, style = '') { return el('p', 'note ' + style, text); }
function actions(...children) { return add(el('div', 'actions'), ...children); }
function small(text) { return el('p', 'muted small-text', text); }
function info(text, className = '') { return el('span', 'muted small-text ' + className, text); }
function clone(value) { return structuredClone(value); }
function safeUrl(value) {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : null; } catch { return null; }
}
function link(text, href, className = '') {
  const node = el('a', className, text);
  node.href = href;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}
function toast(text, error = false) {
  const node = $('toast');
  node.textContent = text;
  node.hidden = false;
  node.classList.toggle('error', error);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 4500);
}
function field(label, object, key, options = {}) {
  const wrap = el('label', 'field');
  const caption = el('span', 'field-label', label);
  const control = options.options ? el('select') : options.rows ? el('textarea') : el('input');
  control.setAttribute('aria-label',label);
  if (options.options) for (const option of options.options) {
    const [value, name] = Array.isArray(option) ? option : [option, option];
    control.add(new Option(name, value));
  }
  if (options.rows) control.rows = options.rows;
  if (!options.rows && !options.options) control.type = options.type || 'text';
  if (options.id) control.id = options.id;
  if (options.required) { control.required = true; caption.append(el('span', 'required', '*')); }
  for (const attr of ['min', 'max', 'step', 'maxLength', 'placeholder']) if (options[attr] !== undefined) control[attr] = options[attr];
  control.value = object[key] ?? '';
  control.addEventListener('input', () => {
    object[key] = options.type === 'number' ? (control.value === '' ? '' : Number(control.value)) : control.value;
    options.change?.(control.value);
  });
  wrap.append(caption, control);
  if (options.help) wrap.append(el('span', 'field-help', options.help));
  wrap.inputNode = control;
  return wrap;
}
function check(label, object, key, change) {
  const wrap = el('label', 'check-row');
  const control = el('input');
  control.type = 'checkbox'; control.checked = object[key] !== false;
  control.addEventListener('change', () => { object[key] = control.checked; change?.(); });
  wrap.append(control, document.createTextNode(label));
  return wrap;
}
function card(title, subtitle, icon, content, controls) {
  const node = el('section', 'card');
  const heading = el('div', 'card-head');
  const label = el('div', 'head-label');
  if (icon) label.append(el('div', 'panel-icon', icon));
  label.append(add(el('div'), el('h2', '', title), subtitle && el('p', '', subtitle)));
  heading.append(label);
  if (controls) heading.append(controls);
  node.append(heading);
  if (content) node.append(add(el('div', 'card-body'), content));
  return node;
}
function details(title, content, className = 'detail-box', open = false) {
  const node = el('details', className); node.open = open;
  node.append(el('summary', '', title), content);
  return node;
}
function heading(title, description, controls) {
  return add(el('div', 'section-heading'), add(el('div'), el('h1', '', title), description && el('p', '', description)),
    add(el('div','actions page-heading-actions'),refreshButton(),controls));
}
function refreshButton() {
  const refresh = button('刷新数据',() => task(refresh,async () => {
    await reloadData();
    setView(location.hash.slice(1));
    toast('数据已刷新。');
  }),'subtle');
  refresh.id = 'refresh';
  return refresh;
}
function empty(title, description, control) {
  return add(el('div', 'empty'), el('div', 'panel-icon', '◇'), el('h3', '', title), el('p', '', description), control);
}
function scopeText(value, includeEducation = true) {
  const parts = ['school','college','major','grade'].map(key => value?.[key]).filter(Boolean);
  if (value?.scopeMode && scopeModes[value.scopeMode]) parts.push(scopeModes[value.scopeMode]);
  if (includeEducation && educationLabels[value?.educationLevel]) parts.push(educationLabels[value.educationLevel]);
  return parts.join(' / ') || '所有学校、学院与专业';
}
function applyWorkspaceProfile(settings) {
  for (const key of ['school','college','major','grade','scopeMode','educationLevel']) profile[key] = settings[key] || '';
  try {
    const remembered = localStorage.getItem(educationPreference);
    if (remembered === '' || Object.hasOwn(educationLabels, remembered)) profile.educationLevel = remembered;
  } catch {}
}
function dateText(value) { if (!value) return '—'; const time = new Date(value); return Number.isNaN(time.getTime()) ? value : time.toLocaleString('zh-CN', { hour12: false }); }
function providerName(id) { return id === 'inherit' ? '跟随主智能体' : state.providers.find(p => p.id === id)?.name || id; }
function providerOptions(inherit = false) { return [...(inherit ? [['inherit', '跟随主智能体']] : []), ...state.providers.map(p => [p.id, p.name])]; }
function runModelLabel(run) {
  if (run.modelCalls === 0) return '未调用模型';
  return run.mode === 'demo' ? '本地演示' : '真实模型 · ' + (run.modelCalls || 1) + ' 次调用';
}
function missingWorkflowProviders(agent) {
  const workflow = state.workspace.workflows.find(item => item.id === agent.workflowId);
  const providerIds = new Set([agent.provider]);
  for (const node of workflow?.nodes || []) {
    const references = node.agentIds || (node.agentId ? [node.agentId] : []);
    for (const reference of references) {
      const specialist = state.workspace.specialists.find(item => item.id === reference);
      if (specialist) providerIds.add(specialist.provider === 'inherit' ? agent.provider : specialist.provider);
    }
  }
  return state.providers.filter(item => item.id !== 'demo' && providerIds.has(item.id) && !item.configured);
}
function specialistOptions() { return state.workspace.specialists.map(p => [p.id, p.name + (p.enabled ? '' : '（已停用）')]); }
function table(headers, rows) {
  const node = el('table');
  const head = el('tr'); headers.forEach(text => head.append(el('th', '', text)));
  node.append(add(el('thead'), head));
  const body = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const value of row) { const td = el('td'); td.append(value instanceof Node ? value : document.createTextNode(String(value ?? '—'))); tr.append(td); }
    body.append(tr);
  }
  node.append(body);
  return add(el('div', 'table-wrap'), node);
}
async function api(path, method = 'GET', body, signal) {
  const result = await fetch('/api/' + path, { method, signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!result.ok) { const value = await result.json().catch(() => ({})); throw new Error(value.error || '请求失败（' + result.status + '）'); }
  return result.status === 204 ? null : result.json();
}
async function task(control, work) {
  if (control.disabled) return;
  control.disabled = true;
  try { await work(); } catch (error) { toast(error.message, true); } finally { control.disabled = false; }
}
function openDialog(title, content) {
  $('dialog-title').textContent = title;
  $('dialog-content').replaceChildren(content);
  dialog.showModal();
}
$('dialog-close').addEventListener('click', () => dialog.close());
function formDialog(title, content, save, saveText = '保存', saveStyle = '') {
  const form = el('form');
  const error = el('p', 'error-text'); error.setAttribute('role', 'alert');
  const submit = button(saveText, null, saveStyle, 'submit');
  form.append(content, error, add(el('div', 'dialog-actions'), button('取消', () => dialog.close()), submit));
  form.addEventListener('submit', event => {
    event.preventDefault();
    task(submit, async () => {
      error.textContent = '';
      try { await save(); if(dialog.open&&form.isConnected)dialog.close(); } catch (reason) { error.textContent = reason.message; }
    });
  });
  openDialog(title, form);
}
function download(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = el('a'); anchor.href = url; anchor.download = name; document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
function setView(next) {
  if (['activity','analytics','records'].includes(next)) {
    activityTab = next === 'records' ? 'records' : 'analytics';
    next = 'activity';
  }
  view = sections.some(([id]) => id === next) ? next : 'chat';
  if (view !== 'chat') {
    cancelHistorySelection();
    mobileHistoryOpen = false;
  }
  document.body.classList.toggle('chat-view',view==='chat');
  document.body.classList.toggle('activity-view',view==='activity');
  setManagementMenu(false);
  for(const node of $('top-navigation').querySelectorAll('[data-view]')){const active=node.dataset.view==='management'?managementViews.includes(view):node.dataset.view===view;node.classList.toggle('active',active);if(active)node.setAttribute('aria-current','page');else node.removeAttribute('aria-current');}
  render();
}
for(const [id,label] of primarySections){const node=button('',()=>{location.hash=id;},'platform-nav-link');node.dataset.view=id;node.append(appIcon(id==='activity'?'analytics':id),el('span','',label));$('top-navigation').append(node);}
const managementGroup=el('div','top-menu-group');
const managementButton=button('',()=>setManagementMenu(managementMenu.hidden),'platform-nav-link');managementButton.id='management-toggle';managementButton.dataset.view='management';managementButton.setAttribute('aria-haspopup','menu');managementButton.setAttribute('aria-expanded','false');managementButton.setAttribute('aria-controls','management-menu');
const chevron=el('span','menu-chevron','⌄');chevron.setAttribute('aria-hidden','true');managementButton.append(appIcon('studio'),el('span','','管理配置'),chevron);
const managementMenu=el('div','top-menu-panel');managementMenu.id='management-menu';managementMenu.hidden=true;managementMenu.setAttribute('role','menu');managementMenu.setAttribute('aria-labelledby','management-toggle');
for(const id of managementViews){const label=sections.find(section=>section[0]===id)[1];const node=button('',()=>{location.hash=id;setManagementMenu(false,{returnFocus:true});},'top-menu-item');node.dataset.view=id;node.setAttribute('role','menuitem');node.append(appIcon(id),el('span','',label));managementMenu.append(node);}
managementGroup.append(managementButton,managementMenu);$('top-navigation').append(managementGroup);
function setManagementMenu(open,{returnFocus=false}={}){managementMenu.hidden=!open;managementButton.setAttribute('aria-expanded',String(open));if(returnFocus)managementButton.focus();}
document.addEventListener('pointerdown',event=>{if(!managementGroup.contains(event.target))setManagementMenu(false);});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!managementMenu.hidden){event.preventDefault();setManagementMenu(false,{returnFocus:true});}});
managementGroup.addEventListener('keydown',event=>{
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();const items=[...managementMenu.querySelectorAll('[role="menuitem"]')];
  if(managementMenu.hidden){setManagementMenu(true);(event.key==='ArrowUp'||event.key==='End'?items.at(-1):items[0]).focus();return;}
  const current=items.indexOf(document.activeElement);const index=event.key==='Home'?0:event.key==='End'?items.length-1:(current+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;items[index].focus();
});
managementGroup.addEventListener('focusout',event=>{if(!managementGroup.contains(event.relatedTarget))setManagementMenu(false);});
window.addEventListener('hashchange', () => setView(location.hash.slice(1)));
async function reloadData() {
  const [providers, agents, workspace,fileKnowledge,governance] = await Promise.all([api('providers'), api('agents'), api('workspace'),api('file-knowledge/status'),api('governance-config')]);
  state = { providers, agents, workspace,fileKnowledge,governance };
  if (!agentDraft) {
    const selected = agents.find(a => a.id === 'counselor') || agents[0];
    if (!selected) throw new Error('找不到辅导员智能体，请重启工作台后重试。');
    agentDraft = { ...defaults, ...clone(selected) };
    agentBaseline = JSON.stringify(agentDraft);
    applyWorkspaceProfile(workspace.settings);
  }
  if (!flowId || !workspace.workflows.some(w => w.id === flowId)) flowId = workspace.workflows[0]?.id;
}
function render() {
  loadSequence++;
  knowledgeView?.dispose();
  knowledgeView=undefined;
  app.replaceChildren();
  if (!agentDraft) return;
  ({ chat:renderChat, studio: renderStudio, workflows: renderWorkflows, team: renderTeam, knowledge: renderKnowledge, activity: renderActivity, models: renderModels, docs: renderDocs })[view]();
}

function chatShortcut(icon,label,action,style='') {
  const control = button('',action,'subtle chat-tool ' + style);
  control.setAttribute('aria-label',label);
  control.dataset.tooltip = label;
  control.append(appIcon(icon));
  return control;
}

function renderChat() {
  const root = el('section','card chat-frame');
  root.id = 'preview-panel';
  const historyToggle = chatShortcut('records','历史会话',toggleChatHistory,'chat-history-toggle');
  historyToggle.id = 'chat-history-toggle';
  historyToggle.setAttribute('aria-controls','chat-history');
  const search = chatShortcut('search','搜索',openChatSearch);
  search.id = 'chat-search-toggle';
  search.setAttribute('aria-haspopup','dialog');
  const shortcuts = add(el('div','chat-shortcuts'),historyToggle,search);
  shortcuts.id = 'chat-shortcuts';
  shortcuts.setAttribute('role','group');
  shortcuts.setAttribute('aria-label','会话操作');
  const tools = el('div','chat-toolbar-actions');
  tools.id = 'chat-toolbar-actions';
  const toolbar = add(el('div','chat-toolbar'),shortcuts,tools);

  const panel = el('aside','chat-history');
  panel.id = 'chat-history';
  panel.setAttribute('aria-labelledby',historyToggle.id);
  const historyStatus = el('p','chat-history-status');
  historyStatus.id = 'chat-history-status';
  historyStatus.setAttribute('role','status');
  const historyList = el('div','chat-history-list');
  historyList.id = 'chat-history-list';
  historyList.addEventListener('scroll',closeHistoryMenu);
  panel.append(historyStatus,historyList);
  const backdrop = el('div','chat-history-backdrop');
  backdrop.id = 'chat-history-backdrop';
  backdrop.setAttribute('aria-hidden','true');
  backdrop.addEventListener('click',toggleChatHistory);

  const conversation = el('div','chat-conversation');
  conversation.id = 'chat-conversation';
  root.append(toolbar,panel,backdrop,conversation);
  app.append(root);
  renderPreview();
  resizeChatViewport();
  requestAnimationFrame(() => root.classList.add('history-ready'));
}

function resizeChatViewport() {
  const root = $('preview-panel');
  if (!root) return;
  const viewport = window.visualViewport;
  if (narrowChat.matches && viewport?.scale === 1) {
    root.style.setProperty('--chat-viewport-height',viewport.height + 'px');
  } else {
    root.style.removeProperty('--chat-viewport-height');
  }
}

window.visualViewport?.addEventListener('resize',resizeChatViewport);

function historyQuery() {
  return new URLSearchParams({
    agentId:agentDraft.id,
    ...Object.fromEntries(Object.entries(profile).map(([key,value]) => [key,value.trim()])),
  });
}

function draftKey() { return JSON.stringify([historyQuery().toString(),sessionId]); }

function saveChatDraft() {
  if (chatDraft) sessionDrafts.set(draftKey(),chatDraft);
  else sessionDrafts.delete(draftKey());
}

function cancelHistorySelection() {
  historySelection?.controller.abort();
  historySelection = undefined;
}

function loadChatHistory(refresh=false) {
  const key = historyQuery().toString();
  if (chatHistory?.key !== key) {
    chatHistory?.controller?.abort();
    chatHistory = {key,items:null,error:''};
  }
  const current = chatHistory;
  if (!refresh && (current.controller || current.items || current.error)) return;
  current.controller?.abort();
  const controller = new AbortController();
  current.controller = controller;
  current.error = '';
  renderChatHistory();
  api('runs?' + key,'GET',undefined,controller.signal).then(items => {
    if (!controller.signal.aborted) current.items = items;
  }).catch(error => {
    if (!controller.signal.aborted) current.error = error.message;
  }).finally(() => {
    if (current.controller !== controller) return;
    current.controller = undefined;
    if (chatHistory === current) renderChatHistory();
  });
}

function openChatSearch() {
  if (running || historySelection || document.querySelector('dialog[open]')) return;
  const popup = el('dialog','chat-search-dialog');
  popup.setAttribute('aria-label','搜索会话');
  const input = el('input','chat-search-input');
  input.type = 'search';
  input.autocomplete = 'off';
  input.enterKeyHint = 'search';
  input.maxLength = 100;
  input.placeholder = '搜索历史内容…';
  input.setAttribute('aria-label','搜索历史内容');
  const close = button('×',() => popup.close(),'subtle chat-search-close');
  close.setAttribute('aria-label','关闭搜索');
  const status = el('p','chat-search-status');
  status.setAttribute('role','status');
  status.hidden = true;
  const results = el('div','chat-search-results');
  results.hidden = true;
  popup.append(add(el('div','chat-search-bar'),appIcon('search'),input,close),status,results);
  $('preview-panel').append(popup);
  let timer;
  let request;
  function cancelSearch() {
    clearTimeout(timer);
    request?.abort();
  }
  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }
  async function search(query) {
    const controller = new AbortController();
    request = controller;
    const params = historyQuery();
    params.set('q',query);
    try {
      const items = await api('runs?' + params,'GET',undefined,controller.signal);
      if (controller.signal.aborted || !popup.open || input.value.trim() !== query) return;
      showStatus(items.length ? '' : '没有找到匹配的会话。');
      for (const item of items) {
        const result = button('',() => {
          popup.close();
          openChatHistory(item.sessionId,item.match);
        },'subtle chat-search-result');
        result.append(el('strong','',item.title),el('span','chat-search-excerpt',item.match.excerpt));
        results.append(result);
      }
      results.hidden = !items.length;
    } catch (error) {
      if (controller.signal.aborted || !popup.open) return;
      showStatus('搜索失败，请重试。');
      results.append(button('重试',() => refreshSearch(),'subtle small'));
      results.hidden = false;
    }
  }
  function refreshSearch() {
    cancelSearch();
    const query = input.value.trim();
    results.replaceChildren();
    results.hidden = true;
    showStatus(query ? '正在搜索…' : '');
    if (query) timer = setTimeout(() => search(query),150);
  }
  input.addEventListener('input',refreshSearch);
  popup.addEventListener('keydown',event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      popup.close();
      return;
    }
    const entries = [...results.querySelectorAll('.chat-search-result')];
    if (!entries.length) return;
    const current = entries.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? current+1 : current < 0 ? entries.length-1 : current-1;
      (entries[next] || input).focus();
    } else if (event.key === 'Enter' && document.activeElement === input) {
      event.preventDefault();
      entries[0].click();
    }
  });
  popup.addEventListener('click',event => {
    if (event.target === popup) popup.close();
  });
  popup.addEventListener('close',() => {cancelSearch(); popup.remove();});
  popup.showModal();
  input.focus();
}

async function openChatHistory(id,match) {
  if (historySelection || (running && id === sessionId)) return;
  const params = historyQuery();
  const history = chatHistory;
  const controller = new AbortController();
  historySelection = {id,controller};
  params.set('sessionId',id);
  history.detailError = '';
  renderChatHistory();
  try {
    const records = await api('runs?' + params,'GET',undefined,controller.signal);
    if (controller.signal.aborted) return;
    historySelection = undefined;
    leaveActiveRun();
    saveChatDraft();
    sessionId = id;
    chatDraft = sessionDrafts.get(draftKey()) || '';
    turns = records.flatMap(run => [
      {role:'user',content:run.question,runId:run.id},
      {role:'assistant',content:run.answer || '本次问答未生成回复。',run},
    ]);
    mobileHistoryOpen = false;
    renderPreview({focusHistory:narrowChat.matches ? 'toggle' : id,focusMessage:match});
  } catch (error) {
    if (controller.signal.aborted) return;
    historySelection = undefined;
    history.detailError = error.message;
    renderChatHistory();
    if (match) toast(error.message,true);
  }
}

function confirmChatDeletion(item) {
  if (running || historySelection) return;
  const {sessionId:id,title} = item;
  const params = historyQuery();
  const key = params.toString();
  params.set('sessionId',id);
  formDialog('删除会话',stack(
    el('p','','「' + title + '」'),
    note('该会话的全部问答记录将被删除，无法撤销。已提交的人工待办可继续在「对话管理」中处理。'),
  ),async () => {
    await api('runs?' + params,'DELETE');
    sessionDrafts.delete(JSON.stringify([key,id]));
    if (historyQuery().toString() === key) {
      if (chatHistory?.key === key) {
        chatHistory.items = chatHistory.items?.filter(entry => entry.sessionId !== id);
        chatHistory.detailError = '';
      }
      if (sessionId === id) {
        sessionId = '';
        turns = [];
        chatDraft = sessionDrafts.get(draftKey()) || '';
        renderPreview();
      }
      loadChatHistory(true);
      requestAnimationFrame(() => {
        const panel = $('chat-history');
        if (!panel || panel.inert) return;
        const control = panel.querySelector('.chat-history-item') || $('chat-history-toggle');
        control.focus({preventScroll:true});
      });
    }
    toast('会话已删除。');
  },'删除会话','danger');
}

function renderChatHistory() {
  const list = $('chat-history-list');
  if (!list || chatHistory?.key !== historyQuery().toString()) return;
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.sessionId : '';
  const status = $('chat-history-status');
  const {items,error,detailError,controller} = chatHistory;
  const selectionMessage = historySelection ? '正在打开会话…' : detailError;
  status.textContent = selectionMessage || (controller && !items ? '正在加载历史会话…' : error ? '历史会话加载失败。' : items?.length === 0 ? '还没有历史会话。' : '');
  status.hidden = !status.textContent;
  const scroll = list.scrollTop;
  list.replaceChildren();
  if (error && !controller) list.append(button('重新加载历史',() => loadChatHistory(true),'subtle small'));
  let previousMonth;
  for (const item of items || []) {
    const date = new Date(item.updatedAt);
    const month = Number.isNaN(date.getTime()) ? '日期未知' : date.getFullYear() + ' 年 ' + (date.getMonth()+1) + ' 月';
    if (month !== previousMonth) {
      list.append(el('h3','chat-history-month',month));
      previousMonth = month;
    }
    const selected = item.sessionId === sessionId;
    const entry = button('',() => openChatHistory(item.sessionId),'chat-history-item' + (selected ? ' is-selected' : ''));
    entry.dataset.sessionId = item.sessionId;
    entry.title = item.title + '\n最近更新 ' + dateText(item.updatedAt);
    entry.setAttribute('aria-disabled',String(Boolean(historySelection) || (running && selected)));
    if (selected) entry.setAttribute('aria-current','true');
    entry.append(el('span','chat-history-title',item.title));
    const more = button('⋯',null,'subtle small chat-history-more');
    more.setAttribute('aria-label','会话选项「' + item.title + '」');
    more.title = '会话选项';
    more.disabled = running || Boolean(historySelection);
    const menu = el('div','chat-history-menu');
    menu.setAttribute('popover','auto');
    menu.setAttribute('role','group');
    menu.setAttribute('aria-label','会话选项');
    more.popoverTargetElement = menu;
    const open = button('打开会话',() => {
      menu.hidePopover();
      openChatHistory(item.sessionId);
    },'subtle chat-history-action');
    open.autofocus = true;
    const remove = button('删除',() => {
      menu.hidePopover();
      confirmChatDeletion(item);
    },'subtle chat-history-action chat-history-delete');
    menu.append(open,remove);
    menu.addEventListener('toggle',() => {
      if (!menu.matches(':popover-open')) return;
      const anchor = more.getBoundingClientRect();
      const {width,height} = menu.getBoundingClientRect();
      const below = anchor.bottom + 4;
      menu.style.left = Math.max(8,Math.min(innerWidth-width-8,anchor.right-width)) + 'px';
      menu.style.top = Math.max(8,below+height+8 > innerHeight ? anchor.top-height-4 : below) + 'px';
    });
    list.append(add(el('div','chat-history-row'),entry,more,menu));
    if (item.sessionId === focusedId) entry.focus({preventScroll:true});
  }
  list.scrollTop = scroll;
}

function closeHistoryMenu() {
  document.querySelector('.chat-history-menu:popover-open')?.hidePopover();
}

window.addEventListener('resize',closeHistoryMenu);

function renderHistoryVisibility() {
  const root = $('preview-panel');
  if (!root) return;
  const panel = $('chat-history');
  const toggle = $('chat-history-toggle');
  const mobile = narrowChat.matches;
  const open = mobile ? mobileHistoryOpen : desktopHistoryOpen;
  const restoreFocus = !open && panel.contains(document.activeElement);
  if (!open) closeHistoryMenu();
  panel.inert = !open;
  $('chat-conversation').inert = mobile && open;
  $('chat-toolbar-actions').inert = mobile && open;
  root.classList.toggle('history-open',open);
  toggle.setAttribute('aria-expanded',String(open));
  if (restoreFocus) toggle.focus({preventScroll:true});
}

function toggleChatHistory() {
  if (narrowChat.matches) mobileHistoryOpen = !mobileHistoryOpen;
  else desktopHistoryOpen = !desktopHistoryOpen;
  renderHistoryVisibility();
}

narrowChat.addEventListener('change',() => {
  mobileHistoryOpen = false;
  resizeChatViewport();
  renderHistoryVisibility();
});

function managementAppSwitch(section){
  const row=el('div','management-app-switch');row.setAttribute('role','group');row.setAttribute('aria-label','管理应用');
  for(const [id,label] of [['student','学生问答智能体'],['governance','知识治理智能体']]){const control=button(label,()=>{managementApplication=id;sessionStorage.setItem('guixiaozhi.management.application',id);render();},'secondary');control.setAttribute('aria-pressed',String(managementApplication===id));row.append(control);}app.append(row);
  if(managementApplication==='governance'){
    renderGovernanceConfig({root:app,config:state.governance,providers:state.providers,el,add,button,stack,grid,field,check,formDialog,heading,note,small,actions,badge,api,task,toast,reload:async()=>{const [governance,providers]=await Promise.all([api('governance-config'),api('providers')]);state.governance=governance;state.providers=providers;},render},section);return true;
  }
  return false;
}
function renderStudio() {
  if(managementAppSwitch('studio'))return;
  const hero = el('section', 'hero');
  hero.append(add(el('div', 'hero-copy'), el('div', 'eyebrow', 'COUNSELOR · CAMPUS INTELLIGENCE'), el('h1', '', '智能辅导员'), el('p', '', '查通知、了解奖助与竞赛、理清办事步骤，我来帮你。')));
  hero.append(add(el('div', 'hero-stat'), el('strong', '', String(state.workspace.knowledge.filter(k => k.enabled).length+(state.fileKnowledge?.publishedDocumentCount||0))), el('span', '', '条已启用资料（文字 / 文件）')));
  const config = card('智能体配置', '保存后用于后续学生问答。', '✦');
  config.classList.add('config-card');
  const form = el('form'); form.id = 'agent-form';
  const status = info(''); status.id = 'save-state';
  const save = button('保存配置', null, '', 'submit'); save.id = 'save';
  const changed = () => { status.textContent = JSON.stringify(agentDraft) === agentBaseline ? '已保存' : '有未保存的修改'; };
  const fields = stack(
    field('智能体名称', agentDraft, 'name', { id: 'agent-name', required: true, maxLength: 40, change: changed }),
    field('简介', agentDraft, 'description', { maxLength: 120, change: changed }),
    grid(field('模型供应商', agentDraft, 'provider', { id: 'agent-provider', options: providerOptions(), change: () => { agentDraft.model = ''; modelField.inputNode.value = ''; changed(); } }),
      field('绑定工作流', agentDraft, 'workflowId', { options: state.workspace.workflows.map(w => [w.id, w.name]), required: true, change: changed })),
  );
  const modelField = field('模型 ID', agentDraft, 'model', { maxLength: 120, placeholder: '留空使用供应商默认模型', help: '豆包可填写方舟 Model ID 或 Endpoint ID；本地演示无需填写。', change: changed });
  fields.append(modelField, field('系统提示词', agentDraft, 'prompt', { id: 'agent-prompt', required: true, rows: 5, maxLength: 8000, change: changed }), field('开场白', agentDraft, 'greeting', { rows: 2, maxLength: 300, change: changed }));
  form.append(add(el('div', 'card-body'), fields));
  const params = stack(grid(
    field('回答随机性 · Temperature', agentDraft, 'temperature', { type: 'number', min: 0, max: 2, step: .1, help: '越低越稳定；不同模型支持范围可能不同。', change: changed }),
    field('最大输出长度 · Tokens', agentDraft, 'maxTokens', { type: 'number', min: 128, max: 8192, step: 128, change: changed }),
  ), grid(field('历史轮数', agentDraft, 'historyTurns', { type: 'number', min: 0, max: 10, step: 1, help: '同一会话保留的最近问答轮数。', change: changed }), field('候选检索范围 · Top K', agentDraft, 'topK', { type: 'number', min: 1, max: 10, step: 1, help: '影响候选数量，最终来源按相关性自动筛选并合并。', change: changed })), field('检索阈值', agentDraft, 'threshold', { type: 'number', min: 0, max: 1, step: .01, help: '关键词匹配阈值，越高要求越严格；不是置信度概率。', change: changed }));
  params.append(field('题外话处理', agentDraft, 'offTopicMode', {
    options: [['brief', '开放问答（推荐）'], ['guide', '简短引导回校园事务'], ['disabled', '仅回答知识库问题']],
    help: '开放问答可以解释通用知识和提供学习建议；校内规定仍核对适用资料。联网搜索在工作空间设置中开启。',
    change: changed,
  }));
  form.append(details('模型与检索参数', params));
  form.append(add(el('div', 'card-footer'), actions(save, status)));
  changed();
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (agentSaving) return;
    task(save, async () => {
      agentSaving = true;
      for (const control of form.elements) control.disabled = true;
      status.textContent = '正在保存…';
      try {
        const result = await api('agents/' + agentDraft.id, 'PUT', agentDraft);
        Object.assign(agentDraft, defaults, result); agentBaseline = JSON.stringify(agentDraft);
        state.agents = state.agents.map(a => a.id === result.id ? result : a);
        changed(); toast('辅导员配置已保存。'); renderPreview();
      } finally {
        agentSaving = false;
        const activeForm = $('agent-form');
        if (activeForm) for (const control of activeForm.elements) control.disabled = false;
        if (activeForm === form) changed();
        else if (view === 'studio') render();
      }
    });
  });
  if (agentSaving) {
    for (const control of form.elements) control.disabled = true;
    status.textContent = '正在保存…';
  }
  config.append(form);
  const settings = button('工作空间设置', editSettings, 'subtle');
  config.append(add(el('div', 'card-footer'), info(scopeText(state.workspace.settings)), settings));
  const prefixValue={studentQuestionPrefix:state.workspace.settings.studentQuestionPrefix||''};
  let prefixBaseline=prefixValue.studentQuestionPrefix;
  const prefixCard=card('学生提问前置提示词','在检索和回答前提供隐含的校园背景。','✦');
  prefixCard.classList.add('student-question-card');
  const prefixForm=el('form');
  const prefixStatus=info('已保存');
  const prefixSave=button('保存前置提示词',null,'','submit');
  const prefixChanged=()=>{prefixStatus.textContent=prefixValue.studentQuestionPrefix===prefixBaseline?'已保存':'有未保存的修改';};
  const prefixField=field('前置提示词',prefixValue,'studentQuestionPrefix',{
    rows:12,maxLength:3000,change:prefixChanged,
    help:'只用于内部理解、知识检索和回答判断；学生看到的提问保持原样。新增优先检索事项可写“涉及体检、课程安排等校内事务”。清空后不再添加这段上下文。',
  });
  prefixForm.append(add(el('div','card-body'),stack(
    note('填写默认学生背景和需优先检索的校内事项；学生明确说明其他学校时，以本轮表述为准。'),
    prefixField,
    small('如需更换默认学校，请在工作空间设置中修改学校。')
  )),add(el('div','card-footer'),actions(prefixSave,prefixStatus)));
  prefixForm.addEventListener('submit',event=>{
    event.preventDefault();
    void task(prefixSave,async()=>{
      prefixStatus.textContent='正在保存…';
      try{
        const settings=await api('settings','PUT',{...state.workspace.settings,studentQuestionPrefix:prefixValue.studentQuestionPrefix});
        state.workspace.settings=settings;
        prefixBaseline=settings.studentQuestionPrefix;
        prefixChanged();
        toast('学生提问前置提示词已保存。');
      }catch(reason){prefixStatus.textContent='保存失败';throw reason;}
    });
  });
  prefixCard.append(prefixForm);
  app.append(add(el('div','actions page-heading-actions studio-refresh'),refreshButton()),hero,
    add(el('div','configuration-layout'),config,prefixCard));
}
function editSettings() {
  const value = clone(state.workspace.settings);
  value.webSearchEnabled=Boolean(value.webSearchEnabled);
  const defaultEducation = field('默认培养层次',value,'educationLevel',{options:[['','未选择'],...Object.entries(educationLabels)],help:'学生首次访问时使用，可在问答页自行切换。'});
  formDialog('工作空间设置', stack(scopeFields(value), defaultEducation, check('允许联网搜索公开资料',value,'webSearchEnabled'),small('复用已保存的 DeepSeek 密钥；按需搜索并附来源。搜索会产生少量接口费用；不将学生范围、档案或知识库正文作为搜索词发送。'), grid(field('专业学生总数', value, 'cohortSize', { type: 'number', min: 1, max: 100000, required: true, help: '用于计算提问覆盖率，默认可填写 60。' }), field('人工联系信息', value, 'humanContact', { maxLength: 500, placeholder: '待提供：办公地点、联系方式或值班安排' })), field('无资料时的回答', value, 'fallbackMessage', { rows: 3, maxLength: 1000, help: '资料不足时使用；请避免填入未核实的电话或流程。' })), async () => {
    const previous = state.workspace.settings;
    state.workspace.settings = await api('settings', 'PUT', value);
    const defaultsChanged = ['school','college','major','grade','scopeMode','educationLevel'].some(key =>
      (previous[key] || '') !== (state.workspace.settings[key] || ''));
    if (defaultsChanged) {
      if (!sessionId && !running) applyWorkspaceProfile(state.workspace.settings);
      else profileSettingsPending = true;
    }
    toast(profileSettingsPending ? '设置已保存。新建会话后使用新的默认范围。' : '工作空间设置已保存。'); render();
  });
}
function scopeFields(value) {
  value.scopeMode ||= '';
  const college = field('学院 / 学部', value, 'college', { maxLength:100, placeholder:'例如：人工智能教育学部' });
  const major = field('专业', value, 'major', { maxLength:100 });
  function syncFields() {
    const schoolOnly = value.scopeMode === 'school';
    if (schoolOnly) {
      value.college = college.inputNode.value = '';
      value.major = major.inputNode.value = '';
    }
    college.inputNode.required = value.scopeMode === 'college';
    college.inputNode.disabled = major.inputNode.disabled = schoolOnly;
    college.hidden = major.hidden = schoolOnly;
  }
  const mode = field('咨询范围', value, 'scopeMode', {options:Object.entries(scopeModes), change:syncFields});
  syncFields();
  return grid(mode, field('学校', value, 'school', { maxLength:100, placeholder:'例如：华中师范大学' }), college, major,
    field('年级', value, 'grade', { maxLength:50, placeholder:'例如：2026 级' }));
}
function availableQuestionScopes(){
  const records=[...state.workspace.knowledge.filter(d=>d.enabled),...(state.fileKnowledge?.publishedScopes||[])];
  const date=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const active=records.filter(d=>(!d.validFrom||d.validFrom<=date)&&(!d.validTo||d.validTo>=date));
  const keys=['school','college','major','grade'];
  const options = new Map();
  for (const item of active) {
    const scope = Object.fromEntries(keys.map(key => [key,item[key] || '']));
    if (!keys.some(key => scope[key])) continue;
    scope.scopeMode = scope.major ? '' : scope.college ? 'college' : 'school';
    if (!matchesKnowledgeScope(item, {...profile,...scope})) continue;
    options.set(JSON.stringify(scope),scope);
    if (options.size === 5) break;
  }
  return [...options.values()];
}
function chooseQuestionScope(scope){
  if(running)return;
  changeChatScope(scope);
  renderPreview();toast('已选择资料适用范围并开启新会话，请重新提问。');
}
function changeChatScope(scope) {
  cancelHistorySelection();
  leaveActiveRun();
  saveChatDraft();
  Object.assign(profile,scope);
  turns = [];
  sessionId = '';
  chatDraft = sessionDrafts.get(draftKey()) || '';
  profileSettingsPending = false;
}
function editQuestionScope(){
  if(running)return;
  const draft=clone(profile);
  const options=actions(...availableQuestionScopes().map(scope=>button('使用“'+scopeText(scope)+'”范围',()=>{dialog.close();chooseQuestionScope(scope);},'secondary small')));
  formDialog('设置咨询范围',stack(note('选择“仅校级”可查看学校统一规定。选择“本学部＋校级”可同时查看所填学部的实施细则。'),options,scopeFields(draft),field('匿名学生标识',draft,'studentId',{maxLength:80,placeholder:'选填，无需填写真实姓名'}),small('更改范围会开启新会话。切回原咨询范围和学生标识即可继续原会话。')),async()=>{
    for (const key of Object.keys(draft)) draft[key] = draft[key].trim();
    if(JSON.stringify(draft)!==JSON.stringify(profile)){changeChatScope(draft);renderPreview();}
  },'应用范围');
}
function startNewChat() {
  leaveActiveRun();
  cancelHistorySelection();
  mobileHistoryOpen = false;
  if (sessionId) saveChatDraft();
  turns = [];
  sessionId = '';
  chatDraft = '';
  if (profileSettingsPending) {
    applyWorkspaceProfile(state.workspace.settings);
    profileSettingsPending = false;
  }
  saveChatDraft();
  renderPreview({focusInput:true});
}

function leaveActiveRun() {
  runController?.abort();
  runController = undefined;
  running = false;
}

function chatMessage(turn, agentName) {
  const item = el('article','message ' + turn.role + (turn.pending ? ' pending' : ''));
  if (turn.runId || turn.run?.id) {
    item.dataset.runId = turn.runId || turn.run.id;
    item.dataset.messageRole = turn.role;
  }
  item.append(el('span','message-label',turn.role === 'user' ? '我' : agentName));
  if (turn.pending) {
    if (turn.content) {
      item.append(renderAnswer(turn.content,'message-text chat-streaming'));
      return item;
    }
    const indicator = add(el('span','chat-pending-dots'),el('i'),el('i'),el('i'));
    indicator.setAttribute('aria-hidden','true');
    const status = add(el('div','message-text chat-pending-status'),indicator,el('span','','正在思考'));
    status.setAttribute('role','status');
    item.append(status);
    return item;
  }
  const display = turn.run && studentReplyPresentation(turn.run);
  const body = display ? (display.body || '本次问答未生成回复。') : turn.content;
  const messageBody = turn.role === 'assistant' ? renderAnswer(body,'message-text',turn.run?.sources || []) : el('div','message-text',body);
  item.append(messageBody);
  if (turn.notice) item.append(small(turn.notice));
  if (!turn.run) return item;
  const run = turn.run;
  const sources = run.sources || [];
  const meta = actions(
    display.statusLabel && badge(display.statusLabel,'neutral'),
    run.route === 'web' && badge('已联网 · ' + sources.length + ' 条来源'),
    run.webSearch?.status === 'error' && badge('联网暂不可用','warn'),
    run.webSearch?.status === 'empty' && badge('联网未找到匹配来源','neutral'),
    display.showScopeAction && button('补充咨询范围',editQuestionScope,'subtle small'),
    run.needsHuman && badge('待人工跟进','warn'),
  );
  let copyTimer;
  const copy = button('',() => task(copy,async () => {
    if (!navigator.clipboard) throw new Error('当前浏览器无法访问剪贴板。');
    await navigator.clipboard.writeText(body);
    copy.replaceChildren(appIcon('check'));
    copy.classList.add('is-copied');
    copy.setAttribute('aria-label','已复制回答');
    copy.title = '已复制回答';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copy.replaceChildren(appIcon('copy'));
      copy.classList.remove('is-copied');
      copy.setAttribute('aria-label','复制回答');
      copy.title = '复制回答';
    },1600);
    toast('已复制回答。');
  }),'subtle small chat-copy');
  copy.append(appIcon('copy'));
  copy.setAttribute('aria-label','复制回答');
  copy.title = '复制回答';
  meta.prepend(copy);
  const ratings = [['helpful','有帮助'],['unhelpful','需改进']].map(([rating,label]) => {
    const control = button(label,() => task(control,async () => {
      const result = await api('runs/' + run.id + '/feedback','PUT',{rating});
      run.feedback = result.feedback;
      updateRatings();
      toast('反馈已记录。');
    }),'subtle small');
    return {control,rating};
  });
  function updateRatings() {
    for (const {control,rating} of ratings) control.setAttribute('aria-pressed',String(run.feedback === rating));
  }
  updateRatings();
  meta.append(...ratings.map(({control}) => control));
  item.append(meta);
  // The answer footer already contains every cited source once. Keep the
  // existing expandable panel only for retrieved-but-not-cited material.
  if (sources.length && !messageBody.querySelector('.answer-citation-footer')) {
    const groups=groupSources(sources,turn.content);
    const referenced=groups.filter(group=>group.referenced);
    const visible=referenced.length?referenced:groups;
    item.append(details((referenced.length?'本次引用 · ':'相关资料 · ')+visible.length+' 个来源',sourcesView(run),'chat-sources'));
  }
  return item;
}

function renderPreview({focusInput=false,focusHistory='',preserveScroll=false,focusMessage}={}) {
  const conversation = $('chat-conversation');
  if (!conversation) return;
  const oldArea = $('chat-area');
  const scroll = oldArea?.scrollTop || 0;
  const nearEnd = !oldArea || oldArea.scrollHeight - oldArea.clientHeight - scroll < 48;
  const previousInput = $('chat-input');
  const hadComposerFocus = Boolean(previousInput && previousInput === document.activeElement);
  const selection = hadComposerFocus ? [previousInput.selectionStart,previousInput.selectionEnd] : [];
  const historyToggle = $('chat-history-toggle');
  const historyList = $('chat-history-list');
  const empty = !turns.length;
  const wasEmpty = conversation.classList.contains('is-empty');
  const previousComposer = $('chat-form');
  const previousTop = previousComposer?.getBoundingClientRect().top;
  const previousMove = previousComposer?.getAnimations().find(animation => animation.id === 'chat-composer-move');
  const clear = chatShortcut('plus','新会话',startNewChat,'chat-new-tool');
  const shortcuts = $('chat-shortcuts');
  shortcuts.querySelector('.chat-new-tool')?.remove();
  shortcuts.append(clear);
  $('chat-search-toggle').disabled = running;
  const education = el('select','chat-education');
  education.setAttribute('aria-label','培养层次');
  education.title = '培养层次';
  education.add(new Option('选择培养层次',''));
  for (const [id,label] of Object.entries(educationLabels)) education.add(new Option(label,id));
  education.value = profile.educationLevel;
  education.disabled = running;
  education.addEventListener('change',() => {
    if (education.value === profile.educationLevel) return;
    try { localStorage.setItem(educationPreference,education.value); } catch {}
    changeChatScope({educationLevel:education.value});
    renderPreview();
    $('chat-toolbar-actions').querySelector('.chat-education').focus();
  });
  const range = scopeText(profile, false);
  const scope = button(range,editQuestionScope,'subtle chat-scope');
  scope.disabled = running;
  scope.replaceChildren(el('span','chat-scope-text',range),el('span','menu-chevron','⌄'));
  scope.setAttribute('aria-label','修改咨询范围，当前为 ' + range);
  scope.title = range;
  const web = Boolean(state.workspace.settings.webSearchEnabled);
  const network = el('span','chat-network' + (web ? ' is-online' : ''),web ? '联网已开启' : '联网已关闭');
  $('chat-toolbar-actions').replaceChildren(education,scope,network);

  const saved = state.agents.find(agent => agent.id === agentDraft.id) || agentDraft;
  const area = el('div','chat-area'); area.id = 'chat-area'; area.tabIndex = 0;
  area.setAttribute('role','region'); area.setAttribute('aria-label','对话消息');
  const content = el('div','chat-scroll-content');
  if (profileSettingsPending) content.append(note('咨询范围有更新，新建会话后应用。','warn'));
  const missingProviders = missingWorkflowProviders(saved);
  if (missingProviders.length) {
    content.append(add(el('div','connection-notice'),
      note(missingProviders.map(item => item.name).join('、') + ' 尚未配置 API Key。','warn'),
      button('去模型接入',() => {location.hash = 'models';},'secondary small')));
  }
  let suggestions;
  if (!empty) {
    const messages = add(el('div','messages'),...turns.map(turn => chatMessage(turn,saved.name)));
    content.append(messages);
  } else {
    const workflow = state.workspace.workflows.find(item => item.id === saved.workflowId);
    const materials = workflow?.nodes.some(node => node.type === 'retrieve')
      ? eligibleHomeMaterials(state.workspace.knowledge, state.fileKnowledge, profile, state.workspace.settings.school)
      : [];
    for (const question of homeQuestionLabels(materials)) {
      suggestions ??= el('div','chat-examples');
      suggestions.append(button(question,() => {
        const input = $('chat-input');
        input.value = question;
        input.dispatchEvent(new Event('input'));
        input.focus();
      },'secondary chat-example'));
    }
    content.append(add(el('div','welcome'),el('h1','','今天想问些什么？')));
  }
  area.append(content);
  const composer = el('form', 'composer'); composer.id = 'chat-form';
  const input = el('textarea'); input.id = 'chat-input'; input.rows = 2; input.maxLength = 6000; input.required = true; input.placeholder = '问问校园事务、学术概念或学习建议…'; input.setAttribute('aria-label', '对话消息');
  const send = button('',running ? () => runController?.abort() : null,'chat-send',running ? 'button' : 'submit');
  send.append(appIcon(running ? 'stop' : 'send'));
  send.title = running ? '停止生成' : '发送问题';
  send.setAttribute('aria-label',send.title);
  const updateComposer = () => {
    chatDraft = input.value;
    send.disabled = !running && !chatDraft.trim();
  };
  input.value = chatDraft;
  input.addEventListener('input',updateComposer);
  updateComposer();
  composer.append(input, send);
  const composeWrap = add(el('div', 'composer-wrap'), composer, el('p', 'composer-note', '问题与相关资料会发送给回答模型；联网时会发送公开搜索词。'));
  conversation.classList.toggle('is-empty',empty);
  if (empty) conversation.replaceChildren(add(el('div','chat-starter'),area,composeWrap,suggestions));
  else conversation.replaceChildren(area,composeWrap);
  if (previousTop !== undefined && (wasEmpty !== empty || previousMove) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const distance = previousTop - composer.getBoundingClientRect().top;
    const duration = previousMove ? Math.max(0,220-previousMove.currentTime) : 220;
    if (Math.abs(distance) > 12 && duration) {
      const motion = composer.animate([
        {transform:'translateY(' + distance + 'px)'},{transform:'translateY(0)'},
      ],{duration,easing:'cubic-bezier(.22,.8,.3,1)'});
      motion.id = 'chat-composer-move';
    }
  }
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!running) composer.requestSubmit(); } });
  composer.addEventListener('submit', event => { event.preventDefault(); if (input.value.trim()) runQuestion(input.value.trim()); });
  renderHistoryVisibility();
  loadChatHistory();
  renderChatHistory();
  area.scrollTop = preserveScroll && !nearEnd ? scroll : area.scrollHeight;
  const hit = focusMessage && area.querySelector('[data-run-id="' + CSS.escape(focusMessage.runId) + '"][data-message-role="' + CSS.escape(focusMessage.role) + '"]');
  if (hit) {
    hit.classList.add('chat-search-hit');
    hit.tabIndex = -1;
    hit.focus({preventScroll:true});
    hit.scrollIntoView({block:'center'});
    setTimeout(() => hit.classList.remove('chat-search-hit'),2200);
  } else if (focusHistory === 'toggle') historyToggle.focus();
  else if (focusHistory) historyList.querySelector('[data-session-id="' + CSS.escape(focusHistory) + '"]')?.focus();
  else if (focusInput || hadComposerFocus) {
    input.focus({preventScroll:true});
    if (preserveScroll && selection.length) input.setSelectionRange(...selection);
  }
}

document.addEventListener('keydown',event => {
  if (event.key === 'Escape' && view === 'chat' && narrowChat.matches && mobileHistoryOpen && !document.querySelector('dialog[open], .chat-history-menu:popover-open')) {
    event.preventDefault();
    toggleChatHistory();
  }
});
function traceView(trace) {
  const list = el('div', 'trace');
  if (!trace.length) return small('暂无运行轨迹。');
  trace.forEach((step, index) => {
    const line = el('div', 'trace-row');
    const detail=typeof step.detail==='object'?JSON.stringify(step.detail):step.detail||'';
    line.append(el('span', 'trace-step', String(index + 1)), add(el('div'), el('strong', '', step.label || nodeNames[step.type]),['agent','parallel'].includes(step.type)&&step.status==='completed'?renderAnswer(detail,'trace-answer'):el('small','',detail)), badge(({ completed: '完成', skipped: '跳过', error: '失败' })[step.status] || step.status, step.status === 'error' ? 'error' : 'neutral'));
    list.append(line);
  });
  return list;
}
function sourcesView(run) {
  const sources = run.sources || [], route = run.route, answer = run.answer || '';
  const list = el('div');
  if (!sources.length && route === 'clarify') {
    return add(list,small(studentReplyPresentation(run).showScopeAction
      ? '请先核对咨询范围，以便查找适用资料。'
      : '等待进一步说明咨询事项，本轮尚未引用资料。'));
  }
  if (route === 'general') return add(list, small('本轮为通用交流，未引用校内知识。'));
  if (!sources.length) return add(list, small('这次还没有可引用的资料，你可以补充具体事项、通知名称或年份。'));
  const groups=groupSources(sources,answer);
  const referenced=groups.filter(group=>group.referenced);
  for (const group of referenced.length?referenced:groups) {
    const matched=group.referenced?group.referencedSources:group.sources;
    const pages=[...new Set(matched.flatMap(source=>source.pages || (source.page?[source.page]:[])))].sort((a,b)=>a-b);
    const excerpts=[...new Set(matched.flatMap(source=>{const parts=source.sourceType==='webpage'&&source.contextPassages?.length?source.contextPassages:source.passages;return parts?.length?parts.map(part=>(part.page?'【原文第 '+part.page+' 页】\n\n':'')+formatEvidenceExcerpt(part.excerpt,source,part)):[formatEvidenceExcerpt(source.excerpt||source.summary||'',source)];}).filter(Boolean))];
    const box=add(el('div','source-card'),el('strong','',group.title),
      badge(group.kind==='file'?'文件资料':group.kind==='web'?'网页来源':'文字资料','neutral'),
      pages.length&&small('原文件第 '+pages.join('、')+' 页'),
      matched.some(source=>source.historical)&&badge('历史资料 · 已失效','warn'));
    const controls=actions();
    if(group.sourceUrl)controls.append(link('打开原文 ↗',group.sourceUrl));
    if(group.downloadUrl)controls.append(link('下载文件',group.downloadUrl));
    if(controls.childNodes.length)box.append(controls);
    if(excerpts.length)box.append(details(matched.some(source=>source.contextComplete)?'查看原文上下文':'查看对应原文片段',renderAnswer(excerpts.join('\n\n'))));
    list.append(box);
  }
  return list;
}
async function runQuestion(question) {
  if (running) return;
  const saved=state.agents.find(item=>item.id===agentDraft.id)||agentDraft;
  if (!saved.workflowId) { toast('请先在工作台绑定并保存一个工作流。', true); return; }
  chatDraft='';
  saveChatDraft();
  cancelHistorySelection();
  const controller = new AbortController();
  runController = controller;
  running = true;
  const identity = { ...profile };
  turns.push({ role: 'user', content: question });
  const pending = {role:'assistant', content:'', pending:true};
  turns.push(pending);
  renderPreview();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const reveal = createAnswerReveal(text => {
    if (runController !== controller) return;
    pending.content = text;
    const area = $('chat-area');
    const body = area?.querySelector('.message.pending .message-text');
    if (!body) return;
    const follow = area.scrollHeight - area.clientHeight - area.scrollTop < 48;
    body.replaceWith(renderAnswer(text,'message-text chat-streaming'));
    if (follow) area.scrollTop = area.scrollHeight;
  }, () => reducedMotion.matches || document.hidden);
  controller.signal.addEventListener('abort', reveal.dispose, {once:true});
  try {
    const response = await fetch('/api/run', {
      method:'POST',
      headers:{'Content-Type':'application/json', Accept:'application/x-ndjson'},
      body:JSON.stringify({agentId:saved.id, workflowId:saved.workflowId, question, sessionId, profile:identity}),
      signal:controller.signal,
    });
    const result = await readChatRun(response, reveal.append);
    if (runController !== controller) return;
    sessionId = result.sessionId;
    await reveal.finish(studentReplyPresentation(result).body);
    controller.signal.throwIfAborted();
    Object.assign(pending, {content:result.answer, pending:false, run:result});
  } catch (error) {
    pending.pending = false;
    const notice = controller.signal.aborted ? '已停止本次问答。' : '本次运行未完成：' + error.message;
    if (pending.content) pending.notice = notice;
    else pending.content = notice;
  } finally {
    controller.signal.removeEventListener('abort', reveal.dispose);
    reveal.dispose();
    if (controller === runController) {
      running = false;
      runController = undefined;
      renderPreview({preserveScroll:true});
      loadChatHistory(true);
    }
  }
}

function flowDraft() {
  if (!flowId) return null;
  if (!flowDrafts.has(flowId)) {
    const record = state.workspace.workflows.find(w => w.id === flowId);
    if (record) flowDrafts.set(flowId, clone(record));
  }
  return flowDrafts.get(flowId);
}
function renderWorkflows() {
  if(managementAppSwitch('workflows'))return;
  app.append(heading('工作流', '把检索、判断与协作智能体连成一条可重复执行的流程。', button('＋ 新建工作流', newWorkflow, '')));
  if (!state.workspace.workflows.length) { app.append(empty('还没有工作流', '创建一条流程，再回到工作台将它绑定到辅导员智能体。', button('新建工作流', newWorkflow, ''))); return; }
  const list = el('aside', 'card list-panel');
  for (const flow of state.workspace.workflows) {
    const select = el('button', 'list-item' + (flow.id === flowId ? ' active' : ''));
    select.type = 'button'; select.append(el('strong', '', flow.name), el('span', '', flow.nodes.length + ' 个节点' + (agentDraft.workflowId === flow.id ? ' · 当前绑定' : '')));
    select.addEventListener('click', () => { flowId = flow.id; nodeId = null; render(); }); list.append(select);
  }
  const draft = flowDraft();
  const content = el('section', 'card');
  const save = button('保存工作流', () => task(save, async () => {
    const record = await api('workflows/' + draft.id, 'PUT', draft);
    state.workspace.workflows = state.workspace.workflows.map(w => w.id === record.id ? record : w);
    flowDrafts.set(record.id, clone(record)); toast('工作流已保存，下次问答使用新流程。'); render();
  }), '');
  const remove = button('删除', () => task(remove, async () => {
    if (!confirm('删除工作流「' + draft.name + '」？正在使用的工作流需要先解除绑定。')) return;
    await api('workflows/' + draft.id, 'DELETE');
    flowDrafts.delete(draft.id); state.workspace.workflows = state.workspace.workflows.filter(w => w.id !== draft.id); flowId = state.workspace.workflows[0]?.id; render(); toast('工作流已删除。');
  }), 'subtle');
  content.append(add(el('div', 'card-head'), add(el('div'), el('h2', '', '流程编排'), el('p', '', '节点自上而下运行，修改后点击保存。')), actions(remove, save)));
  const body = el('div', 'card-body');
  body.append(grid(field('工作流名称', draft, 'name', { required: true, maxLength: 80 }), field('描述', draft, 'description', { maxLength: 300 })));
  const canvas = el('div', 'canvas');
  draft.nodes.forEach((node, index) => {
    if (index) canvas.append(el('div', 'flow-arrow', '↓'));
    const row = el('div', 'flow-node' + (nodeId === node.id ? ' selected' : ''));
    const main = el('button', 'node-main'); main.type = 'button';
    main.append(el('strong', '', node.label), el('small', '', nodeNames[node.type] + (node.type === 'parallel' ? ' · ' + (node.agentIds?.length || 0) + ' 位协作者' : '')));
    main.addEventListener('click', () => { nodeId = node.id; render(); });
    const up = button('↑', () => { [draft.nodes[index - 1], draft.nodes[index]] = [draft.nodes[index], draft.nodes[index - 1]]; render(); }, 'subtle small');
    const down = button('↓', () => { [draft.nodes[index], draft.nodes[index + 1]] = [draft.nodes[index + 1], draft.nodes[index]]; render(); }, 'subtle small');
    up.setAttribute('aria-label', '上移 ' + node.label); down.setAttribute('aria-label', '下移 ' + node.label);
    up.disabled = index <= 1 || ['start', 'end'].includes(node.type);
    down.disabled = index >= draft.nodes.length - 2 || ['start', 'end'].includes(node.type);
    row.append(el('div', 'node-icon ' + node.type, nodeIcons[node.type]), main, actions(up, down)); canvas.append(row);
  });
  body.append(canvas);
  const addState = { type: 'retrieve' };
  const addField = field('新节点类型', addState, 'type', { options: Object.entries(nodeNames).filter(([key]) => !['start', 'end'].includes(key)) });
  body.append(add(el('div', 'row'), add(el('div', 'row-grow'), addField), button('＋ 添加节点', () => {
    const node = { id: 'node-' + crypto.randomUUID().slice(0, 8), type: addState.type, label: nodeNames[addState.type] };
    if (node.type === 'agent') node.agentId = state.workspace.specialists.find(s => s.enabled)?.id || '';
    if (node.type === 'parallel') node.agentIds = state.workspace.specialists.filter(s => s.enabled).slice(0, 2).map(s => s.id);
    if (node.type === 'condition') Object.assign(node, { keywords: '', action: 'handoff' });
    draft.nodes.splice(Math.max(1, draft.nodes.length - 1), 0, node); nodeId = node.id; render();
  })));
  const node = draft.nodes.find(n => n.id === nodeId);
  if (node) body.append(nodeProperties(node, draft));
  body.append(add(el('div', 'spaced'), note('当前支持顺序编排、条件命中动作和节点内并行协作。最终回答会综合已执行节点的结果；条件转人工会生成本机待办。')));
  content.append(body);
  app.append(add(el('div', 'workflow-layout'), list, content));
}
function nodeProperties(node, draft) {
  const pane = el('div', 'node-properties spaced');
  pane.append(el('h3', '', '节点属性 · ' + nodeNames[node.type]));
  const fields = stack(field('节点名称', node, 'label', { required: true, maxLength: 80 }));
  if (node.type === 'agent') fields.append(field('执行智能体', node, 'agentId', { required: true, options: [['', '请选择协作智能体'], ...specialistOptions()] }));
  if (node.type === 'parallel') {
    fields.append(small('勾选本节点要并行调用的协作者：'));
    const checks = el('div', 'check-list');
    for (const specialist of state.workspace.specialists) {
      const wrapper = el('label', 'check-row'); const input = el('input'); input.type = 'checkbox'; input.checked = node.agentIds?.includes(specialist.id);
      input.addEventListener('change', () => { node.agentIds ||= []; node.agentIds = input.checked ? [...new Set([...node.agentIds, specialist.id])] : node.agentIds.filter(id => id !== specialist.id); });
      wrapper.append(input, document.createTextNode(specialist.name + (!specialist.enabled ? '（已停用）' : ''))); checks.append(wrapper);
    }
    fields.append(checks);
  }
  if (node.type === 'condition') {
    fields.append(field('触发关键词', node, 'keywords', { required: true, maxLength: 500, placeholder: '例如：找老师,人工,无法办理', help: '用中文或英文逗号分隔；问题命中任意关键词即执行动作。' }));
    fields.append(field('命中后动作', node, 'action', { options: [['handoff', '转人工并结束自动问答'], ['agent', '执行指定协作智能体']], change: () => render() }));
    if (node.action === 'agent') fields.append(field('协作智能体', node, 'agentId', { required: true, options: [['', '请选择协作智能体'], ...specialistOptions()] }));
  }
  if (node.type === 'retrieve') fields.append(note('按提问身份检索已发布资料，按相关性选择并合并来源。过期资料会加粗提醒，仅供参考。'));
  if (node.type === 'start') fields.append(note('读取本次问题、会话历史和提问身份。开始节点固定在第一位。'));
  if (node.type === 'end') fields.append(note('汇总结果，输出回答、引用来源和运行轨迹。结束节点固定在最后一位。'));
  pane.append(fields);
  if (!['start', 'end'].includes(node.type)) pane.append(add(el('div', 'dialog-actions'), button('删除此节点', () => { draft.nodes = draft.nodes.filter(n => n.id !== node.id); nodeId = null; render(); }, 'danger small')));
  return pane;
}
function newWorkflow() {
  const value = { name: '', description: '', nodes: [{ id: 'start', type: 'start', label: '接收问题' }, { id: 'retrieve', type: 'retrieve', label: '检索校内知识' }, { id: 'end', type: 'end', label: '整理回答' }] };
  formDialog('新建工作流', stack(field('工作流名称', value, 'name', { required: true, maxLength: 80, placeholder: '例如：校内事务答疑' }), field('描述', value, 'description', { maxLength: 300 }), note('创建后会包含开始、知识检索和结束节点。可以继续添加协作智能体与条件判断。')), async () => {
    const record = await api('workflows', 'POST', value); state.workspace.workflows.push(record); flowId = record.id; nodeId = null; render(); toast('工作流已创建。');
  }, '创建工作流');
}
function renderTeam() {
  if(managementAppSwitch('team'))return;
  app.append(heading('协作团队', '为辅导员配置专业分工，在工作流中按顺序或并行调用。', button('＋ 添加协作智能体', () => editSpecialist(), '')));
  app.append(note('协作智能体属于同一个辅导员应用。只有加入工作流的成员才会参与回答；「跟随主智能体」会使用主智能体的模型和生成参数。'));
  const list = el('div', 'grid three spaced');
  for (const specialist of state.workspace.specialists) {
    const card = el('article', 'card specialist-card');
    card.append(add(el('div', 'specialist-header'), el('div', 'panel-icon', '◇'), badge(specialist.enabled ? '已启用' : '已停用', specialist.enabled ? '' : 'neutral')),
      el('h2', '', specialist.name), el('p', '', specialist.description || '尚未填写分工说明。'), small(providerName(specialist.provider) + (specialist.model ? ' · ' + specialist.model : '')));
    const remove = button('删除', () => task(remove, async () => {
      if (!confirm('删除协作智能体「' + specialist.name + '」？请先移除工作流对它的引用。')) return;
      await api('specialists/' + specialist.id, 'DELETE'); state.workspace.specialists = state.workspace.specialists.filter(s => s.id !== specialist.id); render(); toast('协作智能体已删除。');
    }), 'subtle small');
    card.append(actions(button('编辑配置', () => editSpecialist(specialist), 'secondary small'), remove)); list.append(card);
  }
  if (!state.workspace.specialists.length) list.append(empty('还没有协作者', '添加一个成员并明确它的分工，再将它加入工作流。'));
  app.append(list);
}
function editSpecialist(existing) {
  const value = existing ? clone(existing) : { name: '', description: '', prompt: '', provider: 'inherit', model: '', enabled: true };
  const fields = stack(field('智能体名称', value, 'name', { required: true, maxLength: 60 }), field('分工说明', value, 'description', { maxLength: 300 }), grid(field('模型供应商', value, 'provider', { options: providerOptions(true) }), field('模型 ID', value, 'model', { maxLength: 120, placeholder: '留空使用默认模型' })), field('角色提示词', value, 'prompt', { required: true, rows: 6, maxLength: 8000, placeholder: '明确职责、核对方法与输出要求。' }), check('启用此协作智能体', value, 'enabled'));
  formDialog(existing ? '编辑协作智能体' : '添加协作智能体', fields, async () => {
    const record = await api(existing ? 'specialists/' + existing.id : 'specialists', existing ? 'PUT' : 'POST', value);
    if (existing) state.workspace.specialists = state.workspace.specialists.map(s => s.id === record.id ? record : s); else state.workspace.specialists.push(record);
    render(); toast('协作智能体已保存。');
  });
}
function renderKnowledge() {
  knowledgeView=renderKnowledgeManager({
    root:app,api,el,add,button,stack,grid,field,openDialog,dialog,toast,
    knowledgeScopeText,knowledgeValidity,editKnowledge,editFileKnowledgeDocument,viewFileKnowledgeChunks,
    uploadFiles:uploadKnowledgeFiles,importKnowledgeLink,importWebsite:importWebsiteKnowledge,importKnowledge,downloadTemplate,
    onData:data=>{
      knowledgeFolders=data.folders;
      state.workspace.knowledge=data.documents.filter(item=>item.kind==='text');
      state.fileKnowledge=data.connection;
    },
  });
}
function refreshKnowledgeView() {
  if (view==='knowledge'&&knowledgeView) return knowledgeView.reload();
}
function knowledgeFolderField(value) {
  const names=new Map(knowledgeFolders.map(folder=>[folder.id,folder]));
  const path=folder=>{
    const parts=[folder.name];
    let parent=names.get(folder.parentId);
    while(parent){parts.unshift(parent.name);parent=names.get(parent.parentId);}
    return parts.join(' / ');
  };
  return field('文件夹',value,'folderId',{options:[['','未归档'],...knowledgeFolders.map(folder=>[folder.id,path(folder)])]});
}
function importWebsiteKnowledge() {
  openWebsiteImport({api,el,add,button,stack,grid,field,knowledgeScopeFields,blankKnowledge,categoryNames,
    folderField:knowledgeFolderField,validityFields:knowledgeValidityFields,openDialog,dialog,onImported:refreshKnowledgeView});
}
function knowledgeLevel(value){return value.scopeLevel||(value.major?'major':value.college?'college':'school');}
function knowledgeScopeText(value){
  const level = knowledgeLevel(value);
  const organization = level === 'school' ? '全校' : [value.college, value.major].filter(Boolean).join(' / ');
  const audience = (value.educationLevels || []).map(key => educationLabels[key]).filter(Boolean).join('、');
  return [knowledgeLevelNames[level], organization, audience, value.grade].filter(Boolean).join(' · ');
}
function knowledgeScopeFields(value, {requireSelection = false} = {}){
  value.scopeLevel = requireSelection ? '' : knowledgeLevel(value);
  const names=el('div');
  const update=()=>{
    names.replaceChildren();
    if(!value.scopeLevel || value.scopeLevel==='school')return;
    const college=field('学院名称',value,'college',{required:true,maxLength:100,placeholder:'手动填写，如：计算机学院'});
    names.append(value.scopeLevel==='major'?grid(college,field('专业名称',value,'major',{required:true,maxLength:100,placeholder:'手动填写，如：软件工程'})):college);
  };
  const levelOptions = Object.entries(knowledgeLevelNames);
  if (requireSelection) levelOptions.unshift(['','请选择资料适用层级']);
  const level=field('适用层级',value,'scopeLevel',{required:true,options:levelOptions,change:()=>{if(value.scopeLevel==='school')value.college='';if(value.scopeLevel!=='major')value.major='';update();}});
  const audience = el('fieldset','knowledge-audience');
  const choices = el('div','knowledge-audience-options');
  audience.append(el('legend','','适用培养层次（可多选）'),choices,small('留空表示不限定培养层次。'));
  const selected = new Set(value.educationLevels || []);
  for (const [id,label] of Object.entries(educationLabels)) {
    const option = el('label','check-row'), checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.checked = selected.has(id);
    checkbox.addEventListener('change',() => {
      if (checkbox.checked) selected.add(id); else selected.delete(id);
      value.educationLevels = [...selected];
    });
    option.append(checkbox,document.createTextNode(label));
    choices.append(option);
  }
  update();return stack(level,names,audience);
}
function knowledgeValidityFields(value){
  const selection={mode:value.validTo?'date':'permanent'};
  const mode=field('有效期',selection,'mode',{options:[['permanent','长期有效'],['date','指定失效日期']]});
  const until=field('失效日期',value,'validTo',{type:'date'});
  const update=()=>{
    const dated=selection.mode==='date';
    until.hidden=!dated;
    until.inputNode.disabled=!dated;
    until.inputNode.required=dated;
    if(!dated){value.validTo='';until.inputNode.value='';}
  };
  mode.inputNode.addEventListener('change',update);
  update();
  return grid(field('生效日期（选填）',value,'validFrom',{type:'date'}),stack(mode,until));
}
function knowledgeExtraFields(value){
  return details('来源与有效期（选填）',stack(field('来源',value,'source',{maxLength:1000,placeholder:'官网链接、文件编号或发布部门'}),knowledgeValidityFields(value),field('学校',value,'school',{maxLength:100,help:'自动沿用工作台学校，可留空。'}),value.grade&&field('已有年级限制',value,'grade',{maxLength:100})));
}
function updateKnowledgeValidity(node, today) {
  const {validFrom, validTo} = node.dataset;
  let status = 'current', label = '生效中';
  if (validTo && validTo < today) {
    status = 'expired';
    label = '已失效';
  } else if (validFrom && validFrom > today) {
    status = 'upcoming';
    label = '未生效';
  } else if (!validTo) {
    status = 'permanent';
    label = '长期有效';
  }
  node.dataset.validity = status;
  node.querySelector('.knowledge-validity-label').textContent = label;
}
function knowledgeValidity(item) {
  const node = el('div', 'knowledge-validity');
  node.dataset.validFrom = item.validFrom || '';
  node.dataset.validTo = item.validTo || '';
  const dot = el('span', 'knowledge-validity-dot');
  dot.setAttribute('aria-hidden', 'true');
  const indicator = add(el('span', 'knowledge-validity-badge'), dot, el('span', 'knowledge-validity-label'));
  const dates = item.validTo
    ? (item.validFrom ? item.validFrom + ' 至 ' : '截至 ') + item.validTo
    : item.validFrom ? item.validFrom + ' 起' : '未设置失效日期';
  node.title = dates + '（北京时间，包含起止日期）';
  node.append(indicator, el('span', 'knowledge-validity-dates', dates));
  updateKnowledgeValidity(node, new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
  return node;
}
function refreshKnowledgeValidity() {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  for (const node of app.querySelectorAll('.knowledge-validity')) updateKnowledgeValidity(node, today);
}
setInterval(refreshKnowledgeValidity, 60000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshKnowledgeValidity();
});
function importKnowledgeLink() {
  const linkInput = {url:''};
  const form = el('form');
  const content = el('div');
  const error = el('p', 'error-text');
  error.setAttribute('role', 'alert');
  const submit = button('读取', null, '', 'submit');
  const back = button('更换链接', showLinkInput, 'secondary');
  const urlField = field('网页或微信公众号文章链接', linkInput, 'url', {
    type:'url', required:true, maxLength:1000, placeholder:'https://…',
  });
  let page;
  form.append(content, error, add(el('div', 'dialog-actions'), back, button('取消', () => dialog.close()), submit));

  function showLinkInput() {
    page = null;
    error.textContent = '';
    back.hidden = true;
    submit.textContent = '读取';
    content.replaceChildren(urlField);
    urlField.inputNode.focus();
  }

  function showPreview(result) {
    const metadata = {...blankKnowledge(), title:result.title, category:"__auto__", enabled:false};
    page = {previewId:result.previewId, metadata};
    const title = field('资料名称', metadata, 'title', {required:true, maxLength:160});
    const preview = field('正文预览', {text:result.text}, 'text', {rows:8});
    preview.inputNode.readOnly = true;
    const source = link('打开原文 ↗', result.source);
    content.replaceChildren(stack(
      note('核对正文后导入。导入完成后，可在资料列表中发布。'),
      grid(title, field('资料分类', metadata, 'category', {options:[['__auto__','智能识别（可人工修改）'],...categoryNames]})),
      knowledgeFolderField(metadata),
      knowledgeScopeFields(metadata,{requireSelection:true}), source, preview,
      result.truncated && small('这里显示正文开头，导入时保留完整提取内容。')
    ));
    back.hidden = false;
    submit.textContent = '导入并处理';
    title.inputNode.focus();
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    void task(submit, async () => {
      back.disabled = true;
      error.textContent = '';
      try {
        if (!page) {
          submit.textContent = '正在读取…';
          const result = await api('file-knowledge/links/preview', 'POST', linkInput);
          if (dialog.open && form.isConnected) showPreview(result);
          return;
        }
        submit.textContent = '正在导入…';
        const result = await api('file-knowledge/links/import', 'POST', page);
        if (dialog.open && form.isConnected) dialog.close();
        void refreshKnowledgeView();
        toast(result.skipped ? '该网页已在知识库中，已跳过重复导入。' : '网页已进入处理队列，完成后可在资料列表中发布。');
      } catch (reason) {
        error.textContent = reason.message;
      } finally {
        back.disabled = false;
        submit.textContent = page ? '导入并处理' : '读取';
      }
    });
  });
  showLinkInput();
  openDialog('链接导入', form);
}

function uploadKnowledgeFiles(folderId) {
  const picker=el('input');picker.type='file';picker.multiple=true;
  picker.accept='.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.html,.png,.jpg,.jpeg,.tif,.tiff';
  picker.setAttribute('aria-label','选择资料文件，可多选');
  const value={...blankKnowledge(),category:"__auto__",enabled:false,allowDownload:false};
  if(knowledgeFolders.some(folder=>folder.id===folderId))value.folderId=folderId;
  const uploaded=new Set();
  const progress=el('div');progress.setAttribute('role','status');
  picker.addEventListener('change',()=>{uploaded.clear();progress.replaceChildren();});
  formDialog('批量上传资料',stack(
    note('可同时选择多个文件。统一设置分类、适用范围和文件夹，上传后自动加工、审核和建立索引，核对后发布。手动指定的分类与有效期优先。'),picker,
    grid(field('资料分类',value,'category',{options:[['__auto__','智能识别（可人工修改）'],...categoryNames]}),knowledgeFolderField(value)),
    knowledgeScopeFields(value),knowledgeExtraFields(value),details('原文件下载权限',stack(check('允许学生从回答引用中下载原文件',value,'allowDownload'),note('默认关闭。关闭后回答不显示下载链接，直接访问下载地址也会被拒绝。'))),progress
  ),async()=>{
    const files=[...picker.files];
    if(!files.length)throw new Error('请选择文件。');
    const metadata=clone(value);
    const failures=[];
    let transferred=0;
    progress.replaceChildren();
    const controls=[...picker.form.querySelectorAll('input,select,textarea')].map(control=>({control,disabled:control.disabled}));
    for(const {control} of controls)control.disabled=true;
    try {
      for(const file of files){
        if(uploaded.has(file)){transferred++;continue;}
        const status=el('p','small-text','正在上传 '+file.name);progress.append(status);
        try {
          if(file.size>30*1024*1024)throw new Error('文件超过 30 MB。');
          const form=new FormData();form.append('file',file);form.append('metadata',JSON.stringify(metadata));
          const response=await fetch('/api/file-knowledge/documents',{method:'POST',body:form});
          const result=await response.json();
          if(!response.ok)throw new Error(result.error||'上传失败。');
          uploaded.add(file);transferred++;
          status.textContent=file.name+' · 已进入处理队列（'+transferred+'/'+files.length+'）';
        } catch(reason){
          failures.push(file.name+'：'+reason.message);status.classList.add('error-text');status.textContent=failures.at(-1);
        }
      }
      await refreshKnowledgeView();
      if(failures.length)throw new Error('已上传 '+transferred+' 份，失败 '+failures.length+' 份。再次点击将重试失败文件。');
      toast('已上传 '+transferred+' 份资料，解析完成后可批量发布。');
    } finally {
      for(const {control,disabled} of controls)control.disabled=disabled;
    }
  },'上传并处理');
}
function editFileKnowledgeDocument(item){
  const value=clone(item);
  value.allowDownload=value.allowDownload===true;
  const parse=button('重新处理',()=>task(parse,async()=>{if(!confirm('重新处理会先下架文件，完成后需重新发布。继续？'))return;await api('file-knowledge/documents/'+item.id+'/parse','POST',{});dialog.close();render();}),'subtle');
  const remove=button('删除资料',()=>task(remove,async()=>{if(!confirm('删除资料「'+item.title+'」及其原文件？'))return;await api('file-knowledge/documents/'+item.id,'DELETE');dialog.close();render();}),'subtle');
  const download=value.allowDownload?link('下载原文件','/api/file-knowledge/documents/'+item.id+'/download'):el('span','muted','原文件下载已关闭');
  formDialog('编辑资料',stack(grid(field('资料名称',value,'title',{required:true,maxLength:160}),field('资料分类',value,'category',{options:categoryNames})),knowledgeFolderField(value),knowledgeScopeFields(value),recommendedQuestionField(value),knowledgeExtraFields(value),details('原文件下载权限',stack(check('允许学生从回答引用中下载原文件',value,'allowDownload'),note('关闭后回答不显示下载链接，直接访问下载地址也会被拒绝。'))),details('文件操作',actions(download,parse,remove))),async()=>{await api('file-knowledge/documents/'+item.id,'PUT',value);await refreshKnowledgeView();toast('资料信息已保存。');});
}
async function viewFileKnowledgeChunks(item,page=1){
  try{
    const data=await api('file-knowledge/documents/'+item.id+'/chunks?page='+page);
    const root=stack(note(item.title+' · 第'+page+'页，每页最多20段；请检查电话、日期、表格与上下文。'));
    for(const chunk of data.chunks||[])root.append(add(el('article','source-card'),chunk.page>0&&badge('原文件第 '+chunk.page+' 页','neutral'),chunk.kind==='verified'&&badge('人工核对表格','neutral'),renderAnswer(formatEvidenceExcerpt(chunk.content||'暂无文本',item,chunk))));
    if(!(data.chunks||[]).length)root.append(note('暂时没有分块，请等待解析完成或查看处理错误。'));
    root.append(actions(page>1&&button('上一页',()=>void viewFileKnowledgeChunks(item,page-1),'secondary'),page*20<data.total&&button('下一页',()=>void viewFileKnowledgeChunks(item,page+1),'secondary')));
    openDialog('查看资料内容',root);
  }catch(e){toast(e.message,true);}
}
function blankKnowledge() { return { title: '', category: knowledgeCategories[0], content: '', source: '',scopeLevel:'school',folderId:knowledgeFolders.some(folder=>folder.id===knowledgeView?.folderId)?knowledgeView.folderId:'', school: state.workspace.settings.school||'', college: '', major: '', grade: '', validFrom: '', validTo: '', enabled: true }; }
function recommendedQuestionField(value) {
  return field('首页推荐问题', value, 'recommendedQuestion', {
    maxLength:120, help:'选填。请先核对原文，确认这份资料能直接回答该问题。清空后可撤下推荐。',
  });
}
function knowledgeFields(value,allowAuto=false) {
  return stack(grid(field('资料名称',value,'title',{required:true,maxLength:160}),field('资料分类',value,'category',{options:allowAuto?[['__auto__','智能识别（可人工修改）'],...categoryNames]:categoryNames})),knowledgeFolderField(value),knowledgeScopeFields(value),field('知识正文',value,'content',{required:true,rows:6,maxLength:50000}),recommendedQuestionField(value),knowledgeExtraFields(value),check('启用此条知识',value,'enabled'));
}
function editKnowledge(existing, imported) {
  const value = clone(existing || imported || blankKnowledge());
  if(!existing&&!imported)value.category='__auto__';
  formDialog(existing ? '编辑知识条目' : '新增知识条目', knowledgeFields(value,!existing), async () => {
    const record = await api(existing ? 'knowledge/' + existing.id : 'knowledge', existing ? 'PUT' : 'POST', value);
    if (existing) state.workspace.knowledge = state.workspace.knowledge.map(k => k.id === record.id ? record : k); else state.workspace.knowledge.push(record);
    await refreshKnowledgeView(); toast('知识条目已保存。');
  });
}
function downloadTemplate() {
  download('辅导员知识库导入模板.json', JSON.stringify({ items: [{ ...blankKnowledge(), folderId:'', enabled: false }] }, null, 2));
  toast('模板已下载；替换内容并启用后再导入。');
}
function importKnowledge() {
  const file = el('input'); file.type = 'file'; file.accept = '.txt,.md,.json'; file.setAttribute('aria-label', '选择知识库资料文件');
  const error = el('p', 'error-text'); error.setAttribute('role', 'alert');
  const upload = button('读取并预览', () => task(upload, async () => {
    error.textContent = '';
    try {
      const selected = file.files?.[0];
      if (!selected) throw new Error('请先选择一个文件。');
      if (selected.size > 750000) throw new Error('单次导入文件请小于 750 KB，可拆分资料后导入。');
      const text = (await selected.text()).replace(/^\uFEFF/, '');
      if (/\.json$/i.test(selected.name)) {
        const parsed = JSON.parse(text); const items = Array.isArray(parsed) ? parsed : parsed.items;
        if (!Array.isArray(items) || !items.length) throw new Error('JSON 需要包含非空数组，或 {"items": [...]}。');
        if (items.length > 100) throw new Error('单次最多导入 100 条，请拆分后导入。');
        const confirmButton = button('确认导入 ' + items.length + ' 条', () => task(confirmButton, async () => {
          const result = await api('knowledge/import', 'POST', { items }); state.workspace.knowledge = await api('knowledge'); dialog.close(); render(); toast('成功导入 ' + result.imported + ' 条知识。');
        }), '');
        openDialog('确认知识库导入', stack(note('共 ' + items.length + ' 条资料。请确认内容已经核实，且适用学校、专业和有效期填写正确。'), table(['标题', '类别', '范围'], items.slice(0, 8).map(item => [item.title, item.category || knowledgeCategories[0], scopeText(item)])), items.length > 8 && small('此处仅预览前 8 条。'), add(el('div', 'dialog-actions'), button('取消', () => dialog.close()), confirmButton)));
      } else if (/\.(txt|md)$/i.test(selected.name)) {
        if (text.length > 50000) throw new Error('单条正文最多 50,000 字符，请按通知或事项拆分。');
        const value = { ...blankKnowledge(), title: selected.name.replace(/\.(txt|md)$/i, ''), content: text, source: selected.name };
        dialog.close(); editKnowledge(null, value);
      } else throw new Error('目前支持 UTF-8 文本、Markdown 或 JSON。PDF 和 Word 请先提取正文。');
    } catch (reason) { error.textContent = reason.message; }
  }), '');
  openDialog('导入知识库资料', stack(note('支持 UTF-8 的 .txt、.md 和 .json。文本会先打开编辑页面；JSON 按模板批量导入。'), file, error, add(el('div', 'dialog-actions'), button('下载 JSON 模板', downloadTemplate), upload)));
}

function renderActivity() {
  if (activityPreset !== 'custom') activityRange = activityDates(activityPreset);
  app.append(heading('对话与数据',null,activityTab==='analytics' && button('调整统计范围',editSettings)));
  const tabs = navTabs([['analytics','数据看板'],['records','对话管理']],activityTab,id => {location.hash=id;},'对话与数据页面');
  const presets = el('select');
  presets.setAttribute('aria-label','时间范围');
  for (const [id,label] of datePresets) {
    const option = el('option','',label);
    option.value = id;
    presets.append(option);
  }
  presets.value = activityPreset;
  presets.addEventListener('change',() => {
    activityPreset = presets.value;
    activityRange = activityPreset === 'custom' ? customActivityRange || activityRange : activityDates(activityPreset);
    render();
    app.querySelector('.activity-period select')?.focus({preventScroll:true});
  });
  const filters = add(el('div','activity-period'),add(el('label','activity-preset'),el('span','','时间范围'),presets));
  if (activityPreset === 'custom') {
    const dates = {...activityRange};
    const form = el('form','activity-custom');
    const error = el('span','activity-date-error'); error.setAttribute('role','alert');
    form.append(field('起始日期',dates,'from',{type:'date',required:true}),field('结束日期',dates,'to',{type:'date',required:true}),
      button('应用',null,'secondary','submit'),error);
    form.addEventListener('submit',event => {
      event.preventDefault();
      if (dates.from > dates.to) {
        error.textContent = '起始日期须早于或等于结束日期。';
        return;
      }
      customActivityRange = activityRange = dates;
      render();
    });
    filters.append(form);
  }
  const range = {...activityRange};
  const section = el('div','activity-content');
  app.append(add(el('div','activity-controls'),tabs,filters),section);
  if (activityTab === 'analytics') void renderAnalytics(section,range);
  else void renderRecords(section,range);
}

function navTabs(items,current,select,label) {
  const tabs = el('div','tabs activity-tabs');
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label',label);
  for (const [id,title] of items) {
    const tab = button(title,() => select(id),'subtle activity-tab');
    tab.setAttribute('aria-pressed',String(id===current));
    tabs.append(tab);
  }
  return tabs;
}

function showRetention(content,retention) {
  if (retention.limited) content.append(note('所选时间范围可能包含已清理的记录。本机最多保留 500 次问答。','warn'));
}

async function renderRecords(section,range) {
  const tabs = el('div', 'tabs');
  for (const [id, title] of [['runs', '对话记录'], ['tickets', '人工待办']]) {
    const tab = el('button', 'tab' + (recordsTab === id ? ' active' : ''), title); tab.type = 'button';
    tab.addEventListener('click', () => { recordsTab = id; render(); }); tabs.append(tab);
  }
  section.append(tabs);
  const content = el('div'); section.append(content);
  const sequence = loadSequence;
  content.append(el('div', 'loading', '正在加载记录…'));
  try {
    const {items,retention} = await api('activity/'+recordsTab+'?'+new URLSearchParams(range));
    if (sequence !== loadSequence) return;
    content.replaceChildren();
    if (recordsTab === 'runs') showRetention(content,retention);
    if (recordsTab === 'tickets') {
      content.append(note('待办保存在当前工作台，不会自动通知老师或学生。处理完成后可记录跟进情况并标记已处理。'));
      const list = el('div', 'records spaced activity-record-scroll');
      list.tabIndex = 0; list.setAttribute('aria-label','人工待办列表');
      if (!items.length) list.append(empty('暂时没有人工待办', '无可用资料、条件转人工等运行会在此生成待办。'));
      for (const item of items) {
        const record = el('article', 'card record');
        record.append(add(el('div', 'record-top'), info(dateText(item.createdAt)), badge(item.status === 'resolved' ? '已处理' : '待处理', item.status === 'resolved' ? '' : 'warn')), el('h3', '', item.question), el('p', 'muted', item.reason), el('div', 'scope-line', scopeText(item.profile) + ' · ' + (item.profile?.studentId || '匿名访客')));
        if (item.note) record.append(el('p', '', '处理备注：' + item.note));
        record.append(add(el('div', 'actions spaced'), button(item.status === 'resolved' ? '查看 / 修改处理备注' : '处理待办', () => editTicket(item), 'secondary small')));
        list.append(record);
      }
      content.append(list);
    } else {
      const toolbar = el('div', 'toolbar');
      const search = el('input'); search.type = 'search'; search.placeholder = '搜索问题、匿名标识或专业'; search.value = recordsQuery; search.setAttribute('aria-label', '搜索对话记录');
      const list = el('div', 'records activity-record-scroll');
      list.tabIndex = 0; list.setAttribute('aria-label','对话记录列表');
      const visible = () => items.filter(item => [item.question,item.profile?.studentId,item.profile?.major].join(' ').includes(recordsQuery));
      const count = info('');
      const filter = () => {
        const subset = visible();
        count.textContent = '共 ' + subset.length + ' 次运行';
        list.replaceChildren();
        if (!subset.length) list.append(empty('暂无匹配的对话记录', '可调整日期范围或搜索词。'));
        for (const item of subset) {
          const record = el('article', 'card record');
          record.append(add(el('div', 'record-top'), info(dateText(item.createdAt)), actions(badge(runModelLabel(item), 'neutral'), item.route === 'general' && badge('通用交流', 'neutral'), badge(item.status === 'error' ? '运行失败' : item.needsHuman ? '待人工' : '已完成', item.status === 'error' ? 'error' : item.needsHuman ? 'warn' : ''))), el('h3', '', item.question), el('div', 'scope-line', scopeText(item.profile) + ' · ' + (item.profile?.studentId || '匿名访客') + ' · 会话 ' + String(item.sessionId || '').slice(0, 8)));
          const detail = stack(renderAnswer(item.answer || item.error || '没有返回回答。','',item.sources || []), traceView(item.trace || []), sourcesView(item), small('运行耗时：' + ((item.durationMs || 0) / 1000).toFixed(2) + ' 秒 · 反馈：' + ({ helpful: '有帮助', unhelpful: '需改进' }[item.feedback] || '未反馈')));
          record.append(details('查看回答、来源与运行轨迹', detail, '')); list.append(record);
        }
      };
      search.addEventListener('input', () => { recordsQuery = search.value; filter(); });
      const exportButton = button('导出当前记录', () => download('辅导员问答记录.json', JSON.stringify(visible(),null,2)), 'subtle');
      toolbar.append(search,actions(count,exportButton));
      content.append(toolbar, list); filter();
    }
  } catch (error) { if (sequence === loadSequence) content.replaceChildren(note(error.message, 'error')); }
}
function editTicket(ticket) {
  const value = { status: ticket.status, note: ticket.note || '' };
  formDialog('处理人工待办', stack(note(ticket.question), field('处理状态', value, 'status', { options: [['open', '待处理'], ['resolved', '已处理']] }), field('跟进备注', value, 'note', { rows: 5, maxLength: 2000, placeholder: '记录核实结果、资料补充情况或后续处理安排。' })), async () => {
    await api('tickets/' + ticket.id, 'PUT', value); render(); toast('待办状态已更新。');
  }, '保存处理结果');
}
const feedbackNames = {helpful:'有帮助',unhelpful:'需改进'};

function reviewActivityFeedback(range,rating) {
  const title = feedbackNames[rating];
  const content = el('div','activity-feedback-review');
  const list = el('div','activity-feedback-list');
  const params = new URLSearchParams({...range,rating});
  openDialog(title+' · 反馈记录',content);

  function showList() {
    $('dialog-title').textContent = title+' · 反馈记录';
    content.replaceChildren(list);
  }

  async function showConversation(item) {
    const transcript = el('div','activity-feedback-transcript');
    const back = button('‹ 返回反馈记录',showList,'subtle small');
    content.replaceChildren(back,transcript);
    $('dialog-title').textContent = '对话详情';
    transcript.append(el('p','loading','正在打开对话…'));
    try {
      const runs = await api('activity/feedback?'+params+'&runId='+encodeURIComponent(item.id));
      if (!transcript.isConnected || !dialog.open) return;
      transcript.replaceChildren();
      let target;
      for (const run of runs) {
        const selected = run.id === item.id;
        const reply = add(el('div','activity-feedback-answer'+(selected?' is-marked':'')),
          add(el('div','activity-answer-label'),el('strong','','回答'),
            run.feedback && badge(feedbackNames[run.feedback],run.feedback==='unhelpful'?'warn':'')),
          renderAnswer(run.answer || '没有返回回答。','',run.sources || []));
        transcript.append(add(el('article','activity-feedback-turn'),
          info(dateText(run.createdAt)),
          el('p','activity-feedback-question',run.question),reply));
        if (selected) target = reply;
      }
      if (target) {
        target.tabIndex = -1;
        target.setAttribute('aria-label','已标注的回答 · '+title);
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'nearest'});
      }
    } catch (error) {
      if (transcript.isConnected) transcript.replaceChildren(note(error.message,'error'));
    }
  }

  async function load() {
    list.replaceChildren(el('p','loading','正在加载反馈…'));
    try {
      const items = await api('activity/feedback?'+params);
      if (!content.isConnected || !dialog.open) return;
      list.replaceChildren();
      if (!items.length) list.append(note('当前时间和统计范围内暂无「'+title+'」标注。'));
      for (const item of items) {
        const entry = button('',() => showConversation(item),'subtle activity-feedback-entry');
        entry.append(el('strong','',item.question),info(dateText(item.createdAt)));
        list.append(entry);
      }
    } catch (error) {
      if (content.isConnected) list.replaceChildren(note(error.message,'error'),button('重试',load,'secondary small'));
    }
  }
  showList();
  void load();
}

function activityFeedbackCard(data,range) {
  const controls = el('div','activity-feedback-controls');
  for (const rating of Object.keys(feedbackNames)) {
    const control = button('',() => reviewActivityFeedback(range,rating),'secondary activity-feedback-link '+rating);
    control.append(el('span','',feedbackNames[rating]),el('strong','',String(data[rating])),el('span','activity-feedback-chevron','›'));
    controls.append(control);
  }
  return add(el('section','card activity-feedback'),
    add(el('div'),el('h2','','使用反馈'),small('查看已标注的回答')),controls,
    info('会话数 '+data.totalSessions,'activity-feedback-sessions'));
}

function animateActivityValue(node,value,{suffix='',digits=0}={}) {
  const target = Number(value) || 0;
  const format = number => new Intl.NumberFormat('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(number)+suffix;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !target) {
    node.textContent = format(target);
    return;
  }
  const started = performance.now();
  const duration = 680;
  const frame = now => {
    const progress = Math.min(1,(now-started)/duration);
    const eased = 1-Math.pow(1-progress,3);
    node.textContent = format(target*eased);
    if (progress<1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function activityMetric({title,value,sub,tone,progress,suffix='',digits=0},index) {
  const card=el('article','card activity-metric');
  card.dataset.tone=tone;
  card.style.setProperty('--metric-index',index);
  const number=el('strong','','0'+suffix);
  const mark=el('span','activity-metric-mark');mark.setAttribute('aria-hidden','true');
  card.append(add(el('div','activity-metric-head'),el('span','',title),mark),number);
  const footer=add(el('div','activity-metric-footer'),el('small','',sub));
  if(Number.isFinite(progress)){
    const track=el('span','activity-metric-progress');
    track.style.setProperty('--metric-progress',Math.max(0,Math.min(100,progress))+'%');
    track.setAttribute('aria-hidden','true');footer.append(track);
  }
  card.append(footer);
  requestAnimationFrame(()=>animateActivityValue(number,value,{suffix,digits}));
  return card;
}

async function renderAnalytics(content,range) {
  const sequence = loadSequence;
  const skeleton=el('div','activity-loading');
  skeleton.setAttribute('aria-label','正在汇总运行数据');
  for(let index=0;index<4;index++)skeleton.append(el('span','activity-skeleton'));
  content.append(skeleton);
  try {
    const data = await api('activity/analytics?'+new URLSearchParams(range));
    if (sequence !== loadSequence) return;
    content.replaceChildren();
    const metrics = el('div','activity-metrics');
    const coverage = Number(data.coverage || 0);
    const coveragePercent = coverage;
    const totalRuns=Number(data.totalRuns||0),activeStudents=Number(data.activeStudents||0),cohortSize=Number(data.cohortSize||0);
    const metricData=[
      {title:'问答运行',value:totalRuns,sub:'未调用模型 '+data.demoRuns+' · 真实模型 '+data.liveRuns,tone:'blue',progress:totalRuns?Number(data.liveRuns||0)/totalRuns*100:0},
      {title:'活跃学生',value:activeStudents,sub:'专业学生总数 '+data.cohortSize,tone:'cyan',progress:cohortSize?activeStudents/cohortSize*100:0},
      {title:'学生覆盖率',value:coveragePercent,suffix:'%',digits:1,sub:'按匿名学生标识统计',tone:'indigo',progress:coveragePercent},
      {title:'待处理事项',value:Number(data.unresolved||0),sub:'等待人工核实与跟进',tone:Number(data.unresolved||0)?'amber':'green'},
    ];
    metricData.forEach((item,index)=>metrics.append(activityMetric(item,index)));
    const chart = (title,subtitle,body) => add(el('section','card activity-chart'),
      add(el('div','activity-chart-heading'),add(el('div'),el('h2','',title),el('p','',subtitle)),el('span','activity-chart-status','实时汇总')),body);
    const trendTotal=(data.byDay||[]).reduce((sum,item)=>sum+Number(item.count||0),0);
    const trendPeak=Math.max(0,...(data.byDay||[]).map(item=>Number(item.count||0)));
    const categoryTotal=(data.byCategory||[]).reduce((sum,item)=>sum+Number(item.count||0),0);
    content.append(add(el('div','activity-caption'),
      add(el('div','activity-caption-scope'),el('span','activity-live-dot'),info('统计范围 · '+scopeText(state.workspace.settings))),
      info(range.from+' 至 '+range.to)));
    showRetention(content,data.retention);
    content.append(metrics,add(el('div','activity-charts'),
      chart('问答量趋势','累计 '+trendTotal+' 次 · 单周期峰值 '+trendPeak+' 次',trendChart(data.byDay,range)),
      chart('问题分布','共 '+categoryTotal+' 次已分类问答',distributionChart(data.byCategory))),
    activityFeedbackCard(data,range));
  } catch (error) { if (sequence === loadSequence) content.replaceChildren(note(error.message, 'error')); }
}
function renderModels() {
  const reload = button('重新读取本机配置', () => task(reload, async () => {
    reload.textContent = '正在读取…';
    try {
      state.providers = await api('providers/reload', 'POST', {});
      providerActivity.clear();
      if (view === 'models') render();
      else if (view === 'studio') renderPreview();
      toast('已重新读取本机配置。可立即测试连接。');
    } finally { reload.textContent = '重新读取本机配置'; }
  }));
  reload.id = 'reload-provider-config';
  reload.disabled = [...providerActivity.values()].some(activity => activity.busy);
  app.append(heading('模型接入', '填写密钥并保存，再独立测试模型；连接测试不需要知识库。', reload));
  app.append(note('选择 DeepSeek 或豆包只是在指定供应商，还需要配置对应的 API Key。测试连接会向供应商发送一条固定问候，不包含学生信息或知识资料；按供应商规则产生少量调用费用。'));
  const cards = el('div', 'grid two spaced model-connections');
  for (const provider of state.providers) {
    if (provider.id !== 'demo') cards.append(providerCard(provider));
  }
  const steps = el('ol');
  for (const text of ['在上方填写 API Key 和模型 ID，点击“保存本机配置”。已保存的密钥不会回显，输入框留空会保留原密钥。', '点击“测试连接”，查看真实回复或具体错误；测试不依赖知识库，也不计入学生问答统计。', '回到工作台选择对应供应商并保存智能体配置。添加已核实的知识资料后，再测试完整辅导员工作流。']) steps.append(el('li', '', text));
  app.append(cards, add(el('div', 'spaced'), card('从连接模型到完整问答', '密钥保存在本机 .env 中；保存后立即生效。', '⌁', stack(steps, note('如果你已经手动修改 .env，点击“重新读取本机配置”即可更新运行中的服务。“密钥已保存”只说明配置存在，连接测试成功才说明这次模型调用可用。'), small('本地演示无需密钥，按预设逻辑与知识摘录演示流程。即使主模型选择本地演示，工作流中的协作者仍可能独立使用真实模型。')))));
}
function providerCard(provider) {
  if (!providerActivity.has(provider.id)) providerActivity.set(provider.id, { busy: false, operation: '', message: '', error: false, result: null });
  const activity = providerActivity.get(provider.id);
  const node = el('article', 'card provider-card');
  node.setAttribute('aria-label', provider.name + '模型配置');
  const connection = badge('');
  const modelInfo = small('');
  node.append(add(el('div', 'specialist-header'), el('h2', '', provider.name), connection), modelInfo);
  const values = { apiKey: '', model: provider.defaultModel || '' };
  const keyField = field(provider.name + ' API Key', values, 'apiKey', { type: 'password', maxLength: 512, placeholder: '粘贴你的 API Key；留空保留已有密钥', help: '保存后不回显。密钥只发给本机服务，不存入浏览器本地存储。' });
  keyField.inputNode.autocomplete = 'new-password';
  keyField.inputNode.spellcheck = false;
  const keyStatus = note('密钥已保存在本机，出于安全不回显。可直接测试；需要替换时再粘贴新密钥。', 'saved-key-note');
  const modelField = field(provider.name + ' 模型 ID', values, 'model', { maxLength: 120, placeholder: provider.defaultModel || '使用供应商默认模型', help: provider.id === 'doubao' ? '填写方舟账户已开通的 Model ID 或 Endpoint ID。' : '连接测试使用此处保存的默认模型。' });
  const form = el('form', 'form-stack');
  form.autocomplete = 'off';
  const save = button('保存本机配置', null, '', 'submit');
  save.setAttribute('aria-label', '保存 ' + provider.name + ' 本机配置');
  const test = button('测试连接', null);
  test.setAttribute('aria-label', '测试 ' + provider.name + ' 连接');
  const result = el('div', 'connection-result');
  result.setAttribute('aria-live', 'polite');
  result.setAttribute('role', 'status');
  form.append(keyField, keyStatus, modelField, actions(save, test));
  node.append(form, result, link('查看官方接入文档 ↗', provider.id === 'deepseek' ? 'https://api-docs.deepseek.com/' : 'https://docs.volcengine.com/docs/ark/base-url-and-authentication?lang=zh', 'small-text'));
  function sync() {
    const current = state.providers.find(item => item.id === provider.id) || provider;
    const reloader = $('reload-provider-config');
    if (reloader) reloader.disabled = [...providerActivity.values()].some(item => item.busy);
    connection.textContent = current.configured ? '密钥已保存 · 可直接测试' : '未配置 API Key';
    connection.className = 'badge' + (current.configured ? '' : ' warn');
    keyField.inputNode.placeholder = current.configured ? '已保存密钥；无需重复填写' : '粘贴你的 API Key';
    keyStatus.hidden = !current.configured;
    modelInfo.textContent = '已保存模型：' + (current.defaultModel || '供应商默认模型');
    for (const control of form.elements) control.disabled = activity.busy;
    save.textContent = activity.busy && activity.operation === 'save' ? '正在保存…' : '保存本机配置';
    test.textContent = activity.busy && activity.operation === 'test' ? '正在测试…' : '测试连接';
    result.replaceChildren();
    if (activity.message) result.append(note(activity.message, activity.error ? 'error' : ''));
    if (activity.result) {
      result.append(el('p', 'connection-reply', activity.result.reply), small('实际模型：' + activity.result.model + ' · 响应耗时 ' + (Number(activity.result.durationMs || 0) / 1000).toFixed(2) + ' 秒'));
    }
  }
  async function perform(operation, work) {
    if (activity.busy) return;
    activity.busy = true; activity.operation = operation; activity.error = false; activity.result = null;
    activity.message = operation === 'save' ? '正在保存本机配置…' : '正在向模型发送测试请求，请等待回复…';
    sync();
    try { await work(); } catch (error) { activity.error = true; activity.message = error.message; }
    finally {
      activity.busy = false; activity.operation = ''; sync();
      if (!node.isConnected && view === 'models') render();
    }
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    const current = state.providers.find(item => item.id === provider.id) || provider;
    if (!current.configured && !values.apiKey.trim()) {
      activity.message = '尚未配置 API Key。请先粘贴密钥，再点击“保存本机配置”。';
      activity.error = true; activity.result = null; sync(); return;
    }
    perform('save', async () => {
      const payload = { model: values.model.trim() };
      if (values.apiKey.trim()) payload.apiKey = values.apiKey.trim();
      await api('providers/' + provider.id + '/config', 'POST', payload);
      values.apiKey = ''; keyField.inputNode.value = '';
      state.providers = await api('providers');
      values.model = state.providers.find(item => item.id === provider.id)?.defaultModel || '';
      modelField.inputNode.value = values.model;
      if (!state.providers.find(item => item.id === provider.id)?.configured) throw new Error('尚未保存 API Key。请粘贴密钥后再保存。');
      activity.message = '密钥已保存在本机。输入框已隐藏密钥，不是删除；无需再次填写，直接点击“测试连接”即可。';
      if (view === 'studio') renderPreview();
    });
  });
  test.addEventListener('click', () => {
    const current = state.providers.find(item => item.id === provider.id) || provider;
    if (values.apiKey.trim() || values.model.trim() !== (current.defaultModel || '')) {
      activity.message = '这里有尚未保存的密钥或模型修改，请先点击“保存本机配置”，再测试连接。';
      activity.error = true; activity.result = null; sync(); return;
    }
    perform('test', async () => {
      const tested = await api('providers/' + provider.id + '/test', 'POST', {});
      if (!tested.ok) throw new Error('连接测试未通过，请检查密钥与模型 ID。');
      activity.result = tested;
      activity.message = '连接成功，已收到真实模型回复。';
    });
  });
  sync();
  return node;
}
function renderDocs() {
  app.append(heading('使用文档', '从业务方案到日常维护，让其他辅导员也能接手使用。'));
  const docs = [
    ['辅导员智能问答方案', '把校园通知、赛事信息、校内通讯录与办事流程组织成可维护的智能问答服务。', ['应用定位与典型问题', '分学校、学院、专业的知识组织', '协作角色、工作流与人工跟进', '数据看板、验收与实施步骤'], '/docs/counselor-plan.html', '查看详细方案'],
    ['平台操作使用手册', '按页面介绍模型接入、参数调整、知识导入、工作流编排和日常运营。', ['首次启动与模型密钥配置', '知识条目与适用范围设置', '工作流和多智能体协作', '问答测试、记录与待办处理'], '/docs/user-guide.html', '打开操作手册'],
  ];
  const grid = el('div', 'grid two');
  for (const [title, text, items, url, action] of docs) {
    const list = el('ul'); items.forEach(item => list.append(el('li', '', item)));
    grid.append(add(el('article', 'card document-card'), el('div', 'panel-icon', '▧'), el('h2', '', title), el('p', '', text), list, link(action + ' ↗', url, 'button secondary')));
  }
  app.append(grid, add(el('div', 'spaced'), note('当前为本机单用户版本。已支持知识检索、可编辑流程、多智能体调用和数据记录；面向真实全班使用前，需要部署服务并补充账号、访问权限和数据管理机制。')));
}
try {
  await reloadData();
  setView(location.hash.slice(1) || 'chat');
} catch (error) {
  app.replaceChildren(note('工作台暂时无法加载：' + error.message + '。请确认后端已启动，再点击“刷新数据”。', 'error'),refreshButton());
}


