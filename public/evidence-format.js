// Shared deterministic layout repair for PDF ingestion and old citation snapshots.
// Never infer missing policy text, numbers, or table cells.
const headingStart=/^(?:#{1,6}\s|[一二三四五六七八九十百]+[、．.]|[（(][一二三四五六七八九十百\d]+[）)]|\d{1,2}[、．.](?!\d)|第[一二三四五六七八九十百\d]+[条章节])/u;
const heading=line=>headingStart.test(line)&&line.length<=32&&!/[，。；！？：,;!?]/.test(line);
const table=line=>/^\s*\|.*\|\s*$/.test(line);
const sourcePage=line=>/^【(?:原文)?第\s*\d+\s*页】$/.test(line);
const pageNumber=line=>line.match(/^\\?[-−–—]\s*(\d{1,4})\s*\\?[-−–—]$/)?.[1];
const compact=text=>String(text||'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
function isBoundary(line){return headingStart.test(line)||table(line)||sourcePage(line)||/^\s*(?:[-*+]\s|>\s|```|!\[)/.test(line)||/^20\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日$/.test(line)||/^(?:备注|注|说明|附件|来源|联系人|联系电话|受理部门)\s*[：:]/.test(line);}
function canJoin(previous,next){
  if(!previous||!next||heading(previous)||isBoundary(next)||table(previous)||sourcePage(previous)||/^\s*```/.test(previous))return false;
  if(/[。！？；：.!?;:]\s*$/.test(previous))return false;
  // Standalone years and explicit signature/date lines are not prose continuations.
  if(/^\d{4}$/.test(previous)||/^20\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日$/.test(previous))return false;
  // Do not silently merge separate flattened numeric table rows.
  if(/\d\s+\d/.test(previous)&&/\d\s+\d/.test(next))return false;
  return true;
}
function joinLine(left,right){const a=left.at(-1)||'',b=right[0]||'';return left+(/[A-Za-z0-9]/.test(a)&&/[A-Za-z0-9]/.test(b)?' ':'')+right;}
export function isPdfEvidence(source={}){return /\.pdf(?:$|[?#])/i.test(source.filename||'')||/\.pdf(?:$|[?#])/i.test(source.source||'')||/\.pdf$/i.test(source.title||'')||(source.sourceType==='file'&&Number(source.page)>0&&/\n\s*\\?[-−–—]\s*\d+\s*[-−–—]/.test(source.excerpt||''));}
export function normalizePdfLayout(value,{page=0,title='',kind='text',decorateHeadings=false}={}){
  const original=String(value??'');if(kind==='table'||kind==='verified')return {text:original,removedArtifacts:0,joinedLines:0};
  const withoutPlaceholders=original.replace(/!\[[^\]\n]*\]\(image_\d+\.[^)]+\)/g,'');
  let lines=withoutPlaceholders.replace(/\r\n?/g,'\n').split('\n').map(line=>line.trim().replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu,'')).filter(Boolean);
  let removedArtifacts=(original.match(/!\[[^\]\n]*\]\(image_\d+\.[^)]+\)/g)||[]).length,joinedLines=0;const titleKey=compact(title);const cleaned=[];let confirmedTitleTail=false;
  for(let i=0;i<lines.length;i++){
    const line=lines[i],number=pageNumber(line);
    if(number&&Number(page)>0&&Number(number)===Number(page)){
      removedArtifacts++;
      // A PDF reader may emit the cover/title after the footer. Only suppress a
      // contiguous tail whose first substantial fragment matches the actual title.
      const next=lines[i+1],nextKey=compact(next);
      if(next&&nextKey.length>=8&&titleKey.includes(nextKey)&&!/[。；！？]/.test(next)){
        confirmedTitleTail=true;i++;removedArtifacts++;
        while(i+1<lines.length){const candidate=lines[i+1],key=compact(candidate);const known=key.length>=2&&titleKey.includes(key)&&!/[。；！？：]/.test(candidate);const debris=/^[年月版修订（）()\[\]{}\s]{1,6}$/.test(candidate)||/^[A-Za-z\[\](){}\s.]{1,8}$/.test(candidate);if(!known&&!debris)break;i++;removedArtifacts++;}
      }
      continue;
    }
    // On later pages an exact repeated document header is layout, not a clause.
    if(Number(page)>1&&i===0&&titleKey.length>=12&&compact(line)===titleKey){removedArtifacts++;continue;}
    cleaned.push(line);
  }
  if(Number(page)===1&&confirmedTitleTail&&/^20\d{2}$/.test(cleaned[0]||'')&&titleKey.includes(cleaned[0])){cleaned.shift();removedArtifacts++;}
  const groups=[];let prose='',rows=[];
  const flush=()=>{if(prose){groups.push(decorateHeadings&&heading(prose)&&!/^#/.test(prose)?'**'+prose+'**':prose);prose='';}};
  const flushRows=()=>{if(rows.length){groups.push(rows.join('\n'));rows=[];}};
  for(const line of cleaned){
    if(table(line)){flush();rows.push(line);continue;}flushRows();
    if(canJoin(prose,line)){prose=joinLine(prose,line);joinedLines++;}else{flush();prose=line;}
  }
  flushRows();flush();return {text:groups.join('\n\n'),removedArtifacts,joinedLines};
}
export function formatEvidenceExcerpt(value,source={},part={}){
  const text=String(value??'');if(!isPdfEvidence({...source,excerpt:text,page:part.page??source.page}))return text;
  return normalizePdfLayout(text,{page:part.page??source.page,title:source.title,kind:part.kind||source.kind||'text',decorateHeadings:true}).text;
}
