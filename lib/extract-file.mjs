import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {extract} from '@xberg-io/xberg';

// Tesseract's Windows file API can misinterpret absolute paths with Chinese characters.
const tessdataPath = 'assets/tessdata';
const file = process.argv[2];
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
  let buffer = '';
  for (const line of text.split(/\r?\n/)) {
    if (buffer.length + line.length > maxCharacters && buffer.trim()) {
      add(buffer, page, 'text');
      buffer = buffer.slice(-70);
    }
    buffer += '\n' + line;
    while (buffer.length > maxCharacters) {
      add(buffer.slice(0,maxCharacters), page, 'text');
      buffer = buffer.slice(maxCharacters-70);
    }
  }
  add(buffer, page, 'text');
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
        addText(page.content || '', page.pageNumber);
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
