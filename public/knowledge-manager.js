import {educationLabels} from './knowledge-scope.js';
import {knowledgeCategories} from './knowledge-categories.js';
const filters = {folder:'all',level:'',education:'',query:'',category:'',status:'',validity:'',college:'',major:'',review:''};
const levels = {school:'校级',college:'院级',major:'专业'};
const pageSize = 50;
const reviewLabels={passed:'审核通过',advice:'优化建议',review:'待人工复核',failed:'处理失败'};
const reviewClass={passed:'ready',advice:'advice',review:'review',failed:'failed'};
const reviewOrder={failed:0,review:1,advice:2,passed:3};

export function renderKnowledgeManager(ui) {
  const {root,api,el,add,button,stack,grid,field,openDialog,dialog,toast,
    knowledgeScopeText,knowledgeValidity,editKnowledge,editFileKnowledgeDocument,
    viewFileKnowledgeChunks,uploadFiles,importKnowledgeLink,importWebsite} = ui;
  let data = {documents:[],folders:[],connection:{}};
  let pageIndex=0, busy=false, disposed=false, pollTimer, requestVersion=0;
  let folderOpen=!matchMedia('(max-width: 760px)').matches;
  let batchResult;
  const selected=new Set();
  const descendantCache=new Map();
  const frame=el('section','kb-manager');
  const error=el('p','error-text');
  error.setAttribute('role','alert');
  const content=el('div');
  root.replaceChildren(frame);
  frame.append(error,content);
  const key = item => item.kind+':'+item.id;
  const level = item => item.scopeLevel || (item.major?'major':item.college?'college':'school');
  const today = () => new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const validity = item => item.validTo&&item.validTo<today()?'expired':
    item.validFrom&&item.validFrom>today()?'upcoming':item.validTo?'current':'permanent';
  const processing = item => item.kind==='text'?'ready':
    item.processing?.run==='DONE'?'ready':item.processing?.run==='FAIL'||Number(item.processing?.progress)<0?'failed':'processing';
  const status = item => item.enabled?'published':processing(item)==='ready'?'draft':processing(item);
  const reviewStatus=item=>processing(item)==='failed'?'failed':item.governanceReview?.reviewStatus||'';
  const matches = (item,ignore='') => {
    const query=filters.query.trim().toLowerCase();
    return (ignore==='folder'||filters.folder==='all'||filters.folder==='none'&&!item.folderId||descendants(filters.folder).has(item.folderId)) &&
      (ignore==='level'||!filters.level||level(item)===filters.level) &&
      (!filters.education || (filters.education === 'unrestricted' ? !item.educationLevels?.length : item.educationLevels?.includes(filters.education))) &&
      (!filters.category||item.category===filters.category) &&
      (!filters.status||status(item)===filters.status) &&
      (!filters.validity||validity(item)===filters.validity) &&
      (ignore==='review'||!filters.review||reviewStatus(item)===filters.review) &&
      (!filters.college||item.college===filters.college) &&
      (!filters.major||item.major===filters.major) &&
      (!query||[item.title,item.filename,item.content,item.source,item.category,item.school,item.college,item.major].join(' ').toLowerCase().includes(query));
  };
  function descendants(id) {
    if(descendantCache.has(id))return descendantCache.get(id);
    const result=new Set([id]);
    for (let count=0;count<data.folders.length;count++) {
      let changed=false;
      for (const folder of data.folders) if(result.has(folder.parentId)&&!result.has(folder.id)){result.add(folder.id);changed=true;}
      if(!changed)break;
    }
    descendantCache.set(id,result);
    return result;
  }
  function folderPath(id) {
    const names=[],seen=new Set();
    let folder=data.folders.find(entry=>entry.id===id);
    while(folder&&!seen.has(folder.id)){
      names.unshift(folder.name);seen.add(folder.id);folder=data.folders.find(entry=>entry.id===folder.parentId);
    }
    return names.join(' / ') || '未归档';
  }
  const folderOptions = excluded => [['','未归档'],...data.folders.filter(folder=>!excluded?.has(folder.id))
    .sort((a,b)=>folderPath(a.id).localeCompare(folderPath(b.id),'zh-CN')).map(folder=>[folder.id,folderPath(folder.id)])];
  function changeFilter(key,value) {
    filters[key]=value;pageIndex=0;selected.clear();batchResult=null;
    if(key==='level'&&value==='school'){filters.college='';filters.major='';}
    if(key==='college')filters.major='';
    if(key==='folder'&&matchMedia('(max-width: 760px)').matches)folderOpen=false;
    render();
  }
  async function work(action) {
    if(busy)return;
    busy=true;error.textContent='';render();
    try {await action();return true;}
    catch(reason){error.textContent=reason.message;return false;}
    finally{busy=false;if(!disposed)render();}
  }
  function form(title,fields,save,submitLabel='保存') {
    const node=el('form'),message=el('p','error-text');
    message.setAttribute('role','alert');
    const submit=button(submitLabel,null,'','submit');
    node.append(fields,message,add(el('div','dialog-actions'),button('取消',()=>dialog.close(),'secondary'),submit));
    node.addEventListener('submit',async event=>{
      event.preventDefault();submit.disabled=true;message.textContent='';
      try{await save();dialog.close();}
      catch(reason){message.textContent=reason.message;}
      finally{submit.disabled=false;}
    });
    openDialog(title,node);
  }
  function editFolder(folder) {
    const value={name:folder?.name||'',parentId:folder?.parentId||(!folder&&data.folders.some(entry=>entry.id===filters.folder)?filters.folder:'')};
    const options=folderOptions(folder?descendants(folder.id):undefined).map(([id,label])=>[id,id?label:'顶层文件夹']);
    form(folder?'修改文件夹':'新建文件夹',stack(
      field('文件夹名称',value,'name',{required:true,maxLength:80}),
      field('所属文件夹',value,'parentId',{options})
    ),async()=>{
      const saved=await api('knowledge-folders'+(folder?'/'+folder.id:''),folder?'PUT':'POST',value);
      if(!folder)filters.folder=saved.id;
      await reload();
      toast(folder?'文件夹已修改。':'文件夹已创建。');
    },folder?'保存':'创建');
  }
  async function removeFolder(folder) {
    if(!confirm('删除文件夹「'+folder.name+'」及其子文件夹？其中的资料将移至未归档。'))return;
    return work(async()=>{
      await api('knowledge-folders/'+folder.id,'DELETE');
      filters.folder='none';selected.clear();await reload();
      toast('文件夹已删除，资料已移至未归档。');
    });
  }
  function chosen() {
    return data.documents.filter(item=>selected.has(key(item))).map(({id,kind})=>({id,kind}));
  }
  async function batch(action,extra={}) {
    const items=chosen();
    if(!items.length)return;
    if(action==='delete'&&!confirm('删除选中的 '+items.length+' 条资料？文件资料的原文件和检索内容也会删除。'))return;
    return work(async()=>{
      const result=await api('knowledge-management/batch','POST',{items,action,...extra});
      batchResult={...result,titles:new Map(data.documents.map(item=>[key(item),item.title]))};
      selected.clear();
      for(const item of result.results||[])if(item.status==='failed')selected.add(key(item));
      await reload();
      toast('完成 '+result.success+' 条，失败 '+result.failed+' 条。',Boolean(result.failed));
    });
  }
  function datesDialog() {
    const value={validFrom:'',validTo:''};
    const from=field('新的生效日期',value,'validFrom',{type:'date'});
    const to=field('新的失效日期',value,'validTo',{type:'date'});
    const fromCheck=el('input'),toCheck=el('input'),permanentCheck=el('input');
    fromCheck.type='checkbox';toCheck.type='checkbox';permanentCheck.type='checkbox';
    from.inputNode.disabled=true;to.inputNode.disabled=true;
    fromCheck.addEventListener('change',()=>{from.inputNode.disabled=!fromCheck.checked;});
    toCheck.addEventListener('change',()=>{
      if(toCheck.checked)permanentCheck.checked=false;
      to.inputNode.disabled=!toCheck.checked;
      to.inputNode.required=toCheck.checked;
    });
    permanentCheck.addEventListener('change',()=>{
      if(permanentCheck.checked){toCheck.checked=false;to.inputNode.disabled=true;to.inputNode.required=false;}
    });
    form('批量修改有效期',stack(
      el('p','muted','勾选要修改的日期。选择长期有效会清除失效日期。'),
      add(el('label','check-row'),fromCheck,el('span','','修改生效日期')),from,
      add(el('label','check-row'),permanentCheck,el('span','','设为长期有效')),
      add(el('label','check-row'),toCheck,el('span','','指定失效日期')),to
    ),async()=>{
      if(!fromCheck.checked&&!toCheck.checked&&!permanentCheck.checked)throw new Error('请选择要修改的日期。');
      const changes={};
      if(fromCheck.checked)changes.validFrom=value.validFrom;
      if(permanentCheck.checked)changes.validTo='';
      else if(toCheck.checked)changes.validTo=value.validTo;
      if(await batch('dates',changes)===false)throw new Error(error.textContent || '修改失败，请重试。');
    },'应用到所选资料');
  }
  function moveDialog() {
    const value={folderId:data.folders.some(folder=>folder.id===filters.folder)?filters.folder:''};
    form('移动到文件夹',field('目标文件夹',value,'folderId',{options:folderOptions()}),
      async()=>{if(await batch('move',value)===false)throw new Error(error.textContent || '移动失败，请重试。');},'移动所选资料');
  }
  function statusNode(item) {
    const state=status(item);
    let label={published:item.kind==='file'?'已发布':'已启用',draft:'待发布',processing:'处理中',failed:'处理失败'}[state];
    if(state==='processing'&&Number.isFinite(Number(item.processing?.progress)))label+=' '+Math.round(Math.max(0,Math.min(1,Number(item.processing.progress)))*100)+'%';
    const node=el('div','kb-manager-status '+state,label);
    if(item.processing?.message)node.title=item.processing.message;
    return node;
  }
  function folderPanel() {
    const panel=el('details','kb-manager-folders');
    panel.open=folderOpen;
    panel.addEventListener('toggle',()=>{if(panel.isConnected)folderOpen=panel.open;});
    panel.append(el('summary','','资料文件夹'));
    const body=el('div','kb-folder-body');
    const controls=el('div','kb-folder-controls');
    controls.append(button('新建文件夹',()=>editFolder(),'secondary small'));
    const current=data.folders.find(folder=>folder.id===filters.folder);
    if(current)controls.append(button('改名',()=>editFolder(current),'subtle small'),button('删除',()=>void removeFolder(current),'subtle small'));
    for(const control of controls.querySelectorAll('button'))control.disabled=busy;
    body.append(controls);
    const base=data.documents.filter(item=>matches(item,'folder'));
    const folderButton=(id,label,count)=>{
      const node=button('',()=>changeFilter('folder',id),'kb-folder-link');
      node.setAttribute('aria-pressed',String(filters.folder===id));
      node.append(el('span','kb-folder-name',label),el('span','kb-folder-count',String(count)));
      node.disabled=busy;return node;
    };
    body.append(folderButton('all','全部资料',base.length),folderButton('none','未归档',base.filter(item=>!item.folderId).length));
    const visited=new Set();
    const children=parent=>{
      const list=el('ul','kb-folder-tree');
      for(const folder of data.folders.filter(item=>(item.parentId||'')===parent).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'))){
        if(visited.has(folder.id))continue;
        visited.add(folder.id);
        const family=descendants(folder.id),row=el('li');
        row.append(folderButton(folder.id,folder.name,base.filter(item=>family.has(item.folderId)).length));
        const nested=children(folder.id);if(nested.childElementCount)row.append(nested);
        list.append(row);
      }
      return list;
    };
    body.append(children(''));
    panel.append(body);return panel;
  }
  function selectionToolbar(items) {
    const bar=el('div','kb-selection-toolbar');
    const select=button('全选筛选结果',()=>{for(const item of items)selected.add(key(item));render();},'secondary small');
    const clear=button('取消选择',()=>{selected.clear();render();},'subtle small');
    const count=el('strong','', '已选 '+selected.size+' 条');
    const actions=[
      button('批量发布',()=>void batch('publish'),'small'),
      button('批量下架',()=>void batch('unpublish'),'secondary small'),
      button('修改有效期',datesDialog,'secondary small'),
      button('移动文件夹',moveDialog,'secondary small'),
      button('批量删除',()=>void batch('delete'),'danger small'),
    ];
    select.disabled=busy||!items.length;clear.disabled=busy||!selected.size;
    for(const control of actions)control.disabled=busy||!selected.size;
    bar.append(select,clear,count,...actions);
    const candidates=data.documents.filter(item=>matches(item,'review'));
    const counts=Object.fromEntries(Object.keys(reviewLabels).map(status=>[status,0]));
    for(const item of candidates){const status=reviewStatus(item);if(Object.hasOwn(counts,status))counts[status]++;}
    const reviewSelect=el('select','kb-review-list-select');reviewSelect.setAttribute('aria-label','审核状态');
    reviewSelect.append(new Option('全部审核状态（'+candidates.length+'）',''),...Object.entries(reviewLabels).map(([status,label])=>new Option(label+'（'+counts[status]+'）',status)));
    reviewSelect.value=filters.review;reviewSelect.disabled=busy;
    reviewSelect.addEventListener('change',()=>changeFilter('review',reviewSelect.value));
    bar.append(add(el('label','kb-review-list-filter'),el('span','','审核状态'),reviewSelect));
    return bar;
  }
  function renderTable(items) {
    const wrapper=el('div','table-wrap kb-manager-table-wrap');
    const table=el('table','kb-manager-table');
    const pages=Math.max(1,Math.ceil(items.length/pageSize));
    pageIndex=Math.min(pageIndex,pages-1);
    const visible=items.slice(pageIndex*pageSize,(pageIndex+1)*pageSize);
    const selectPage=el('input');
    selectPage.type='checkbox';selectPage.setAttribute('aria-label','选择本页资料');
    selectPage.checked=visible.length>0&&visible.every(item=>selected.has(key(item)));
    selectPage.indeterminate=visible.some(item=>selected.has(key(item)))&&!selectPage.checked;
    selectPage.disabled=busy||!visible.length;
    selectPage.addEventListener('change',()=>{for(const item of visible){if(selectPage.checked)selected.add(key(item));else selected.delete(key(item));}render();});
    const head=el('tr');
    head.append(add(el('th'),selectPage));
    for(const label of ['资料 / 文件夹','适用范围','发布状态','有效期','操作'])head.append(el('th','',label));
    table.append(add(el('thead'),head));
    const rows=el('tbody');
    for(const item of visible){
      const row=el('tr'),check=el('input');
      check.type='checkbox';check.checked=selected.has(key(item));check.disabled=busy;
      check.setAttribute('aria-label','选择资料 '+item.title);
      check.addEventListener('change',()=>{if(check.checked)selected.add(key(item));else selected.delete(key(item));render();});
      const title=el('div','kb-document-title');
      title.append(el('strong','',item.title),el('span','kb-document-detail',(item.kind==='file'?'文件资料':'文字资料')+' · '+item.category+(item.kind==='file'?' · '+(item.allowDownload===true?'允许下载':'禁止下载'):'')));
      title.append(el('span','kb-document-folder',folderPath(item.folderId)));
      const governance=item.governance,assessment=item.governanceReview,assessmentStatus=reviewStatus(item);
      if(assessmentStatus){
        const mark=el('span','kb-governance-badge '+reviewClass[assessmentStatus],reviewLabels[assessmentStatus]);mark.title=[...(assessment?.reviewReasons||[]),...(assessment?.adviceReasons||[])].map(reason=>reason.message).join('；')||item.processing?.message||'';title.append(mark);
      }else title.append(el('span','kb-governance-badge pending',governance?.version?'尚未按配置治理':'尚未治理'));
      if(item.source){const source=el('span','kb-document-source',item.source);source.title=item.source;title.append(source);}
      const controls=el('div','actions');
      if(item.kind==='file')controls.append(button('查看内容',()=>viewFileKnowledgeChunks(item),'subtle small'));
      controls.append(button('编辑',()=>item.kind==='file'?editFileKnowledgeDocument(item):editKnowledge(item),'subtle small'));
      for(const control of controls.querySelectorAll('button'))control.disabled=busy;
      row.append(add(el('td'),check),add(el('td'),title),add(el('td'),el('span','',knowledgeScopeText(item))),
        add(el('td'),statusNode(item)),add(el('td'),knowledgeValidity(item)),add(el('td'),controls));
      rows.append(row);
    }
    table.append(rows);wrapper.append(table);
    if(!items.length)wrapper.append(el('div','kb-manager-empty',data.documents.length?'没有符合当前筛选条件的资料。':'知识库暂无资料，可批量上传文件或导入网页正文。'));
    const pagination=el('div','kb-manager-pagination');
    const previous=button('上一页',()=>{pageIndex--;render();},'secondary small');
    const next=button('下一页',()=>{pageIndex++;render();},'secondary small');
    previous.disabled=busy||pageIndex===0;next.disabled=busy||pageIndex===pages-1;
    pagination.append(el('span','muted','共 '+items.length+' 条 · 第 '+(pageIndex+1)+' / '+pages+' 页'),previous,next);
    return stack(wrapper,pagination);
  }
  function renderResult() {
    const box=el('section','kb-batch-result');
    box.setAttribute('role','status');
    box.append(el('strong','','本次完成 '+batchResult.success+' 条，失败 '+batchResult.failed+' 条'));
    const failures=(batchResult.results||[]).filter(item=>item.status==='failed');
    if(failures.length){
      box.append(el('p','','失败项已保留选中，可修改后重试。'));
      const details=el('details');
      details.append(el('summary','','查看失败原因'));
      for(const item of failures)details.append(el('p','', (batchResult.titles.get(key(item))||item.id)+' · '+(item.error||'处理失败')));
      box.append(details);
    }
    return box;
  }
  function importDialog() {
    const options=el('div','kb-import-options');
    for(const [title,description,action] of [
      ['上传文件','选择一个或多个文件，统一设置分类、适用范围和文件夹。',()=>uploadFiles(currentFolder())],
      ['导入网页链接','读取单篇网页或公众号文章，预览正文后再导入。',importKnowledgeLink],
      ['批量导入网站','扫描网站或栏目，勾选需要的文章后批量导入。',importWebsite],
      ...(ui.importKnowledge?[['导入文本 / JSON','TXT 或 Markdown 打开编辑；JSON 可批量导入，下一步可下载模板。',ui.importKnowledge]]:[]),
    ]){
      const choice=button('',()=>{
        dialog.addEventListener('close',()=>queueMicrotask(action),{once:true});
        dialog.close();
      },'kb-import-choice');
      choice.append(el('strong','',title),el('span','',description));
      options.append(choice);
    }
    openDialog('导入资料',stack(el('p','muted','选择资料来源，导入后请核对内容并发布。'),options));
  }
  function governanceDialog(){
    const pane=el('div','kb-governance');const config=el('div','kb-governance-config');const report=el('div','kb-governance-report');
    const message=el('p','error-text');message.setAttribute('role','alert');
    const value={scope:selected.size?'selected':'unprocessed',modelAssist:false};let job=null,timer,closed=false,limit=60,reviewFilter='all',saving=false;
    const accepted=new Set();
    const scopeField=field('处理范围',value,'scope',{options:[['all','全部知识库（'+data.documents.length+' 份）'],['filtered','当前筛选范围（'+data.documents.filter(item=>matches(item)).length+' 份）'],['selected','已勾选资料（'+selected.size+' 份）'],['unprocessed','尚未智能治理的资料']]});
    const provider=el('select');provider.setAttribute('aria-label','模型辅助');provider.append(new Option('跟随工作台与协作智能体配置','configured'),new Option('强制本地治理（本次不调用模型）','local'),new Option('默认模型改用 DeepSeek','deepseek'),new Option('默认模型改用豆包','doubao'));
    const activeFlow=el('p','muted','正在读取绑定工作流…');
    const modelField=add(el('label','field'),el('span','field-label','辅助分析方式'),provider,el('span','field-help','跟随工作台时按各成员配置调用模型；外部模型会接收资料标题和部分正文，仅返回建议。选择强制本地治理则不发送资料。'));
    const start=button('开始智能管理',()=>void launch(),'');
    config.append(el('p','kb-governance-note','加工、审核、管理三阶段在后台运行。保留原文件、当前发布状态及人工确认字段；分类调整须人工采纳。'),activeFlow,scopeField,modelField,start);
    pane.append(config,message,report);openDialog('知识库智能管理',pane);
    dialog.addEventListener('close',()=>{closed=true;clearTimeout(timer);},{once:true});
    function current(){return !closed&&dialog.open&&pane.isConnected;}
    async function refresh(){
      if(!current()||!job)return;
      try{job=await api('knowledge-governance/jobs/'+job.id);draw();if(job.state==='running')timer=setTimeout(refresh,1000);else void reload();}
      catch(reason){if(current()){message.textContent=reason.message;start.disabled=false;}}
    }
    async function launch(){
      if(job?.state==='running'||saving)return;message.textContent='';start.disabled=true;accepted.clear();limit=60;reviewFilter='all';
      const items=value.scope==='filtered'?data.documents.filter(item=>matches(item)).map(({id,kind})=>({id,kind})):value.scope==='selected'?chosen():undefined;
      try{job=await api('knowledge-governance/jobs','POST',{scope:value.scope,...(items?{items}:{}),...(provider.value?{modelProvider:provider.value}:{})});draw();void refresh();}
      catch(reason){message.textContent=reason.message;start.disabled=false;}
    }
    function draw(){
      if(!current()||!job)return;report.replaceChildren();const running=job.state==='running';start.disabled=running||saving;scopeField.inputNode.disabled=running||saving;provider.disabled=running||saving;
      const meter=el('progress','kb-governance-progress');meter.max=Math.max(1,job.total);meter.value=job.completed;meter.setAttribute('aria-label','治理任务进度');
      report.append(el('h3','',running?'智能管理进行中':'智能管理报告'),meter,el('p','muted',job.completed+' / '+job.total+' 份 · '+job.stage+(job.currentTitle?' · '+job.currentTitle:'')),job.workflow&&el('p','muted','工作流：'+job.workflow.name+' · 配置版本 '+job.workflow.revision));
      const successful=job.results.filter(r=>r.status==='processed');const failures=job.results.filter(r=>r.status==='failed');const proposals=successful.filter(r=>r.suggestedCategory&&r.suggestedCategory!==r.beforeCategory);const applicable=proposals.filter(r=>!r.applied);
      const countByStatus=job.reviewCounts||Object.fromEntries(Object.keys(reviewLabels).map(status=>[status,job.results.filter(r=>r.reviewStatus===status).length]));
      const metrics=el('div','kb-governance-metrics');
      for(const status of ['passed','advice','review','failed']){
        const control=button('',()=>{reviewFilter=reviewFilter===status?'all':status;limit=60;draw();},'kb-review-metric '+reviewClass[status]);
        control.setAttribute('aria-pressed',String(reviewFilter===status));control.setAttribute('aria-label',reviewLabels[status]+' '+(countByStatus[status]||0)+' 份，筛选资料');
        control.disabled=running||saving;control.append(el('strong','',String(countByStatus[status]||0)),el('span','',reviewLabels[status]));metrics.append(control);
      }
      report.append(metrics,el('p','muted','已加工 '+successful.length+' 份 · 分类建议 '+proposals.length+' 项（已采纳 '+proposals.filter(r=>r.applied).length+'，待采纳 '+applicable.length+'） · 人工设置保留 '+successful.filter(r=>r.protectedFields?.length).length+' 份'));
      if(job.persistenceWarning)report.append(el('p','kb-governance-warning',job.persistenceWarning));
      if(running)return;
      report.append(el('p','kb-governance-note','审核通过：无实质问题。优化建议：可选分类、归档、空白单元格等意见。待人工复核：明确的原文、表格或属性证据疑点。处理失败：原资料仍保留。分类已采纳时解除对应建议，独立问题不受影响。'));
      const categories=el('div','kb-governance-categories');categories.append(el('h4','',applicable.length?'分类变化（原分类 → 当前分类 → 建议结果）':'分类调整结果（原分类 → 已采纳后分类）'));
      const labels=[...new Set([...knowledgeCategories,...successful.map(r=>r.beforeCategory).filter(Boolean)])];
      for(const name of labels){const before=successful.filter(r=>r.beforeCategory===name).length;const current=successful.filter(r=>(r.applied?r.suggestedCategory:r.beforeCategory)===name).length;const proposed=successful.filter(r=>(r.suggestedCategory||r.beforeCategory)===name).length;if(before||current||proposed)categories.append(add(el('div','kb-governance-category-row'),el('span','',name),el('strong','',before+' → '+current+(applicable.length?' → '+proposed:''))));}report.append(categories);
      const cards=el('div','kb-governance-results');
      const count=el('span','muted',accepted.size+' 项分类建议已勾选');
      const apply=button('采纳所选分类',()=>void applySelection(),'');apply.disabled=saving||!accepted.size;
      function sync(){count.textContent=accepted.size+' 项分类建议已勾选';apply.disabled=saving||!accepted.size;}
      const all=button('全选待采纳建议',()=>{for(const result of applicable)accepted.add(key(result));draw();},'secondary small');all.disabled=saving||!applicable.length;
      const none=button('取消选择',()=>{accepted.clear();draw();},'subtle small');none.disabled=saving||!accepted.size;
      if(applicable.length)report.append(add(el('div','actions'),all,none,count,apply));
      const reviewSelect=el('select');reviewSelect.setAttribute('aria-label','筛选审核状态');reviewSelect.append(new Option('全部审核状态（'+job.results.length+'）','all'),...Object.entries(reviewLabels).map(([status,label])=>new Option(label+'（'+(countByStatus[status]||0)+'）',status)));reviewSelect.value=reviewFilter;reviewSelect.disabled=saving;reviewSelect.addEventListener('change',()=>{reviewFilter=reviewSelect.value;limit=60;draw();});
      const filtered=job.results.filter(r=>reviewFilter==='all'||r.reviewStatus===reviewFilter);
      const sorted=filtered.slice().sort((a,b)=>(reviewOrder[a.reviewStatus]??4)-(reviewOrder[b.reviewStatus]??4)||Number(!b.applied&&b.suggestedCategory!==b.beforeCategory)-Number(!a.applied&&a.suggestedCategory!==a.beforeCategory));
      report.append(add(el('div','kb-governance-filter'),reviewSelect,el('span','muted','显示 '+filtered.length+' 份')));
      if(!sorted.length)cards.append(el('p','muted','此状态下暂无资料。'));
      for(const item of sorted.slice(0,limit)){
        const card=el('article','kb-governance-item');const top=el('div','kb-governance-item-head');
        const suggestion=item.status==='processed'&&item.suggestedCategory&&item.suggestedCategory!==item.beforeCategory;
        if(suggestion&&!item.applied){const check=el('input');check.type='checkbox';check.checked=accepted.has(key(item));check.disabled=saving;check.setAttribute('aria-label','采纳 '+item.title+' 的分类建议');check.addEventListener('change',()=>{if(check.checked)accepted.add(key(item));else accepted.delete(key(item));sync();});top.append(check);}
        top.append(el('strong','',item.title),el('span','kb-governance-badge '+reviewClass[item.reviewStatus],reviewLabels[item.reviewStatus]));card.append(top);
        if(item.status==='failed'){card.append(el('p','error-text',item.error));cards.append(card);continue;}
        card.append(el('p','',item.beforeCategory+(suggestion?' → '+item.suggestedCategory:'')+(item.applied?'（人工已采纳）':suggestion?'（待人工确认）':'')),el('p','muted',item.reason||''),el('p','muted','知识片段 '+item.chunksBefore+' → '+item.chunksAfter+'；有效期 '+(item.validTo||'长期有效')+'；'+(item.enabled?'保持发布':'保持原状态')+'；保护 '+(item.protectedFields?.length||0)+' 个管理字段'));
        if(item.previewLayout)card.append(el('p','muted','独立预览排版：'+item.previewLayout.pages+' 页，原表几何还原 '+item.previewLayout.nativePages+' 页，结构化表格 '+item.previewLayout.tables+' 个，待核对表格 '+item.previewLayout.uncertainTables+' 个。'));
        if(item.layoutArtifactsRemoved||item.layoutLinesJoined)card.append(el('p','muted','版面整理：移除 '+(item.layoutArtifactsRemoved||0)+' 项确认的页码、标题或图片占位噪声，拼接 '+(item.layoutLinesJoined||0)+' 处断行。'));
        if(item.duplicateOf)card.append(el('p','muted','归档优化：疑似重复资料 '+item.duplicateOf+'（未自动删除）'));
        for(const suggestion of item.metadataSuggestions||[]){const label={educationLevels:'培养层次',validFrom:'生效日期',validTo:'失效日期'}[suggestion.field]||suggestion.field;const proposed=Array.isArray(suggestion.value)?suggestion.value.map(value=>educationLabels[value]||value).join('、'):suggestion.value;card.append(el('p','kb-governance-warning',label+'建议：'+proposed+' · '+(suggestion.protected?'人工设置已保留':'待人工核实')+'（不自动修改）'));}
        for(const issue of item.issues||[])card.append(el('p',issue.code==='table-empty-cell'?'muted':'kb-governance-warning',(issue.page?'第 '+issue.page+' 页 · ':'')+issue.message));
        for(const note of item.modelNotes||[])if(note.reviewSeverity==='review'&&note.reviewEvidence)card.append(el('p','kb-governance-warning','模型证据：'+note.review+' · 原文：「'+note.reviewEvidence+'」'));
        if(item.modelNote)card.append(el('p','muted',(item.applied?'已采纳分类 · 原始模型备注：':'模型备注：')+item.modelNote));
        if(item.workflow?.trace?.length){const trace=el('details');trace.append(el('summary','','查看协作智能体执行记录'));for(const step of item.workflow.trace)trace.append(el('p','muted',step.name+' · '+(step.status==='skipped'?'条件未命中':step.modelStatus==='completed'?'模型分析已完成':step.modelStatus==='failed'?'模型分析失败，保留本地结果':step.modelStatus==='unconfigured'?'模型未配置，保留本地结果':'本地节点执行完成')));card.append(trace);}cards.append(card);
      }
      if(sorted.length>limit)cards.append(button('显示更多（剩余 '+(sorted.length-limit)+' 份）',()=>{limit+=60;draw();},'secondary'));
      report.append(cards);
      async function applySelection(){
        if(!accepted.size||saving)return;
        if(!confirm('确认采纳 '+accepted.size+' 项分类建议？仅修改所选资料分类，其余人工设置保持不变。'))return;
        saving=true;start.disabled=true;apply.disabled=true;apply.textContent='正在保存分类…';message.textContent='';try{const result=await api('knowledge-governance/jobs/'+job.id+'/apply','POST',{items:applicable.filter(item=>accepted.has(key(item))).map(({id,kind})=>({id,kind}))});job=result.job;accepted.clear();await reload();saving=false;draw();toast('采纳 '+result.applied+' 项，跳过 '+result.skipped+' 项。',Boolean(result.skipped));}
        catch(reason){saving=false;draw();message.textContent=reason.message;}
      }
    }
    start.disabled=true;
    void Promise.all([api('knowledge-governance/jobs'),api('governance-config')]).then(([latest,settings])=>{if(!current())return;const flow=settings.workflows.find(item=>item.id===settings.settings.workflowId);activeFlow.textContent='当前绑定：'+(flow?.name||'未绑定')+' · 配置版本 '+settings.revision;job=latest;start.disabled=false;if(job){draw();if(job.state==='running')void refresh();}}).catch(reason=>{if(current()){message.textContent=reason.message;start.disabled=false;}});
  }
  function render() {
    if(disposed)return;
    const active=document.activeElement;
    const searchFocused=active?.classList.contains('kb-manager-search');
    const cursor=searchFocused?active.selectionStart:null;
    content.replaceChildren();
    const header=el('div','section-heading kb-manager-heading'),actions=el('div','actions');
    header.append(add(el('div'),el('h1','','知识库'),el('p','','按文件夹、业务分类和校级、院级、专业范围管理资料。')));
    for(const [label,callback,style] of [
      ['新增文字',()=>editKnowledge(),'secondary'],['导入资料',importDialog,''],['智能管理',governanceDialog,'secondary'],
      ['刷新数据',()=>void reload(),'subtle'],
    ]){const control=button(label,callback,style);control.disabled=busy;actions.append(control);}
    header.append(actions);content.append(header);
    const layout=el('div','kb-manager-layout');
    layout.append(folderPanel());
    const main=el('div','kb-manager-main');
    const scope=el('div','kb-scope-tabs');
    for(const [id,label] of [['','全部范围'],...Object.entries(levels)]){
      const count=data.documents.filter(item=>matches(item,'level')&&(!id||level(item)===id)).length;
      const tab=button('',()=>changeFilter('level',id),'kb-scope-tab');
      tab.setAttribute('aria-pressed',String(filters.level===id));tab.disabled=busy;
      tab.append(el('span','',label),el('strong','',String(count)));scope.append(tab);
    }
    main.append(scope);
    const search=el('input','kb-manager-search');
    search.type='search';search.placeholder='搜索资料名称、分类或来源';search.value=filters.query;
    search.setAttribute('aria-label','搜索知识库资料');search.disabled=busy;
    search.addEventListener('input',()=>changeFilter('query',search.value));
    const categoryNames=knowledgeCategories;
    const changed=(name)=>value=>changeFilter(name,value);
    const filterFields=el('div','kb-manager-filters');
    const colleges=[...new Set(data.documents.map(item=>item.college).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    const majors=[...new Set(data.documents.filter(item=>!filters.college||item.college===filters.college).map(item=>item.major).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    filterFields.append(
      field('培养层次标签',filters,'education',{options:[['','全部资料'],['unrestricted','未限定培养层次'],...Object.entries(educationLabels)],change:changed('education')}),
      field('业务分类',filters,'category',{options:[['','全部分类'],...categoryNames],change:changed('category')}),
      field('发布状态',filters,'status',{options:[['','全部状态'],['published','已发布'],['draft','待发布'],['processing','处理中'],['failed','处理失败']],change:changed('status')}),
      field('有效期状态',filters,'validity',{options:[['','全部有效期'],['current','生效中'],['expired','已失效'],['permanent','长期有效'],['upcoming','未生效']],change:changed('validity')}),
      field('学院 / 学部',filters,'college',{options:[['','全部学院'],...colleges],change:changed('college')}),
      field('专业',filters,'major',{options:[['','全部专业'],...majors],change:changed('major')})
    );
    for(const control of filterFields.querySelectorAll('select'))control.disabled=busy;
    const reset=button('清除筛选',()=>{
      Object.assign(filters,{folder:'all',level:'',education:'',query:'',category:'',status:'',validity:'',college:'',major:'',review:''});
      selected.clear();pageIndex=0;batchResult=null;render();
    },'subtle small');
    reset.disabled=busy;
    main.append(search,filterFields,reset);
    const items=data.documents.filter(item=>matches(item));
    main.append(add(el('div','kb-current-location'),el('strong','',filters.folder==='all'?'全部资料':filters.folder==='none'?'未归档':folderPath(filters.folder)),
      el('span','muted',data.connection.online===false?'本地知识库暂不可用':'筛选结果 '+items.length+' 条')));
    main.append(selectionToolbar(items));
    if(batchResult)main.append(renderResult());
    main.append(renderTable(items));
    layout.append(main);content.append(layout);
    if(searchFocused){search.focus();search.setSelectionRange(cursor,cursor);}
  }
  function currentFolder() {
    return data.folders.some(folder=>folder.id===filters.folder)?filters.folder:'';
  }
  async function reload() {
    clearTimeout(pollTimer);
    const version=++requestVersion;
    try {
      const incoming=await api('knowledge-management?compact=1');
      if(disposed||version!==requestVersion)return;
      data=incoming;
      descendantCache.clear();
      ui.onData?.(data);
      error.textContent='';
      if(!['all','none'].includes(filters.folder)&&!data.folders.some(folder=>folder.id===filters.folder))filters.folder='all';
      const visible=new Set(data.documents.filter(item=>matches(item)).map(key));
      for(const id of selected)if(!visible.has(id))selected.delete(id);
      render();
      if(data.documents.some(item=>processing(item)==='processing'))pollTimer=setTimeout(()=>{if(root.isConnected&&!disposed)void reload();},5000);
    } catch(reason){
      if(disposed||version!==requestVersion)return;
      error.textContent=reason.message;
      if(!data.documents.length)content.replaceChildren(el('p','muted','资料加载失败。'),button('重新加载',()=>void reload(),'secondary'));
    }
  }
  content.append(el('p','muted','正在加载知识库…'));
  void reload();
  return {reload,get folderId(){return currentFolder();},dispose(){disposed=true;clearTimeout(pollTimer);requestVersion++;}};
}
