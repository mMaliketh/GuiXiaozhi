export function openWebsiteImport(ui) {
  const {api,el,add,button,stack,grid,field,knowledgeScopeFields,blankKnowledge,categoryNames,
    validityFields,openDialog,dialog,onImported} = ui;
  const options = {url:'',scope:'site',depth:3,maxPages:150};
  const metadata = {...blankKnowledge(),category:"__auto__",enabled:false};
  const selected = new Set();
  const root = el('div','website-import');
  const error = el('p','error-text');
  error.setAttribute('role','alert');
  const results = el('section','website-results');
  results.setAttribute('aria-live','polite');
  const config = el('form');
  const start = button('开始扫描',null,'','submit');
  const settings = stack(
    field('网站首页或栏目网址',options,'url',{type:'url',required:true,maxLength:1000,placeholder:'https://foaie.ccnu.edu.cn/'}),
    grid(field('扫描范围',options,'scope',{options:[['site','整个站点'],['section','当前栏目（跳过全站导航）']]}),
      field('链接跳转层级',options,'depth',{type:'number',min:1,max:6,required:true})),
    field('最多读取网页数',options,'maxPages',{type:'number',min:1,max:1000,required:true,
      help:'沿栏目和分页发现文章，只展示已读取的正文页。可提高上限以读取更多文章。'})
  );
  const configDetails = el('details','website-config');
  configDetails.open=true;
  configDetails.append(el('summary','','扫描设置'),settings,start);
  config.append(configDetails);
  root.append(config,error,results);
  let job, timer, query='', disposed=false, pageIndex=0;
  let controlsLocked = false;
  let lastState;
  const metadataFields = stack(
    field('资料分类',metadata,'category',{options:[['__auto__','智能识别（可人工修改）'],...categoryNames]}),ui.folderField?.(metadata),knowledgeScopeFields(metadata,{requireSelection:true}),
    validityFields(metadata)
  );
  const editable = entry => entry.status === 'ready';
  const statusNames = {
    ready:'正文已读取',
  };
  const importNames = {existing:'已在知识库',importing:'正在处理',success:'入库成功 · 待发布',skipped:'已跳过重复资料',failed:'入库失败'};

  function remember(id) {
    try { if (id) sessionStorage.setItem('knowledge-website-job',id); else sessionStorage.removeItem('knowledge-website-job'); }
    catch {}
  }
  function lockConfig(locked) {
    for (const control of config.elements) control.disabled = locked;
    start.textContent = locked ? job?.state === 'importing' ? '正在入库…' : '正在扫描…' : job ? '重新扫描' : '开始扫描';
  }
  async function update() {
    clearTimeout(timer);
    if (disposed || !job) return;
    try {
      job = await api('file-knowledge/websites/'+job.id);
      render();
      if (['scanning','importing'].includes(job.state)) timer = setTimeout(update,1200);
    } catch (reason) {
      error.textContent = reason.message;
      results.append(button('重新获取进度',update,'secondary'));
      lockConfig(false);
      if (/失效/.test(reason.message)) { remember(); job=null; }
    }
  }
  async function act(work) {
    if (controlsLocked) return;
    controlsLocked = true;
    error.textContent = '';
    try { await work(); }
    catch (reason) { error.textContent = reason.message; }
    finally { controlsLocked = false; }
  }
  async function importIds(ids) {
    if (!ids.length) {error.textContent='请先勾选要导入的资料。';return;}
    if (!root.querySelector('.website-metadata').reportValidity()) return;
    await act(async () => {
      job = await api('file-knowledge/websites/'+job.id+'/import','POST',{ids,metadata});
      render();
      void update();
    });
  }
  function render() {
    if (disposed || !job) return;
    const busy = ['scanning','importing'].includes(job.state);
    lockConfig(busy);
    configDetails.querySelector('summary').textContent='扫描设置 · '+job.options.url;
    const oldScroll = results.querySelector('.website-table-wrap')?.scrollTop || 0;
    const incoming = job.state;
    if (lastState === 'importing' && incoming === 'done') onImported();
    lastState = incoming;
    results.replaceChildren();
    const failures = job.failures || [];
    const readingFailures = failures.length;
    const visibleIds = new Set(job.items.map(entry=>entry.id));
    for (const id of selected) if (!visibleIds.has(id)) selected.delete(id);
    const heading = el('h3','',job.state==='scanning'?'正在扫描网站':job.state==='importing'?'正在批量入库':job.state==='done'?'入库结果':'预览并选择资料');
    results.append(heading);
    const progress = el('progress','website-progress');
    progress.max = job.state==='importing' ? Math.max(1,job.total) : job.options.maxPages;
    progress.value = job.state==='scanning' ? job.processed : job.state==='importing' ? job.completed : progress.max;
    progress.setAttribute('aria-label',job.state==='importing'?'批量入库进度':'网站扫描进度');
    const message = job.state==='importing'
      ? '已处理 '+job.completed+' / '+job.total+' 条，正在下载、解析并建立检索。'
      : '已扫描 '+job.processed+' 页，找到 '+job.discovered+' 篇正文，读取失败 '+readingFailures+' 页。';
    results.append(el('p','muted',message),progress);
    results.append(el('p','website-hint','这里只展示正文页。栏目和分页用于寻找文章，附件链接自动跳过。'));
    if (job.limitReached) results.append(el('p','website-hint','已达到扫描上限，可提高数量重新扫描以读取更多正文页。'));
    if (failures.length) {
      const details = el('details');
      details.append(el('summary','','读取失败的页面（'+failures.length+'）'));
      for (const failure of failures) {
        const row=el('p');
        const source=el('a','',failure.title || failure.source);
        source.href=failure.source;source.target='_blank';source.rel='noopener noreferrer';
        row.append(source,el('small','website-item-error',failure.error));
        details.append(row);
      }
      results.append(details);
    }
    if (job.error) results.append(el('p','error-text',job.error));
    if (job.state==='ready' && !job.discovered && failures.length) results.append(el('p','error-text',
      '没有读到可导入的网页。请展开上方失败记录核对网址；如果网站限制外部访问，可下载资料后使用“上传文件”。'));
    if (job.summary) results.append(el('p','website-summary',
      '本批成功 '+job.summary.success+' 条，跳过 '+job.summary.skipped+' 条，失败 '+job.summary.failed+' 条。成功资料已完成解析，可到知识库列表核对并发布。'));
    const search = el('input');
    search.type='search';search.placeholder='搜索标题、栏目或网址';search.value=query;
    search.disabled=busy;
    search.setAttribute('aria-label','筛选扫描结果');
    const toolbar = el('div','website-selection');
    const count = el('span','muted');
    const importButton = button('导入所选资料',()=>void importIds([...selected]));
    const tableWrap = el('div','website-table-wrap');
    const pagination = el('div','website-selection');
    const renderRows = () => {
      const matches = job.items.filter(entry=>[entry.title,entry.section,entry.source].join(' ').toLowerCase().includes(query.toLowerCase()));
      const pages = Math.max(1,Math.ceil(matches.length/100));
      pageIndex = Math.min(pageIndex,pages-1);
      const table = el('table','website-table');
      const head = el('tr');
      for (const label of ['选择','正文 / 原文','所属栏目','读取与入库状态']) head.append(el('th','',label));
      table.append(add(el('thead'),head));
      const body = el('tbody');
      for (const entry of matches.slice(pageIndex*100,(pageIndex+1)*100)) {
        const row = el('tr');
        const check = el('input');
        check.type='checkbox';check.checked=selected.has(entry.id);check.disabled=busy || !editable(entry);
        check.setAttribute('aria-label','选择 '+entry.title);
        check.addEventListener('change',()=>{if(check.checked)selected.add(entry.id);else selected.delete(entry.id);updateCount();});
        const title = el('a','',entry.title || entry.source);
        title.href=entry.source;title.target='_blank';title.rel='noopener noreferrer';
        const description = el('div','website-page');
        description.append(title,el('small','',entry.source));
        if (entry.preview) {
          const preview = el('details','website-preview');
          preview.append(el('summary','','预览正文'),el('p','',entry.preview));
          description.append(preview);
        }
        const status = el('div');
        status.append(el('span',entry.importStatus==='failed'||entry.status==='failed'?'error-text':'',importNames[entry.importStatus]||statusNames[entry.status]||entry.status));
        if (entry.error) status.append(el('small','website-item-error',entry.error));
        for (const value of [check,description,el('span','',entry.section),status]) row.append(add(el('td'),value));
        body.append(row);
      }
      table.append(body);
      tableWrap.replaceChildren(table);
      if (!matches.length) tableWrap.append(el('p','muted','没有符合条件的扫描结果。'));
      const previous = button('上一页',()=>{pageIndex--;renderRows();tableWrap.scrollTop=0;},'secondary small');
      const next = button('下一页',()=>{pageIndex++;renderRows();tableWrap.scrollTop=0;},'secondary small');
      previous.disabled=pageIndex===0;next.disabled=pageIndex===pages-1;
      pagination.replaceChildren(previous,el('span','muted','第 '+(pageIndex+1)+' / '+pages+' 页，共 '+matches.length+' 条'),next);
      pagination.hidden=pages===1;
    };
    const updateCount = () => {
      count.textContent='已选 '+selected.size+' 条';
      importButton.disabled=busy || !selected.size;
    };
    const selectAll = button('全选当前结果',()=>{
      for (const entry of job.items) if(editable(entry)&&[entry.title,entry.section,entry.source].join(' ').toLowerCase().includes(query.toLowerCase()))selected.add(entry.id);
      renderRows();updateCount();
    },'secondary small');
    const clear = button('取消选择',()=>{selected.clear();renderRows();updateCount();},'subtle small');
    selectAll.disabled=busy;clear.disabled=busy;
    toolbar.append(selectAll,clear,count);
    if (readingFailures) {
      const retry = button('重试读取失败页',()=>void act(async()=>{
        job=await api('file-knowledge/websites/'+job.id+'/retry','POST',{});render();void update();
      }),'secondary small');
      retry.disabled=busy;toolbar.append(retry);
    }
    const importFailures = job.items.filter(entry=>entry.importStatus==='failed');
    if (importFailures.length) {
      const retry = button('重试入库失败项',()=>void importIds(importFailures.map(entry=>entry.id)),'secondary small');
      retry.disabled=busy;toolbar.append(retry);
    }
    search.addEventListener('input',()=>{query=search.value;pageIndex=0;renderRows();});
    results.append(search,toolbar,tableWrap,pagination);
    const metadataForm = el('form','website-metadata');
    metadataForm.addEventListener('submit',event=>event.preventDefault());
    const details = el('details');
    details.open=true;details.append(el('summary','','统一设置分类、适用范围和有效期'),metadataFields);
    metadataForm.append(details,importButton);
    for (const control of metadataForm.elements) control.disabled=busy;
    results.append(metadataForm);
    updateCount();renderRows();
    tableWrap.scrollTop=oldScroll;
  }
  config.addEventListener('submit',event=>{
    event.preventDefault();
    void act(async()=>{
      lockConfig(true);
      results.replaceChildren(el('p','website-hint','正在创建扫描任务…'));
      try {
        job=await api('file-knowledge/websites','POST',options);
        selected.clear();remember(job.id);configDetails.open=false;render();void update();
      } catch (reason) {
        results.replaceChildren();
        throw reason;
      } finally {lockConfig(['scanning','importing'].includes(job?.state));}
    });
  });
  openDialog('网站批量导入',root);
  dialog.classList.add('website-import-dialog');
  dialog.addEventListener('close',()=>{disposed=true;clearTimeout(timer);dialog.classList.remove('website-import-dialog');},{once:true});
  try {
    const id = sessionStorage.getItem('knowledge-website-job');
    if(id){job={id};void update();}
  } catch {}
}
