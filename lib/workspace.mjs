import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {dirname} from 'node:path';
import {HttpError,field,numeric} from './agents.mjs';
import {workspaceSeed} from './seeds.mjs';
import {initialGovernance,markManual,governText} from './knowledge-governance.mjs';
import {runGovernanceModels} from './governance-models.mjs';
import {knowledgeTopics,topicText} from './source-selection.mjs';
import {educationKeys,educationLabels,knowledgeScopeFields,matchesKnowledgeScope,restrictedEducationLevels} from '../public/knowledge-scope.js';

export const scopes=knowledgeScopeFields;
export const knowledgeLevels=['school','college','major'];
export function validateKnowledgeScope(value){
  const scope=Object.fromEntries(scopes.map(key=>[key,field(value[key],key,100)]));
  const explicit=value.scopeLevel!==undefined;
  const scopeLevel=value.scopeLevel??(scope.major?'major':scope.college?'college':'school');
  if(!knowledgeLevels.includes(scopeLevel))throw new HttpError(400,'资料层级须为校级、院级或专业。');
  if(explicit){
    if(scopeLevel==='school'){scope.college='';scope.major='';}
    else{
      scope.college=field(value.college,'学院名称',100,true);
      scope.major=scopeLevel==='major'?field(value.major,'专业名称',100,true):'';
    }
  }
  const levels=value.educationLevels===undefined?[]:value.educationLevels;
  if(!Array.isArray(levels)||levels.some(key=>!educationKeys.includes(key)))throw new HttpError(400,'资料适用培养层次无效。');
  return {...scope,scopeLevel,educationLevels:educationKeys.filter(key=>levels.includes(key))};
}
export const categories=['通知','竞赛','通讯录','办事流程','常见问题'];
import {knowledgeCategories} from '../public/knowledge-categories.js';
export function knowledgeAvailability(items,question,profile,now=new Date()){
  const date=new Date(now.getTime()+8*3600000).toISOString().slice(0,10);
  const published=items.filter(d=>d.enabled);
  const active=published.filter(d=>!d.validFrom||d.validFrom<=date);
  const eligible=active.filter(d=>matchesKnowledgeScope(d,profile));
  const candidates=active.filter(d=>matchesKnowledgeScope(d,profile,{allowMissing:true}));
  const missingFields=eligible.length?[]:scopes.filter(k=>!profile[k]&&candidates.some(d=>d[k]));
  if(!eligible.length&&!profile.educationLevel&&candidates.some(d=>restrictedEducationLevels(d).length))missingFields.push('educationLevel');
  const choices=candidates.flatMap(d=>{
    const scope=Object.fromEntries(scopes.map(k=>[k,d[k]||'']));
    const levels=restrictedEducationLevels(d);
    return levels.length?levels.filter(key=>!profile.educationLevel||profile.educationLevel===key).map(educationLevel=>({...scope,educationLevel})):[scope];
  });
  const options=[...new Map(choices.map(scope=>[JSON.stringify(scope),scope])).values()].slice(0,20);
  const reason=!published.length?'no_published':!active.length?'not_current':eligible.length?'no_match':missingFields.length?'missing_scope':'scope_mismatch';
  return {publishedCount:published.length,activeCount:active.length,eligibleCount:eligible.length,missingFields,options,reason};
}
export function knowledgeFallbackHint(info,question){
  const labels={school:'学校',college:'学院',major:'专业',grade:'年级',educationLevel:'培养层次'};
  if(info.reason==='missing_scope')return '我找到了一些可查询的资料，还需要填写'+info.missingFields.map(k=>labels[k]).join('、')+'，才能按你的情况回答。\n\n请在上方“设置咨询范围”中选择对应范围，再开始新会话提问。'+(info.options.length?'\n可选范围：'+info.options.map(o=>[...scopes.map(k=>o[k]),educationLabels[o.educationLevel]].filter(Boolean).join(' / ')).filter(Boolean).join('；'):'');
  if(info.reason==='scope_mismatch')return '当前咨询范围暂时没有适用资料。可以核对上方的学校、学院、培养层次及资料层级，也可以向负责该事项的部门确认。';
  if(info.reason==='not_current')return '找到的资料尚未到生效日期，暂时不能作为当前办理依据。请查看生效日期或补充已经生效的相关资料。';
  if(info.reason==='no_published')return '我暂时还没有可核对的校内资料，不能确认“'+question+'”。你可以补充具体事项、通知名称或年份，帮助我进一步确定问题。';
  return '现有资料里没有查到“'+question+'”的直接依据。如果你有相关通知的标题或链接，可以发给我一起核对。';
}
export const nodeTypes=['start','retrieve','agent','parallel','condition','end'];
const record=value=>value && typeof value==='object' && !Array.isArray(value);

