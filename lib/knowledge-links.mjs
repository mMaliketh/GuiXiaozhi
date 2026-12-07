import {randomUUID} from 'node:crypto';
import {lookup} from 'node:dns/promises';
import {request as requestHttp} from 'node:http';
import {request as requestHttps} from 'node:https';
import {isIP} from 'node:net';
import {Readability} from '@mozilla/readability';
import ipaddr from 'ipaddr.js';
import {JSDOM} from 'jsdom';
import createPurifier from '../public/vendor/purify.es.mjs';
import {field, HttpError} from './agents.mjs';

const maximumBytes = 2 * 1024 * 1024;
const previewLifetime = 15 * 60_000;
const wechatHost = 'mp.weixin.qq.com';
const tagNames = [
  'article', 'section', 'div', 'span', 'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'em', 'b', 'i', 'u', 'sup', 'sub', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'blockquote', 'figure', 'figcaption', 'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'pre', 'code', 'a',
];

export function publicUrl(value) {
  let url;
  try { url = new URL(value); }
  catch { throw new HttpError(400, '请输入完整的公开网页链接。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new HttpError(400, '请使用标准 HTTP 或 HTTPS 的公开网页链接。');
  }
  url.hash = '';
  if (url.href.length > 1000) throw new HttpError(400, '网页链接过长。');
  if (url.hostname === wechatHost && /captcha|verify/i.test(url.pathname)) {
    throw new HttpError(422, '微信要求安全验证，暂时无法直接读取这篇文章。可打开原文，另存为文件后上传。');
  }
  if (url.hostname === wechatHost && !/^\/s(?:\/[^/]+)?\/?$/.test(url.pathname)) {
    throw new HttpError(400, '请打开公众号的单篇文章，再复制该文章的链接。');
  }
  return url;
}

export function isPublicAddress(value) {
  const address = ipaddr.parse(value);
  if (address.range() !== 'unicast') return false;
  if (address.kind() === 'ipv4') return true;
  return address.match(ipaddr.parse('2000::'), 3) &&
    !address.match(ipaddr.parse('2001::'), 23) && !address.match(ipaddr.parse('3fff::'), 20);
}

async function resolvePublic(hostname, signal) {
  const host = hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  const addresses = family ? [{address:host, family}] : await new Promise((resolve,reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {signal.removeEventListener('abort',onAbort);reject(signal.reason);};
    signal.addEventListener('abort',onAbort,{once:true});
    lookup(host,{all:true}).then(
      value => {signal.removeEventListener('abort',onAbort);resolve(value);},
      error => {signal.removeEventListener('abort',onAbort);reject(error);}
    );
  });
  if (!addresses.length || addresses.some(entry => !isPublicAddress(entry.address))) {
    throw new HttpError(400, '链接必须指向公开网站。');
  }
  return addresses;
}

function getResponse(url, addresses, signal, referer) {
  const request = url.protocol === 'https:' ? requestHttps : requestHttp;
  return new Promise((resolve, reject) => {
    const req = request(url, {
      agent:false, signal,
      headers:{Accept:'*/*', 'Accept-Language':'zh-CN,zh;q=0.9', 'Accept-Encoding':'identity',
        'User-Agent':'Mozilla/5.0 (compatible; CounselorKnowledgeImporter/1.0)',
        ...(referer && new URL(referer).hostname === url.hostname ? {Referer:referer} : {})},
      // Connect only to the addresses already checked. Keep the original hostname for TLS and Host.
      lookup(_hostname, options, callback) {
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
    }, resolve);
    req.once('error', reject);
    req.end();
  });
}

export function canonicalKnowledgeUrl(value) {
  const url = publicUrl(value);
  if (/^\/index\.html?$/i.test(url.pathname)) url.pathname = '/';
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_|spm$|fbclid$)/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.href;
}

async function downloadPage(initialUrl, signal, {allowAttachment=false, hostname, referer} = {}) {
  let url = initialUrl;
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (hostname && url.hostname !== hostname) throw new HttpError(422, '链接跳转到了扫描站点以外。');
    const addresses = await resolvePublic(url.hostname, signal);
    const response = await getResponse(url, addresses, signal, referer);
    try {
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        if (!response.headers.location || redirects === 4) throw new HttpError(422, '网页跳转过多或链接已失效。');
        url = publicUrl(new URL(response.headers.location, url).href);
        continue;
      }
      if (response.statusCode === 401 || response.statusCode === 403) {
        throw new HttpError(422, '网站要求登录或限制了读取，请使用可公开访问的文章链接。');
      }
      if (response.statusCode !== 200) throw new HttpError(422, '网页无法读取（HTTP ' + response.statusCode + '）。');
      const contentType = response.headers['content-type'] || 'text/html';
      const html = /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType);
      if (!html && !allowAttachment) {
        const error = new HttpError(422, '这个链接没有返回网页，请打开文章后复制网页地址。');
        error.resourceType = 'non-html';
        throw error;
      }
      const limit = html ? maximumBytes : 30 * 1024 * 1024;
      if (Number(response.headers['content-length']) > limit) {
        throw new HttpError(413, html ? '网页内容超过 2 MB，请保存为文件后上传。' : '附件超过 30 MB，请单独处理后上传。');
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > limit) throw new HttpError(413, html ? '网页内容超过 2 MB，请保存为文件后上传。' : '附件超过 30 MB，请单独处理后上传。');
        chunks.push(chunk);
      }
      return {bytes:Buffer.concat(chunks), contentType, url, disposition:response.headers['content-disposition'] || '', html};
    } finally {
      response.destroy();
    }
  }
}

