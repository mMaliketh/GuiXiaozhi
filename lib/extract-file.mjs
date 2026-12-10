import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {extract} from '@xberg-io/xberg';
import {normalizePdfLayout} from '../public/evidence-format.js';

// Tesseract's Windows file API can misinterpret absolute paths with Chinese characters.
const tessdataPath = 'assets/tessdata';
const file = process.argv[2];
const title=process.argv[3]||basename(file);
const pdf=/\.pdf$/i.test(file);
const maxCharacters = 600;
const maxChunks = 3000;
const chunks = [];
const seen = new Set();

function add(text, page, kind) {
  const content = text.replace(/!\[[^\]\n]*\]\(image_\d+\.[^)]+\)/g,'').trim()
    .replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu,'');
  if (!content || seen.has(page + ':' + content)) return;
  if (chunks.length >= maxChunks) throw new Error('文件内容过长，请拆分后重新上传。');
  seen.add(page + ':' + content);
  chunks.push({content, page, kind});
}

function addText(text, page) {
  // Keep paragraphs, headings, numbered clauses and complete table rows together.
  // The character boundary is a soft limit: split long prose at sentence boundaries.
  const lines=String(text).replace(/\r\n?/g,'\n').split('\n');
  let buffer=[],size=0,table=[];
  const flush=()=>{if(buffer.length)add(buffer.join('\n'),page,'text');buffer=[];size=0;};
  const flushTable=()=>{if(table.length){addTable({markdown:table.join('\n')},page);table=[];}};
  const append=line=>{
    if(buffer.length&&size+line.length+1>maxCharacters)flush();
    buffer.push(line);size+=line.length+1;
  };
  for(const raw of lines){
    const line=raw.trimEnd();
    if(/^\s*\|.*\|\s*$/.test(line)){flush();table.push(line);continue;}
    flushTable();
    if(!line.trim()){if(buffer.length&&buffer.at(-1)!=='')append('');continue;}
    const heading=/^\s*(?:#{1,6}\s|[一二三四五六七八九十]+、|[（(][一二三四五六七八九十]+[）)]|第[一二三四五六七八九十百\d]+[章节条])/u.test(line);
    if(heading&&buffer.length&&size>maxCharacters*0.45)flush();
    if(line.length<=maxCharacters){append(line);continue;}
    const sentences=line.match(/[^。！？；!?;]+[。！？；!?;]*|[。！？；!?;]+/gu)||[line];
    for(const sentence of sentences){
      let rest=sentence;
      while(rest.length>maxCharacters){flush();const cut=rest.lastIndexOf('，',maxCharacters);const end=cut>=maxCharacters*0.6?cut+1:maxCharacters;add(rest.slice(0,end),page,'text');rest=rest.slice(end);}
      if(rest)append(rest);
    }
  }
  flushTable();flush();
}

function addTable(table, page) {
  const lines = String(table.markdown || '').trim().split(/\r?\n/);
  if (!lines[0]) return;
  const header = lines.slice(0,2).join('\n');
  let buffer = header;
  for (const row of lines.slice(2)) {
    if (buffer !== header && buffer.length + row.length > 1500) {
      add(buffer, page, 'table');
      buffer = header;
    }
    if (row.length > 6000) throw new Error('表格含有过长的单行内容，请拆分表格后上传。');
    buffer += '\n' + row;
  }
  add(buffer, page, 'table');
}

try {
  const result = await extract({kind:'bytes',filename:basename(file),bytes:await readFile(file)}, {
    outputFormat:'markdown', useCache:false, maxConcurrentExtractions:1,
    pages:{extractPages:true}, images:{targetDpi:300},
    ocr:{backend:'tesseract',language:['chi_sim','eng'],tessdataPath,autoRotate:false,
      tesseractConfig:{oem:1,psm:6,useCache:false,tableMinConfidence:0.75}},
  });
  if (result.errors?.length) throw new Error(result.errors[0].message || '文件无法读取。');
  for (const document of result.results || []) {
    if (document.pages?.length) {
      for (const page of document.pages) {
        for (const table of page.tables || []) addTable(table, page.pageNumber);
        const pageText=page.content||'';
        const layout=pdf?normalizePdfLayout(pageText,{page:page.pageNumber,title}):{text:pageText};
        const offset=chunks.length;addText(layout.text,page.pageNumber);
        if(chunks.length>offset&&pdf)Object.assign(chunks[offset],{layoutArtifactsRemoved:layout.removedArtifacts,layoutLinesJoined:layout.joinedLines});
      }
    } else {
      addText(document.content || '', 0);
    }
    for (const table of document.tables || []) addTable(table, table.pageNumber || 0);
  }
  if (!chunks.length) throw new Error('没有识别出文字或表格。请检查文件是否有内容、是否加密或扫描是否清晰。');
  process.stdout.write(JSON.stringify(chunks));
} catch (error) {
  process.stderr.write(String(error.message || '提取内容失败。'));
  process.exitCode = 1;
}
