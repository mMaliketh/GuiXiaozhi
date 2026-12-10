import {execFile} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {formatEvidenceExcerpt} from '../public/evidence-format.js';
import {layoutBlocks,isFilePreview} from '../public/document-preview.js';

export const PREVIEW_LAYOUT_VERSION=1;
const run=promisify(execFile);
const worker=fileURLToPath(new URL('./pdf-preview-layout.py',import.meta.url));
const safeId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(value);
const isFile=record=>isFilePreview({...record,sourceType:/\.html?$/i.test(record.filename||'')?'webpage':'file'});
function cachePath(root,id,revision){return safeId(id)&&safeId(revision)?join(root,'previews',id+'-'+revision+'.json'):null;}
export function readDocumentPreview(root,record){
  const file=cachePath(root,record.id,record.revision);if(!file)return null;
  try{const saved=JSON.parse(readFileSync(file,'utf8'));return saved.version===PREVIEW_LAYOUT_VERSION&&saved.documentId===record.id&&saved.revision===record.revision?saved:null;}catch{return null;}
}
async function nativePdfLayout(path,pages){
  if(!path||!pages.length||!existsSync(path))return [];
  const executable=process.env.PDF_PREVIEW_PYTHON||(process.platform==='win32'?'py':'python3');
  try{const {stdout}=await run(executable,[worker,path,JSON.stringify(pages)],{encoding:'utf8',timeout:60000,maxBuffer:12*1024*1024,windowsHide:true});const result=JSON.parse(stdout);return Array.isArray(result)?result:[];}catch{return [];}
}

// Independent, versioned display document. No source files, metadata, knowledge
// index vectors or model evidence are overwritten by this step.
export async function buildDocumentPreview({root,record,revision=record.revision,chunks,originalPath,nativeLayout=nativePdfLayout}){
  if(!isFile(record))return null;
  const filename=cachePath(root,record.id,revision);if(!filename)return null;
  const grouped=new Map();
  for(const [index,chunk] of (chunks||[]).entries()){
    const page=Number(chunk.page)||0,ordinal=Number.isInteger(chunk.ordinal)?chunk.ordinal:index;
    const items=grouped.get(page)||[];items.push({...chunk,ordinal,page});grouped.set(page,items);
  }
  const candidates=[...grouped].filter(([page,items])=>page>0&&items.some(c=>c.kind==='table'||/^\s*\|.*\|\s*$/m.test(c.content))).map(([page])=>page);
  let geometry=[];
  if(/\.pdf$/i.test(record.filename||'')&&candidates.length){try{geometry=await nativeLayout(originalPath,candidates);}catch{geometry=[];}}
  const nativePages=new Map((Array.isArray(geometry)?geometry:[]).map(page=>[page.page,page.blocks]));
  const pages=[];
  for(const [page,items] of grouped){
    items.sort((a,b)=>a.ordinal-b.ordinal);
    let blocks=[],method='indexed-reflow';
    const native=nativePages.get(page);
    if(Array.isArray(native)&&native.some(block=>block.type==='table')){
      method='pdf-geometry';
      // Human-verified supplemental content remains present even when we use
      // the native geometry for ordinary text and tables on this page.
      blocks=[...items.filter(c=>c.kind==='verified').flatMap(c=>layoutBlocks(c.content)),...native.flatMap(block=>block.type==='text'?layoutBlocks(formatEvidenceExcerpt(block.text,record,{page,kind:'text'})):[block])];
    }else{
      const seen=new Set();let pending='';const flush=()=>{if(pending){blocks.push(...layoutBlocks(pending));pending='';}};
      for(const chunk of items){const text=formatEvidenceExcerpt(chunk.content,record,chunk);if(!text||seen.has(text))continue;seen.add(text);if(chunk.kind==='table'){flush();blocks.push(...layoutBlocks(text));}else pending+=(pending?'\n\n':'')+text;}
      flush();
    }
    pages.push({page,ordinals:items.map(c=>c.ordinal),method,blocks});
  }
  pages.sort((a,b)=>a.ordinals[0]-b.ordinals[0]);
  const summary={version:PREVIEW_LAYOUT_VERSION,pages:pages.length,nativePages:pages.filter(p=>p.method==='pdf-geometry').length,tables:pages.reduce((n,p)=>n+p.blocks.filter(b=>b.type==='table').length,0),uncertainTables:pages.reduce((n,p)=>n+p.blocks.filter(b=>b.type==='uncertain-table').length,0)};
  const result={version:PREVIEW_LAYOUT_VERSION,documentId:record.id,revision,summary,pages};
  mkdirSync(join(root,'previews'),{recursive:true});const temp=filename+'.'+randomUUID()+'.tmp';try{writeFileSync(temp,JSON.stringify(result),'utf8');renameSync(temp,filename);}finally{rmSync(temp,{force:true});}
  return result;
}

// Only use a preview tied to the same indexed revision, and only pages for
// which the citation actually contains all original indexed chunks. Historic
// snapshots without a matching revision are formatted locally, never silently
// substituted with a later version of the document.
export function attachDocumentPreview(root,record,source){
  if(record.id!==source.documentId||!source.revision||source.revision!==record.revision)return source;
  const saved=readDocumentPreview(root,record);if(!saved)return source;
  const ordinals=new Set((source.contextPassages?.length?source.contextPassages:source.passages||[]).map(p=>p.ordinal).filter(Number.isInteger));
  const pages=saved.pages.filter(p=>p.ordinals.length&&p.ordinals.every(o=>ordinals.has(o)));
  if(!pages.length)return source;
  return {...source,documentPreview:{revision:saved.revision,pages}};
}