export function validateProfile(value={}) {
  if (!record(value)) throw new HttpError(400,'适用范围格式无效。');
  const educationLevel=field(value.educationLevel,'培养层次',30);
  const scopeMode=field(value.scopeMode,'咨询范围',30);
  if(educationLevel&&!educationKeys.includes(educationLevel))throw new HttpError(400,'请选择有效的培养层次。');
  if(scopeMode&&!['school','college'].includes(scopeMode))throw new HttpError(400,'请选择有效的咨询范围。');
  const scope=Object.fromEntries(scopes.map(key=>[key,field(value[key],key,100)]));
  if(scopeMode==='college'&&!scope.college)throw new HttpError(400,'请选择院级咨询范围对应的学院。');
  return {...scope,educationLevel,scopeMode,studentId:field(value.studentId,'学生代号',100)};
}

export function profilesMatch(left,right) {
  return [...scopes,'educationLevel','scopeMode','studentId'].every(key => (left?.[key] ?? '') === (right?.[key] ?? ''));
}

export function validateSettings(value,previous) {
  if (!record(value)) throw new HttpError(400,'设置格式无效。');
  const merged={...previous,...value};
  const {studentId,...defaultScope}=validateProfile(merged);
  if(merged.webSearchEnabled!==undefined&&typeof merged.webSearchEnabled!=='boolean')throw new HttpError(400,'联网搜索开关须为布尔值。');
  return {
    webSearchEnabled:merged.webSearchEnabled??false,
    ...defaultScope,
    cohortSize:numeric(merged.cohortSize,'学生人数',1,100000,60,true),
    humanContact:field(merged.humanContact,'人工联系方式',500),
    fallbackMessage:field(merged.fallbackMessage,'资料不足提示',1000,true),
    studentQuestionPrefix:field(merged.studentQuestionPrefix,'学生提问前置提示词',3000),
  };
}

export function validateSpecialist(value,providers) {
  if (!record(value)) throw new HttpError(400,'协作助手配置无效。');
  const provider=value.provider || 'inherit';
  if (provider!=='inherit' && !providers.some(item=>item.id===provider)) throw new HttpError(400,'不支持的模型供应商。');
  if (value.enabled!==undefined && typeof value.enabled!=='boolean') throw new HttpError(400,'启用状态须为布尔值。');
  return {
    name:field(value.name,'协作助手名称',60,true),
    description:field(value.description,'协作助手简介',300),
    prompt:field(value.prompt,'协作提示词',8000,true),
    provider,model:field(value.model,'模型 ID',120),enabled:value.enabled!==false,
  };
}

export function validateKnowledge(value) {
  if (!record(value)) throw new HttpError(400,'知识条目格式无效。');
  const category=value.category==='__auto__'?knowledgeCategories[7]:value.category;
  if (!knowledgeCategories.includes(category) && !categories.includes(category)) throw new HttpError(400,'请选择有效的知识分类。');
  if (value.enabled!==undefined && typeof value.enabled!=='boolean') throw new HttpError(400,'启用状态须为布尔值。');
  const item={
    title:field(value.title,'资料标题',160,true), category,
    content:field(value.content,'知识正文',50000,true),source:field(value.source,'资料来源',1000),
    recommendedQuestion:field(value.recommendedQuestion,'首页推荐问题',120),
    folderId:field(value.folderId,'文件夹编号',100),
    ...validateKnowledgeScope(value),
    validFrom:field(value.validFrom,'生效日期',10),validTo:field(value.validTo,'失效日期',10),
    enabled:value.enabled!==false,
  };
  for (const key of ['validFrom','validTo']) {
    const date=item[key];
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)) throw new HttpError(400,'请输入有效的年月日日期。');
  }
  if (item.validFrom && item.validTo && item.validFrom>item.validTo) throw new HttpError(400,'生效日期不能晚于失效日期。');
  return item;
}

