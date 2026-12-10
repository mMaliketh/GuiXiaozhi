// Assess substantive review independently from model commentary and category approval.
// Legacy free-text comments remain visible, but are not evidence of a defect.
const materialTypes=new Set(['format','metadata','content']);
const normalized=text=>String(text||'').replace(/\s+/gu,'').trim();
export function normalizeModelReview(value,sample){
  const review=typeof value.review==='string'?value.review.trim().slice(0,240):'';
  const reviewType=['classification','format','metadata','content','duplicate','other'].includes(value.reviewType)?value.reviewType:'other';
  const evidence=typeof value.reviewEvidence==='string'?value.reviewEvidence.trim().slice(0,240):'';
  const verified=normalized(evidence).length>=4&&normalized(sample).includes(normalized(evidence));
  const reviewSeverity=!review?'none':value.reviewSeverity==='review'&&materialTypes.has(reviewType)&&verified?'review':'advice';
  return {review,reviewType,reviewSeverity,reviewEvidence:verified?evidence:''};
}
function classificationOnly(note){
  if(note.reviewType==='classification')return true;
  if(note.reviewType)return false;
  // Older reports had no typed reason. Only suppress straightforward, sole
  // category-confirmation phrases; retain mixed or uncertain comments as advice.
  const text=String(note.review||'').trim();
  return /(?:建议(?:人工)?(?:确认|核实|调整|修改)(?:是否)?(?:调整|修改)?分类|建议(?:人工)?确认(?:是否)?(?:归入|归类|另行分类|调整为).{1,50})(?:[。！!]?)$/u.test(text)
    && !/[；;。].+|适用对象|有效期|生效|发布状态|缺失|矛盾|表格|时效|后续/u.test(text);
}
export function assessGovernanceReview(entry,{currentCategory=entry.applied?entry.suggestedCategory:entry.currentCategory||entry.beforeCategory}={}){
  if(entry.status==='failed')return {reviewStatus:'failed',needsReview:false,reviewReasons:[{code:'processing-failed',message:entry.error||'处理失败，原资料已保留。'}],adviceReasons:[]};
  const reviewReasons=[],adviceReasons=[];
  const add=(list,code,message)=>{if(!list.some(r=>r.code===code))list.push({code,message});};
  const issues=entry.issues||[];
  for(const issue of issues){
    const list=issue.code==='table-empty-cell'?adviceReasons:reviewReasons;
    add(list,issue.code||'format',issue.message||'资料结构存在疑点。');
  }
  if((entry.issueCount||0)>issues.length&&!reviewReasons.length)add(reviewReasons,'additional-findings','另有未展开的结构检查结果，请核对完整资料。');
  if(entry.metadataSuggestions?.length)add(reviewReasons,'metadata','原文中有明确的培养层次或政策日期信息与保存属性不同；人工设置保留。');
  if(entry.duplicateOf)add(adviceReasons,'duplicate','检出相同内容，建议核对归档或来源，不自动删除资料。');
  const categoryPending=Boolean(entry.suggestedCategory&&entry.suggestedCategory!==currentCategory);
  if(categoryPending)add(adviceReasons,'classification','有待采纳的业务分类建议。');
  const notes=Array.isArray(entry.modelNotes)?entry.modelNotes:[];
  for(const note of notes){
    if(!note.review)continue;
    if(classificationOnly(note)){if(categoryPending)add(adviceReasons,'classification','有待采纳的业务分类建议。');continue;}
    if(note.reviewSeverity==='review'&&materialTypes.has(note.reviewType)&&note.reviewEvidence){
      add(reviewReasons,'model-'+note.reviewType,note.review);
    }else{
      add(adviceReasons,'model-advice','有非强制性的模型建议，可按需查看。');
    }
  }
  // A very old snapshot may lack structured model notes. Do not silently
  // misrepresent that memo as verified content or a parsing failure.
  if(!notes.length&&entry.modelNote&&entry.needsReview&&!reviewReasons.length)add(adviceReasons,'legacy-model-advice','旧报告中的模型备注未提供可验证证据，可按需查看。');
  const reviewStatus=reviewReasons.length?'review':adviceReasons.length?'advice':'passed';
  return {reviewStatus,needsReview:reviewStatus==='review',reviewReasons,adviceReasons};
}
export function assessDocumentReview(item,entry){
  const g=item.governance;
  if(entry?.status==='failed'&&(!entry.failedAt||!g?.checkedAt||g.checkedAt<=entry.failedAt))return assessGovernanceReview(entry);
  if(!g?.workflow)return null;
  const fromDocument={status:'processed',beforeCategory:item.category,suggestedCategory:g.categorySuggestion,issues:g.quality?.findings,issueCount:g.quality?.findingCount,metadataSuggestions:g.metadataSuggestions,modelNotes:g.modelNotes};
  // Match a freshly generated or category-adopted result. New manual changes
  // take precedence; use the current record instead of an earlier snapshot.
  const matching=entry&&(entry.manualRevision===g.manualRevision||(entry.applied&&entry.suggestedCategory===item.category));
  return assessGovernanceReview(matching?{...fromDocument,...entry,modelNotes:entry.modelNotes||g.modelNotes}:fromDocument,{currentCategory:item.category});
}
