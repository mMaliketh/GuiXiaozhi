import {createHash,randomUUID} from 'node:crypto';
import {knowledgeCategories} from '../public/knowledge-categories.js';
import {isPdfEvidence,normalizePdfLayout} from '../public/evidence-format.js';

// These are intentionally independent from the student answering workflow.
// The three specialists operate on source evidence, never rewrite policy facts.
export const GOVERNANCE_VERSION=1;
export const managedFields=['title','category','school','college','major','grade','scopeLevel','educationLevels','validFrom','validTo','folderId','source','recommendedQuestion','enabled','allowDownload'];
const unique=values=>[...new Set(values)];
const digest=text=>createHash('sha256').update(text).digest('hex');
const stripControls=text=>String(text??'').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g,'');
export function normalizeKnowledgeText(text){
  // Keep table cells, numbers, dates, headings and punctuation verbatim.
  // Whitespace-only transformations are deliberately conservative.
  return stripControls(text).split('\n').map(line=>line.trimEnd()).join('\n').replace(/\n{3,}/g,'\n\n').trim();
}
export function manualFields(record){return Array.isArray(record?.governance?.manualFields)?record.governance.manualFields:managedFields.filter(key=>Object.hasOwn(record||{},key));}
export function initialGovernance(input){
  const autoCategory=input.autoCategory===true||input.category==='__auto__';
  return {manualFields:managedFields.filter(key=>Object.hasOwn(input,key)&&!(key==='category'&&autoCategory)),manualRevision:randomUUID(),autoCategory};
}
export function markManual(record,patch){
  const fields=managedFields.filter(key=>Object.hasOwn(patch,key));
  const protectedFields=unique([...manualFields(record),...fields]);
  return {...record.governance,manualFields:protectedFields,manualRevision:fields.length||Object.hasOwn(patch,'content')?randomUUID():record.governance?.manualRevision||randomUUID(),autoCategory:!protectedFields.includes('category')&&record.governance?.autoCategory===true};
}
const terms=[
  ['宿舍','住宿','报修','食堂','校园卡','医保','校医院','门诊','图书馆','校园网','VPN','户口','学籍证明','请假','留校','学生事务','行政服务','失物招领'],
  ['奖学金','助学金','励志奖学金','助学贷款','困难学生','勤工助学','贫困','资助','补助','评优','表彰','奖助','优秀学生'],
  ['课程','选课','课表','考试','学籍','培养方案','科研','论文','学位','毕业','学术','实验室','创新创业','学业','转专业','推免'],
  ['就业','招聘','职业规划','生涯','实习','求职','双选会','简历','面试'],
  ['心理','心理测评','心理咨询','心理健康','心理危机','成长关怀'],
  ['安全教育','消防','诈骗','防汛','应急','防灾','反诈','安全隐患','地震','治安'],
  ['党建','党支部','党员','入党','团支部','团员','团学','党课','思想政治','党团','团委'],
  ['通知公告','活动','会议','讲座','公示','报名','征集','活动信息'],
];
// Knowledge-processing agent: exact deduplication and safe structure cleanup.
export function processKnowledge(chunks,{record}={}){
  const output=[],seen=new Set();let removed=0,normalized=0,layoutArtifacts=0,layoutJoins=0;
  for(const chunk of chunks||[]){
    if(!chunk||typeof chunk.content!=='string')continue;
    const layout=record&&isPdfEvidence(record)?normalizePdfLayout(chunk.content,{page:chunk.page,title:record.title,kind:chunk.kind}):{text:chunk.content,removedArtifacts:0,joinedLines:0};
    layoutArtifacts+=layout.removedArtifacts+(chunk.layoutArtifactsRemoved||0);layoutJoins+=layout.joinedLines+(chunk.layoutLinesJoined||0);
    const content=chunk.kind==='verified'?chunk.content:normalizeKnowledgeText(layout.text);
    if(!content.trim()){removed++;continue;}
    const key=[chunk.page||0,chunk.kind||'text',content].join('\u0000');
    if(seen.has(key)){removed++;continue;}
    seen.add(key);if(content!==chunk.content||chunk.layoutArtifactsRemoved||chunk.layoutLinesJoined)normalized++;
    const {layoutArtifactsRemoved,layoutLinesJoined,...original}=chunk;
    output.push({...original,kind:chunk.kind||'text',page:chunk.page||0,content});
  }
  return {chunks:output,normalized,duplicatesRemoved:removed,layoutArtifacts,layoutJoins};
}
function tableColumns(line){return line.trim().replace(/^\|/,'').replace(/\|$/,'').split(/(?<!\\)\|/).length;}
// Knowledge-review agent: report uncertain structure, never fabricate repaired cells.
export function reviewKnowledge(chunks){
  const findings=[];let tableCount=0,irregularTables=0;
  for(const [index,chunk] of chunks.entries()){
    const lines=chunk.content.split('\n').filter(line=>/^\s*\|.*\|\s*$/.test(line));
    if(chunk.kind==='table'||lines.length>=2){
      tableCount++;
      const shapes=unique(lines.map(tableColumns));
      if(lines.length<2||shapes.length>1||!lines.some(line=>/^\s*\|?\s*:?[-]{3,}/.test(line))){irregularTables++;findings.push({code:'table-structure',page:chunk.page,ordinal:index,message:'表格结构可能不完整，请核对原文件。'});}
      else if(lines.some((line,i)=>i>1&&line.split('|').slice(1,-1).some(cell=>!cell.trim()))){findings.push({code:'table-empty-cell',page:chunk.page,ordinal:index,message:'存在空白或合并单元格，请核对表格含义。'});}
    }
    if(chunk.kind==='text'&&chunk.page>0&&/(?:^|\n)\s*(?:\\?[-−–—]\s*\d+\s*[-−–—]|[A-Za-z][\] ()]{2,})\s*(?:$|\n)/.test(chunk.content))findings.push({code:'layout-noise',page:chunk.page,ordinal:index,message:'仍存在可能的页码或OCR版面碎片，请核对原文。'});
    if(/[\uFFFD]/.test(chunk.content))findings.push({code:'encoding',page:chunk.page,ordinal:index,message:'检测到无法识别的字符，请核对原文。'});
  }
  if(!chunks.length)findings.push({code:'empty',message:'没有可供检索的正文。'});
  return {tableCount,irregularTables,needsReview:findings.length>0,findings:findings.slice(0,30),findingCount:findings.length};
}
// Knowledge-management agent: conservative category recommendation from the existing taxonomy.
export function suggestCategory(record,chunks){
  const title=String(record.title||'').toLowerCase();const text=chunks.map(chunk=>chunk.content).join('\n').slice(0,24000).toLowerCase();
  const explicitAward=title.match(/(?:奖学金|助学金|助学贷款|困难学生认定|勤工助学|奖助学金|学生资助)/);
  if(explicitAward)return {category:knowledgeCategories[1],confidence:'high',reason:'标题明确涉及 '+explicitAward[0]+'，优先归入奖助业务，而非正文中提及的学业或科研条件。'};
  const ranking=terms.map((words,index)=>{const titleHits=words.filter(word=>title.includes(word.toLowerCase()));const bodyHits=words.filter(word=>text.includes(word.toLowerCase()));return {category:knowledgeCategories[index],score:titleHits.reduce((sum,word)=>sum+6+Math.min(5,word.length),0)+Math.min(6,bodyHits.length),hits:unique([...titleHits,...bodyHits])};}).sort((a,b)=>b.score-a.score);
  const best=ranking[0],second=ranking[1];
  if(!best.score||best.score<2||(best.score===second.score))return {category:record.category,confidence:'low',reason:'缺少明确分类证据，保留现有分类。'};
  return {category:best.category,confidence:best.score>=6&&best.score-second.score>=2?'high':'medium',reason:'命中业务主题：'+best.hits.slice(0,8).join('、')};
}
// Suggest metadata only when explicit textual evidence exists. Empty/long-term values
// remain protected; a deadline or event date is not a policy expiration date.
export function suggestMetadata(record,chunks){
  const text=chunks.map(c=>c.content).join('\n').slice(0,16000),title=String(record.title||'');
  const audience=(title+'\n'+(text.match(/(?:适用对象|面向对象|参评对象|申报对象|适用范围)[：:\s]*[^\n。]{1,100}/)?.[0]||''));
  const suggestions=[];
  const levelTerms=[['undergraduate',/本科(?:生|学生)/],['master',/硕士(?:研究生|生)/],['doctor',/博士(?:研究生|生)/]];
  const levels=levelTerms.filter(([,pattern])=>pattern.test(audience)).map(([key])=>key);
  if(levels.length&&JSON.stringify(levels)!==JSON.stringify(record.educationLevels||[]))suggestions.push({field:'educationLevels',value:levels,reason:'标题或适用对象明确提到对应培养层次。'});
  const dates=[['validTo',/(?:有效期至|有效至|失效日期[：:]?)\s*(20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})(?:日)?/],['validFrom',/(?:自|于)\s*(20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})(?:日)?\s*(?:起|开始)(?:施行|生效|实施)/]];
  for(const [field,pattern] of dates){const match=text.match(pattern);if(!match)continue;const date=match[1]+'-'+match[2].padStart(2,'0')+'-'+match[3].padStart(2,'0');if(Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&record[field]!==date)suggestions.push({field,value:date,reason:'资料中明确出现政策生效或失效描述；仅作为复核建议。'});}
  return suggestions.map(s=>({...s,protected:manualFields(record).includes(s.field)}));
}
// Execution is driven by a validated immutable configuration snapshot. Tools
// return structured results only; arbitrary model output never writes knowledge.
export function runGovernanceTools(record,chunks,plan){
  if(!plan){const processed=processKnowledge(chunks,{record});return {processed,quality:reviewKnowledge(processed.chunks),suggestion:suggestCategory(record,processed.chunks)};}
  let processed={chunks,normalized:0,duplicatesRemoved:0},quality,suggestion;const trace=[];
  const execute=(node,id)=>{
    const agent=plan.agents.find(a=>a.id===id);if(!agent?.enabled)return;
    if(agent.capability==='process'){const result=processKnowledge(processed.chunks,{record});processed={...result,normalized:processed.normalized+result.normalized,duplicatesRemoved:processed.duplicatesRemoved+result.duplicatesRemoved,layoutArtifacts:(processed.layoutArtifacts||0)+result.layoutArtifacts,layoutJoins:(processed.layoutJoins||0)+result.layoutJoins};}
    else if(agent.capability==='review')quality=reviewKnowledge(processed.chunks);
    else if(agent.capability==='manage')suggestion=suggestCategory(record,processed.chunks);
    trace.push({nodeId:node.id,agentId:id,name:agent.name,capability:agent.capability,status:'completed',modelStatus:'not-requested',detail:agent.capability==='advice'?'等待可选模型补充分析':'本地工具已执行'});
  };
  for(const node of plan.nodes){
    if(node.type==='agent')execute(node,node.agentId);
    if(node.type==='parallel')for(const id of node.agentIds)execute(node,id);
    if(node.type==='condition'){
      const haystack=(record.title+' '+processed.chunks.map(c=>c.content).join(' ')).toLowerCase();
      if(node.keywords.split(/[,，\n]/).some(word=>word.trim()&&haystack.includes(word.trim().toLowerCase())))execute(node,node.agentId);
      else trace.push({nodeId:node.id,agentId:node.agentId,name:node.label,status:'skipped',detail:'未命中条件',modelStatus:'not-requested'});
    }
  }
  // A final deterministic guard is mandatory, irrespective of workflow prompt.
  if(!quality||!suggestion)throw new Error('知识治理流程没有完成审核和管理。');
  return {processed,quality,suggestion,workflow:{id:plan.id,name:plan.name,revision:plan.revision,trace}};
}
export function governKnowledge(record,chunks,{allowAuto=false,asText=false,plan}={}){
  const {processed,quality,suggestion,workflow}=runGovernanceTools(record,chunks,plan);
  const locked=manualFields(record);
  const prior=record.governance||{};
  const category=allowAuto&&prior.autoCategory===true&&!locked.includes('category')&&suggestion.confidence!=='low'?suggestion.category:record.category;
  const governance={...prior,version:GOVERNANCE_VERSION,checkedAt:new Date().toISOString(),manualFields:locked,manualRevision:prior.manualRevision||randomUUID(),categorySuggestion:suggestion.category,categoryConfidence:suggestion.confidence,categoryReason:suggestion.reason,metadataSuggestions:suggestMetadata(record,processed.chunks),quality,normalizedChunks:processed.normalized,layoutArtifactsRemoved:processed.layoutArtifacts||0,layoutLinesJoined:processed.layoutJoins||0,duplicateChunksRemoved:processed.duplicatesRemoved,inputChunks:chunks.length,outputChunks:processed.chunks.length,fingerprint:digest(processed.chunks.map(c=>c.content).join('\n')),
    ...(workflow?{workflow,modelNotes:[]}:{}),...(asText?{normalizedContent:processed.chunks.map(c=>c.content).join('\n\n')}:{})};
  return {record:{...record,category,governance},chunks:processed.chunks};
}
export function governText(record,options={}){return governKnowledge(record,[{content:record.content,kind:'text',page:0}],{...options,asText:true}).record;}