export function validateWorkflow(value,specialists,{preflight=false}={}) {
  if (!record(value) || !Array.isArray(value.nodes) || value.nodes.length<2 || value.nodes.length>20) throw new HttpError(400,'工作流需要 2 至 20 个节点。');
  const ids=new Set();
  let hasRetrieval=false;
  const nodes=value.nodes.map((node,index)=>{
    if (!record(node) || !nodeTypes.includes(node.type)) throw new HttpError(400,'未知的工作流节点类型。');
    const id=field(node.id,'节点 ID',100,true);
    if (ids.has(id)) throw new HttpError(400,'工作流节点 ID 不得重复。');
    ids.add(id);
    if (node.type==='start' && index!==0 || node.type==='end' && index!==value.nodes.length-1) throw new HttpError(400,'开始和结束节点必须位于流程两端。');
    if (node.type==='retrieve') hasRetrieval=true;
    const clean={id,type:node.type,label:field(node.label,'节点名称',80,true)};
    function reference(id) {
      const target=specialists.find(item=>item.id===id);
      if (!target || preflight && !target.enabled) throw new HttpError(400,'工作流引用了不存在或已停用的协作助手：'+String(id));
      return id;
    }
    if (node.type==='agent') {
      if (!hasRetrieval) throw new HttpError(400,'调用协作助手前需要知识检索节点。');
      clean.agentId=reference(node.agentId);
    }
    if (node.type==='parallel') {
      if (!hasRetrieval) throw new HttpError(400,'并行协作前需要知识检索节点。');
      if (!Array.isArray(node.agentIds) || node.agentIds.length<1 || node.agentIds.length>4 || new Set(node.agentIds).size!==node.agentIds.length) throw new HttpError(400,'并行节点需要 1 至 4 个不重复的协作助手。');
      clean.agentIds=node.agentIds.map(reference);
    }
    if (node.type==='condition') {
      if (!['handoff','agent'].includes(node.action)) throw new HttpError(400,'条件节点需要指定转人工或调用助手。');
      clean.action=node.action;
      clean.keywords=field(node.keywords,'条件关键词',500,true);
      if (!clean.keywords.split(/[,，\n]/).some(word=>word.trim())) throw new HttpError(400,'条件关键词不能为空。');
      if (node.action==='agent') {
        if (!hasRetrieval) throw new HttpError(400,'条件调用助手前需要知识检索节点。');
        clean.agentId=reference(node.agentId);
      }
    }
    return clean;
  });
  if (nodes[0].type!=='start' || nodes.at(-1).type!=='end') throw new HttpError(400,'工作流必须从开始节点到结束节点。');
  return {name:field(value.name,'工作流名称',80,true),description:field(value.description,'工作流说明',500),nodes};
}