export function openKnowledgeDom(bytes, url, contentType = 'text/html') {
  // Use HTML parsing for both HTML and XHTML pages, including charset detection for older Chinese sites.
  const prefix = bytes.subarray(0, 1024).toString('latin1');
  if (!/charset\s*=/i.test(contentType) && !/<meta\b[^>]*charset\s*=/i.test(prefix)) {
    try {
      new TextDecoder('utf-8', {fatal:true}).decode(bytes);
      contentType += '; charset=utf-8';
    } catch {
      // Leave legacy pages to the HTML parser's encoding detection.
    }
  }
  return new JSDOM(bytes, {url:url.href, contentType:contentType.replace(/^application\/xhtml\+xml/i, 'text/html')});
}

export function extractKnowledgePage(bytes, url, contentType = 'text/html') {
  const dom = openKnowledgeDom(bytes, url, contentType);
  try {
    const {document} = dom.window;
    const wechat = url.hostname === wechatHost;
    const selected = document.querySelector(wechat ? '#js_content' : '#vsb_content, #vsb_content_2, article, main, [role=main]');
    const article = !selected && !wechat ? new Readability(document.cloneNode(true), {charThreshold:40}).parse() : null;
    const body = selected?.innerHTML || article?.content || (!wechat ? document.querySelector('article, main, [role=main]')?.innerHTML : '');
    const title = (document.querySelector(wechat ? '#activity-name' : 'main h1, article h1')?.textContent ||
      article?.title || document.querySelector('meta[property="og:title"]')?.content || document.title)
      .replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!body || (!selected && /^(?:环境异常|安全验证|访问验证|验证码|微信公众平台|请登录|请在微信客户端打开|just a moment\b|access denied\b)/i.test(title))) {
      throw new HttpError(422, '未能读取文章正文。网页可能需要登录、验证或在微信中打开。');
    }
    const sanitize = createPurifier(dom.window);
    const content = sanitize.sanitize(body, {
      ALLOWED_TAGS:tagNames, ALLOWED_ATTR:['rowspan', 'colspan', 'start'],
      ALLOW_ARIA_ATTR:false, ALLOW_DATA_ATTR:false,
      FORBID_TAGS:['form', 'input', 'button', 'header', 'nav', 'aside', 'footer', 'iframe', 'noscript'],
      ADD_FORBID_CONTENTS:['form', 'header', 'nav', 'aside', 'footer', 'noscript'],
    });
    const preview = document.createElement('template');
    preview.innerHTML = content;
    for (const cell of preview.content.querySelectorAll('td, th')) cell.append(' ｜ ');
    for (const block of preview.content.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, div, section, blockquote, caption, tr, br')) block.after('\n');
    const text = preview.content.textContent.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!text || !/[\p{L}\p{N}]/u.test(text)) {
      throw new HttpError(422, '没有读到可导入的文字或表格，请检查链接或将文章保存为文件后上传。');
    }
    return {title:title || '网页资料', html:'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body>' + content + '</body></html>', text};
  } finally {
    dom.window.close();
  }
}

export async function readKnowledgePage(value, signal) {
  const page = await readWebResource(value, {signal});
  return {...extractKnowledgePage(page.bytes, page.url, page.contentType), source:canonicalKnowledgeUrl(page.url.href)};
}

export async function readWebResource(value, {signal, allowAttachment=false, hostname, referer} = {}) {
  const initial = publicUrl(field(value, '网页链接', 1000, true));
  const deadline = AbortSignal.timeout(15_000);
  try {
    return await downloadPage(initial, signal ? AbortSignal.any([signal, deadline]) : deadline, {allowAttachment, hostname, referer});
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (deadline.aborted) throw new HttpError(504, '读取网页超时，请稍后重试。');
    throw new HttpError(422, '无法连接到该网站，请检查网络和链接后重试。');
  }
}

export function createKnowledgeLinks(fileKnowledge, readPage = readKnowledgePage) {
  const previews = new Map();
  return {
    async preview(url, signal) {
      const page = await readPage(url, signal);
      const now = Date.now();
      for (const [id, entry] of previews) if (entry.expires <= now) previews.delete(id);
      if (previews.size >= 12) previews.delete(previews.keys().next().value);
      const previewId = randomUUID();
      previews.set(previewId, {...page, expires:now + previewLifetime});
      return {previewId, title:page.title, source:page.source, text:page.text.slice(0, 12000), truncated:page.text.length > 12000};
    },
    async import(input) {
      const id = input?.previewId;
      const page = previews.get(id);
      if (!page || page.expires <= Date.now()) {
        previews.delete(id);
        throw new HttpError(409, '网页预览已失效，请重新读取链接。');
      }
      const metadata = input.metadata;
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        throw new HttpError(400, '资料信息格式无效。');
      }
      const filename = page.title.replace(/[^\p{L}\p{N} _-]/gu, '_').trim().slice(0, 85) || '网页资料';
      previews.delete(id);
      try {
        const file = new File([page.html], filename + '.html', {type:'text/html'});
        return await fileKnowledge.importWebsite(file, {...metadata, title:metadata.title || page.title, source:page.source}, {wait:false});
      } catch (error) {
        previews.set(id, page);
        throw error;
      }
    },
  };
}
