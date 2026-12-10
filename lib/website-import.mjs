import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {HttpError} from './agents.mjs';
import {validateKnowledge} from './workspace.mjs';
import {canonicalKnowledgeUrl, extractKnowledgePage, openKnowledgeDom, readWebResource} from './knowledge-links.mjs';

const supportedFiles = new Set(['pdf','docx','xlsx','pptx','txt','md','csv','png','jpg','jpeg','tif','tiff']);
const attachmentTypes = /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|png|jpe?g|tiff?)(?:$|[?#])/i;
const pageTypes = /\.(?:htm|html|shtml|php|aspx?|jsp|vsb)$/i;
const paginationText = /^(?:首页|尾页|末页|上一页|下一页|下页|上页|前页|后页|\d+|[<>«»‹›]+)$/;
const text = value => String(value || '').replace(/\s+/g, ' ').trim();

export function attachmentExtension(value, title='') {
  const url = new URL(value);
  const match = (url.pathname + '?' + url.searchParams.toString()).match(attachmentTypes);
  if (match) return match[1].toLowerCase();
  const named = title.match(/\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|png|jpe?g|tiff?)(?:$|[\s（）()?#])/i);
  if (named) return named[1].toLowerCase();
  const extension = (url.searchParams.get('e') || '').replace(/^\./,'').toLowerCase();
  return supportedFiles.has(extension) ? extension : '';
}

function isAttachmentLink(value, title='') {
  const url = new URL(value);
  return Boolean(attachmentExtension(value,title) ||
    /\/(?:download|downloadfile|attachment)(?:\.(?:jsp|php|aspx?|ashx))?(?:\/|$)/i.test(url.pathname) ||
    /(?:^|[?&])urltype=news\.DownloadAttachUrl(?:&|$)/i.test(url.search));
}

function numeric(value, fallback, maximum, label) {
  const number = Number(value ?? fallback);
  if (!Number.isInteger(number) || number < 1 || number > maximum) throw new HttpError(400, label + '须为 1 至 ' + maximum + ' 的整数。');
  return number;
}

export function inspectWebsitePage(resource) {
  const dom = openKnowledgeDom(resource.bytes, resource.url, resource.contentType);
  try {
    const doc = dom.window.document;
    const title = text(doc.querySelector('title')?.textContent || resource.url.pathname).slice(0,160);
    const content = doc.querySelector('#vsb_content, #vsb_content_2, #js_content, article, main, [role=main]');
    const breadcrumb = [...doc.querySelectorAll('.righttop .dq')].map(node=>text(node.textContent)).filter(label=>label!=='首页');
    const section = (breadcrumb.join(' / ') || text(doc.querySelector('.breadcrumb, .position, .location, .bread, .wz, .ny_nav h2')?.textContent)).slice(0,160);
    const links = [];
    for (const anchor of doc.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href')?.trim();
      if (!href || /^(?:#|javascript:|mailto:|tel:|data:)/i.test(href)) continue;
      let url;
      try { url = new URL(href, resource.url); }
      catch { continue; }
      const label = text(anchor.textContent || anchor.title || anchor.querySelector('img')?.alt);
      const global = Boolean(anchor.closest('header, nav, footer, .header, .footer, .nav, .navbar, .menu, .head, .subNav, .dl-menu, .dl-submenu'));
      const pager = anchor.closest('.p_pages, .pagination, .pages, .pagebar');
      const pagination = (!global || pager) && (anchor.rel === 'next' || paginationText.test(label) ||
        /(?:^|[?&])(?:page|pageno|pagenum|pagenumber)=\d+/i.test(url.search));
      links.push({url:url.href, title:label.slice(0,160), pagination, global,
        inContent:Boolean(content?.contains(anchor))});
    }
    const body = (content || doc.body).cloneNode(true);
    for (const node of body.querySelectorAll('script, style, noscript, header, nav, footer, .header, .footer, .nav, .navbar, .menu, .head, .subNav, .dl-menu')) node.remove();
    const bodyLinks = [...body.querySelectorAll('a[href]')];
    const linkLength = bodyLinks.reduce((sum,node)=>sum+text(node.textContent).length,0);
    const list = !body.querySelector('table') && (
      bodyLinks.length >= 1 && linkLength/Math.max(1,text(body.textContent).length) > 0.9 ||
      bodyLinks.length >= 4 && linkLength/Math.max(1,text(body.textContent).length) > 0.7 ||
      !content && links.filter(link => /\/info\/\d+\/\d+\.htm/.test(link.url)).length >= 3
    );
    let article;
    try { if (!list) article = extractKnowledgePage(resource.bytes, resource.url, resource.contentType); }
    catch (error) {
      if (!links.length) throw error;
    }
    return {title, section, links, list:list || !article, article};
  } finally {
    dom.window.close();
  }
}

export function createWebsiteImporter(fileKnowledge, {readResource=readWebResource, pause=250} = {}) {
  const jobs = new Map();
  function get(id) {
    const job = jobs.get(id);
    if (!job) throw new HttpError(404, '扫描记录已失效，请重新发起扫描。');
    job.touched = Date.now();
    return job;
  }
  function snapshot(job) {
    const items = job.entries.filter(entry=>entry.status==='ready');
    return {
      id:job.id, state:job.state, error:job.error, options:job.options,
      processed:job.processed, discovered:items.length, limitReached:job.limitReached,
      items:items.map(({html,...entry}) => entry),
      failures:job.entries.filter(entry=>entry.status==='failed').map(({id,title,source,error})=>({id,title,source,error})),
      summary:job.summary, total:job.total, completed:job.completed,
    };
  }
  function existingSources() {
    const result = new Set();
    for (const doc of fileKnowledge.list().documents) {
      try { if (doc.processing.run !== 'FAIL') result.add(canonicalKnowledgeUrl(doc.source)); }
      catch {}
    }
    return result;
  }
  function add(job, value, title, depth, section, parent) {
    let source;
    try { source = canonicalKnowledgeUrl(value); }
    catch { return; }
    const url = new URL(source);
    if (url.hostname !== job.hostname || job.seen.has(source)) return;
    if (isAttachmentLink(source,title)) { job.seen.add(source); return; }
    const suffix = url.pathname.split('/').pop();
    if (suffix.includes('.') && !pageTypes.test(suffix)) return;
    if (job.entries.length >= Math.min(5000,job.options.maxPages*40)) { job.limitReached = true; return; }
    const entry = {
      id:randomUUID(), source, title:title || url.pathname, section:section || '入口页面',
      depth, parent, type:'网页', status:'pending', error:'',
    };
    if (job.existing.has(source)) entry.importStatus = 'existing';
    job.seen.add(source);
    job.entries.push(entry);
    job.queue.push(entry);
    return entry;
  }
  async function scanEntry(job, entry) {
      entry.status = 'reading';
      try {
        const resource = await readResource(entry.source, {hostname:job.hostname, allowAttachment:false, referer:entry.parent});
        const finalUrl = canonicalKnowledgeUrl(resource.url.href);
        if (finalUrl !== entry.source && job.seen.has(finalUrl)) {
          entry.status = 'duplicate';
          entry.error = '跳转后与已发现页面重复。';
          return;
        }
        job.seen.add(finalUrl);
        entry.source = finalUrl;
        if (!resource.html) {
          entry.status = 'excluded';
          return;
        }
        const page = inspectWebsitePage(resource);
        entry.title = page.article?.title || page.title;
        entry.section = page.section || entry.section;
        entry.status = page.list ? 'list' : 'ready';
        if (!page.list) entry.preview = page.article.text.slice(0,1600);
        // Keep preview data bounded. Articles beyond the cache budget are read again on import.
        if (!page.list && job.cachedBytes + page.article.html.length < 20*1024*1024) {
          entry.html = page.article.html;
          job.cachedBytes += entry.html.length;
        }
        for (const link of page.links) {
          if (isAttachmentLink(link.url,link.title)) continue;
          const depth = link.pagination ? entry.depth : entry.depth + 1;
          if (depth > job.options.depth) continue;
          if (job.options.scope === 'section' && entry.depth > 0 && link.global && !link.pagination) continue;
          if (job.options.scope === 'section' && entry.depth === 0 && link.global && !link.inContent && !link.pagination) continue;
          add(job, link.url, link.title, depth,
            page.list && !link.pagination ? page.title : entry.section, entry.source);
        }
      } catch (error) {
        entry.status = error.resourceType === 'non-html' ? 'excluded' : 'failed';
        entry.error = error.message || '读取失败，请重试。';
      } finally {
        job.processed++;
        if (pause) await delay(pause);
      }
  }
  async function scan(job) {
    job.state = 'scanning';
    while (job.queue.length && job.processed < job.options.maxPages) {
      job.queue.sort((a,b) => a.depth-b.depth);
      const batch = job.queue.splice(0, Math.min(4, job.options.maxPages-job.processed));
      await Promise.all(batch.map(entry => scanEntry(job,entry)));
    }
    if (job.queue.length) job.limitReached = true;
    job.state = 'ready';
  }
  async function importEntries(job, selected, metadata) {
    job.state = 'importing';
    job.total = selected.length;
    job.completed = 0;
    job.summary = {success:0, skipped:0, failed:0};
    for (const entry of selected) {
      entry.importStatus = 'importing';
      entry.error = '';
      try {
        const existing = existingSources();
        if (existing.has(entry.source)) {
          entry.importStatus = 'skipped';
          job.summary.skipped++;
          continue;
        }
        let html = entry.html;
        if (!html) {
          const resource = await readResource(entry.source, {hostname:job.hostname, allowAttachment:false, referer:entry.parent});
          entry.source = canonicalKnowledgeUrl(resource.url.href);
          if (!resource.html) {
            entry.status='excluded';entry.importStatus='skipped';job.summary.skipped++;continue;
          }
          if (resource.html) {
            const page = inspectWebsitePage(resource);
            if (page.list) {
              entry.status = 'list';
              entry.importStatus = 'skipped';
              entry.error = '栏目列表仅用于发现文章，已跳过入库。';
              job.summary.skipped++;
              continue;
            }
            const article = page.article;
            html = article.html;
            entry.title = article.title;
            entry.status = 'ready';
            entry.preview = article.text.slice(0,1600);
          }
        }
        const file = new File([html], '网页资料.html', {type:'text/html'});
        const result = await fileKnowledge.importWebsite(file,{...metadata,title:entry.title.slice(0,160),source:entry.source});
        entry.documentId = result.document.id;
        entry.importStatus = result.skipped ? 'skipped' : 'success';
        job.summary[result.skipped ? 'skipped' : 'success']++;
      } catch (error) {
        if (error.resourceType === 'non-html') {
          entry.status='excluded';entry.importStatus='skipped';job.summary.skipped++;
        } else {
          entry.importStatus = 'failed';
          entry.error = error.message || '入库失败，请重试。';
          job.summary.failed++;
        }
      } finally {
        job.completed++;
      }
    }
    job.state = 'done';
  }
  return {
    start(input) {
      if ([...jobs.values()].some(job => ['scanning','importing'].includes(job.state))) throw new HttpError(409, '已有网站任务正在处理，请等待完成。');
      const source = canonicalKnowledgeUrl(input?.url);
      const options = {
        url:source, scope:input.scope || 'site',
        depth:numeric(input.depth,3,6,'扫描层级'),
        maxPages:numeric(input.maxPages,150,1000,'扫描页数上限'),
      };
      if (!['site','section'].includes(options.scope)) throw new HttpError(400, '请选择有效的扫描范围。');
      for (const [id,job] of jobs) if (Date.now()-job.touched > 2*3600000) jobs.delete(id);
      if (jobs.size >= 4) jobs.delete(jobs.keys().next().value);
      const job = {id:randomUUID(), state:'scanning', options, hostname:new URL(source).hostname,
        entries:[], queue:[], seen:new Set(), existing:existingSources(), processed:0,
        limitReached:false, cachedBytes:0, touched:Date.now()};
      jobs.set(job.id, job);
      add(job,source,'',0,'入口页面','');
      void scan(job).catch(error => {job.error = error.message; job.state = 'error';});
      return snapshot(job);
    },
    status(id) { return snapshot(get(id)); },
    import(id,input) {
      const job = get(id);
      if (['scanning','importing'].includes(job.state)) throw new HttpError(409, '请等待当前任务完成。');
      if (!Array.isArray(input?.ids) || !input.ids.length || input.ids.length > 5000) throw new HttpError(400, '请选择 1 至 5000 条资料。');
      const selected = input.ids.map(id => job.entries.find(entry => entry.id === id));
      if (selected.some(entry => !entry) || new Set(input.ids).size !== selected.length) throw new HttpError(400, '选择的页面无效，请刷新后重试。');
      if (selected.some(entry => entry.status !== 'ready')) throw new HttpError(400, '请选择已读取的正文页面。');
      const metadata = {...validateKnowledge({...input.metadata,title:'网站资料',content:'网站资料',source:job.options.url,enabled:false}),autoCategory:input.metadata?.autoCategory===true||input.metadata?.category==='__auto__'};
      void importEntries(job,selected,metadata).catch(error => {job.error = error.message; job.state = 'error';});
      return snapshot(job);
    },
    retry(id) {
      const job = get(id);
      if (['scanning','importing'].includes(job.state)) throw new HttpError(409, '请等待当前任务完成。');
      const failed = job.entries.filter(entry => entry.status === 'failed');
      for (const entry of failed) { entry.status = 'pending'; entry.error = ''; }
      job.queue = failed;
      job.processed = 0;
      void scan(job).catch(error => {job.error=error.message; job.state='error';});
      return snapshot(job);
    },
  };
}