export function openWorkspace(filename,providers,{governanceConfig,gateway}={}) {
  let state;
  try {
    state=JSON.parse(readFileSync(filename,'utf8'));
    if (!record(state) || !['specialists','workflows','knowledge','runs','tickets'].every(key=>Array.isArray(state[key]))) throw new Error('Invalid workspace store');
  } catch (error) {
    if (error.code!=='ENOENT') throw error;
    state=workspaceSeed();
  }
  state.settings={...workspaceSeed().settings,...state.settings};
  function commit(next) {
    mkdirSync(dirname(filename),{recursive:true});
    const temp=filename+'.'+randomUUID()+'.tmp';
    try {
      writeFileSync(temp,JSON.stringify(next,null,2)+'\n',{mode:0o600,flag:'wx'});
      renameSync(temp,filename);
    } finally {rmSync(temp,{force:true});}
    state=next;
  }
  function importGovernance(item,input){
    const plan=governanceConfig?.plan(),record={...item,governance:initialGovernance(input)};
    return plan?.settings.autoOnImport===false?record:governText(record,{allowAuto:true,plan});
  }
  function validate(resource,input) {
    if (resource==='knowledge') return validateKnowledge(input);
    if (resource==='specialists') return validateSpecialist(input,providers);
    if (resource==='workflows') return validateWorkflow(input,state.specialists);
    throw new HttpError(404,'资源不存在。');
  }
  return {
    get:()=>state,
    snapshot:()=>({settings:state.settings,specialists:state.specialists,workflows:state.workflows,knowledge:state.knowledge}),
    settings(input) {
      const settings=validateSettings(input,state.settings);
      commit({...state,settings});return settings;
    },
    create(resource,input) {
      let item={...validate(resource,input),id:randomUUID()};
      if(resource==='knowledge')item=importGovernance(item,input);
      if (state[resource].length>=5000) throw new HttpError(409,'本地工作空间已达到条目上限。');
      commit({...state,[resource]:[...state[resource],item]});return item;
    },
    update(resource,id,input) {
      if (!state[resource].some(item=>item.id===id)) throw new HttpError(404,'找不到此记录。');
      let item={...validate(resource,input),id};
      if(resource==='knowledge'){const existing=state.knowledge.find(old=>old.id===id);item=governText({...item,governance:markManual(existing,input)},{plan:governanceConfig?.plan()});}
      commit({...state,[resource]:state[resource].map(old=>old.id===id?item:old)});return item;
    },
    delete(resource,id) {
      if (!state[resource].some(item=>item.id===id)) throw new HttpError(404,'找不到此记录。');
      if (resource==='specialists' && state.workflows.some(flow=>flow.nodes.some(node=>node.agentId===id || node.agentIds?.includes(id)))) throw new HttpError(409,'此协作助手仍被工作流引用，请先修改工作流。');
      commit({...state,[resource]:state[resource].filter(item=>item.id!==id)});
    },
    import(items) {
      if (!Array.isArray(items) || !items.length || items.length>100) throw new HttpError(400,'每次可导入 1 至 100 条资料。');
      if (state.knowledge.length+items.length>5000) throw new HttpError(409,'知识条目超出 5000 条上限。');
      const records=items.map(item=>importGovernance({...validateKnowledge(item),id:randomUUID()},item));
      commit({...state,knowledge:[...state.knowledge,...records]});
      return {imported:records.length,ids:records.map(item=>item.id)};
    },
    updateKnowledgeMany(ids,patch) {
      const updates=new Map(),results=[];
      for(const id of ids){
        try {
          const existing=state.knowledge.find(item=>item.id===id);
          if(!existing)throw new HttpError(404,'资料已被删除，请刷新列表。');
          updates.set(id,governText({...validateKnowledge({...existing,...patch}),id,governance:markManual(existing,patch)},{plan:governanceConfig?.plan()}));
          results.push({kind:'text',id,status:'success'});
        } catch(error) {
          results.push({kind:'text',id,status:'failed',error:error instanceof HttpError?error.message:'资料更新失败，请重试。'});
        }
      }
      if(updates.size)commit({...state,knowledge:state.knowledge.map(item=>updates.get(item.id)||item)});
      return results;
    },
    async governKnowledge(id,{plan=governanceConfig?.plan(),modelProvider='local'}={}) {
      const existing=state.knowledge.find(item=>item.id===id);
      if(!existing)throw new HttpError(404,'资料已被删除，请刷新列表。');
      let item=governText(existing,{plan});
      if(gateway&&plan)item=await runGovernanceModels(item,[{content:existing.content}],plan,gateway,{modelProvider});
      const current=state.knowledge.find(item=>item.id===id);if(!current)throw new HttpError(404,'资料已被删除。');
      if(current!==existing)item=governText(current,{plan});
      commit({...state,knowledge:state.knowledge.map(old=>old.id===id?item:old)});return item;
    },
    async enrichImported(id,plan=governanceConfig?.plan()){
      const existing=state.knowledge.find(item=>item.id===id);
      if(!existing||!plan?.settings.autoOnImport||!plan.settings.allowModelOnImport||!gateway||existing.governance?.workflow?.revision!==plan.revision)return existing;
      const item=await runGovernanceModels(existing,[{content:existing.content}],plan,gateway,{modelProvider:'configured'});
      const current=state.knowledge.find(item=>item.id===id);if(current!==existing)return current;
      commit({...state,knowledge:state.knowledge.map(old=>old.id===id?item:old)});return item;
    },
    recordRun(run) {
      const tickets=run.needsHuman?[{
        id:randomUUID(),runId:run.id,question:run.question,reason:run.handoffReason || '知识资料不足，需要辅导员核实。',
        status:'open',note:'',createdAt:run.createdAt,profile:run.profile,
      },...state.tickets]:state.tickets;
      commit({...state,runs:[run,...state.runs].slice(0,500),tickets});
      return run;
    },
    deleteSession(sessionId) {
      commit({...state,runs:state.runs.filter(run => run.sessionId !== sessionId)});
    },
    feedback(id,rating) {
      if (!['helpful','unhelpful'].includes(rating)) throw new HttpError(400,'请选择有效的评价。');
      const run=state.runs.find(item=>item.id===id);
      if (!run) throw new HttpError(404,'找不到对话记录。');
      const updated={...run,feedback:rating};
      commit({...state,runs:state.runs.map(item=>item.id===id?updated:item)});return updated;
    },
    ticket(id,input) {
      if (!record(input) || !['open','resolved'].includes(input.status)) throw new HttpError(400,'待办状态无效。');
      const ticket=state.tickets.find(item=>item.id===id);
      if (!ticket) throw new HttpError(404,'找不到待办。');
      const updated={...ticket,status:input.status,note:field(input.note,'处理备注',2000),updatedAt:new Date().toISOString()};
      commit({...state,tickets:state.tickets.map(item=>item.id===id?updated:item)});return updated;
    },
  };
}

function matchingKnowledgeExcerpt(content,query,limit=3500) {
  if(content.length<=limit)return content;
  const score=text=>{
    const normalized=topicText(text);
    return query.filter(term=>normalized.includes(term)).length;
  };
  // Monthly notice collections include separately headed announcements. Select
  // the actual matching announcement instead of always showing the first one.
  const sections=content.split(/(?=^【[^】\r\n]+】)/m).filter(section=>section.trim());
  const ranked=sections.map((section,index)=>{
    let text=section.slice(0,limit),hits=score(text);
    for(let start=limit-550;start<section.length;start+=limit-550){
      const candidate=section.slice(start,start+limit),candidateHits=score(candidate);
      if(candidateHits>hits){text=candidate;hits=candidateHits;}
    }
    return {text,hits,index};
  }).sort((a,b)=>b.hits-a.hits||a.index-b.index);
  if(!ranked[0]?.hits)return content.slice(0,limit);
  let remaining=limit;
  const chosen=[];
  for(const entry of ranked){
    if(entry.hits<Math.ceil(ranked[0].hits*0.6)||remaining<150)break;
    const text=entry.text.slice(0,remaining).trim();
    chosen.push({...entry,text});
    remaining-=text.length+2;
  }
  return chosen.sort((a,b)=>a.index-b.index).map(entry=>entry.text).join('\n\n');
}

export function retrieveKnowledge(items,question,profile,agent,now=new Date()) {
  const date=new Date(now.getTime()+8*60*60*1000).toISOString().slice(0,10);
  const query=knowledgeTopics(question);
  if (!query.length) return [];
  return items.filter(item=>item.enabled && (!item.validFrom||item.validFrom<=date)
    && matchesKnowledgeScope(item,profile))
    .map(item=>{
      const haystack=topicText(item.title+' '+item.content);
      const score=query.filter(word=>haystack.includes(word)).length/query.length;
      return {...item,score};
    })
    .filter(item=>item.score>0 && item.score>=agent.threshold)
    .sort((a,b)=>b.score-a.score)
    .slice(0,agent.topK)
    .map(item=>{
      const historical=Boolean(item.validTo && item.validTo<date);
      return {id:item.id,title:item.title,source:item.source,
        excerpt:(historical?'【历史资料，已于 '+item.validTo+' 失效，以下内容仅供参考】\n':'')+matchingKnowledgeExcerpt(item.governance?.normalizedContent||item.content,query),
        category:item.category,score:item.score,validFrom:item.validFrom,validTo:item.validTo,historical};
    });
}

export function categorize(question) {
  const text=String(question || '');
  if (/心理|情绪|焦虑|抑郁|心理健康|心理测评|成长关怀/.test(text)) return knowledgeCategories[4];
  if (/安全|消防|诈骗|应急|火灾|防灾|治安|防骗/.test(text)) return knowledgeCategories[5];
  if (/党建|团学|入党|党员|党支部|团委|团员|思政|思想政治|学生会/.test(text)) return knowledgeCategories[6];
  if (/就业|求职|实习|招聘|简历|职业|生涯|升学|保研|考研/.test(text)) return knowledgeCategories[3];
  if (/奖学金|助学金|助学贷款|贷款|奖助|补助|资助|困难生|困难学生|评优|评奖|表彰|荣誉/.test(text)) return knowledgeCategories[1];
  if (/学业|课程|课表|选课|考试|补考|重修|论文|科研|创新|竞赛|比赛|大创|挑战杯|学分|绩点|学籍|毕业|学位|导师/.test(text)) return knowledgeCategories[2];
  if (/通知|公告|活动|讲座|截止|报名/.test(text)) return knowledgeCategories[7];
  return knowledgeCategories[0];
}

const legacyQuestionCategories=new Map([
  ['通知',knowledgeCategories[7]],['竞赛',knowledgeCategories[2]],['通讯录',knowledgeCategories[0]],
  ['办事流程',knowledgeCategories[0]],['常见问题',knowledgeCategories[0]],
]);

function runCategory(run) {
  if (typeof run.question==='string' && run.question.trim()) return categorize(run.question);
  if (knowledgeCategories.includes(run.category)) return run.category;
  return legacyQuestionCategories.get(run.category) || knowledgeCategories[0];
}

export function beijingDay(value) {
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) ? new Date(stamp + 8*3600000).toISOString().slice(0,10) : '';
}

export function activityInRange(items,{from,to}) {
  return items.filter(item => {
    const day = beijingDay(item.createdAt);
    return day && day >= from && day <= to;
  });
}

export function matchesAnalyticsScope(record,settings) {
  return scopes.every(key=>!settings[key] || settings[key]===record.profile?.[key]);
}

export function analytics(state) {
  const matches=record=>matchesAnalyticsScope(record,state.settings);
  const runs=state.runs.filter(matches);
  const byDay=new Map();
  for (const run of runs) {
    const date=beijingDay(run.createdAt);
    if (!date) continue;
    byDay.set(date,(byDay.get(date)||0)+1);
  }
  const activeStudents=new Set(runs.filter(run=>run.profile?.studentId).map(run=>JSON.stringify([...scopes.map(key=>run.profile[key]),run.profile.studentId]))).size;
  const categoryCounts=new Map(knowledgeCategories.map(name=>[name,0]));
  for (const run of runs) {
    const name=runCategory(run);
    categoryCounts.set(name,categoryCounts.get(name)+1);
  }
  const byCategory=[...categoryCounts].map(([name,count])=>({name,count}));
  return {
    totalRuns:runs.length,totalSessions:new Set(runs.map(run=>run.sessionId)).size,
    activeStudents,cohortSize:state.settings.cohortSize,coverage:Math.round(activeStudents/state.settings.cohortSize*10000)/100,
    unresolved:state.tickets.filter(ticket=>ticket.status==='open' && matches(ticket)).length,
    helpful:runs.filter(run=>run.feedback==='helpful').length,unhelpful:runs.filter(run=>run.feedback==='unhelpful').length,
    demoRuns:runs.filter(run=>run.mode==='demo').length,liveRuns:runs.filter(run=>run.mode==='live').length,
    failedRuns:runs.filter(run=>run.status==='error').length,
    byCategory,
    byDay:[...byDay].sort(([a],[b])=>a.localeCompare(b)).map(([date,count])=>({date,count})),
  };
}
