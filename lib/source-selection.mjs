const stopWords = new Set(['什么','怎么','如何','哪些','多少','是否','可以','需要','一下','相关','关于','请问','我们','你们','这个','那个','当前','以及','还有']);
const broadCampusTerms = new Set(['学生','同学','大学','学院','学部','通知','工作','信息','有关','个人','证明','报名','提交']);

function queryTokens(question) {
  const normalized = String(question || '').toLowerCase()
    .replace(/ccf[-\s]?a\b/gi,'ccf a')
    .replace(/什么是|是什么意思|有哪些|请问|帮我|告诉我|的|了|吗|呢|呀|啊|和|与|及/g,' ');
  const tokens = new Set();
  for (const part of normalized.match(/[a-z0-9_-]+|[\p{Script=Han}]+/gu) || []) {
    if (/^[a-z0-9_-]+$/.test(part)) {
      if (part.length > 1) tokens.add(part);
    } else if (part.length < 3) {
      if (!stopWords.has(part)) tokens.add(part);
    } else {
      for (let index=0;index<part.length-1;index++) {
        const word=part.slice(index,index+2);
        if (!stopWords.has(word)) tokens.add(word);
      }
    }
  }
  return [...tokens].slice(0,80);
}

// Students use 看病 in questions while notices often use 就医、就诊 or 门诊.
// Keep these as a searchable topic even when the literal wording differs.
export function topicText(text) {
  return text.toLowerCase()
    .replace(/校医院|医务室/g,' 校医院 ')
    .replace(/心理健康测评|心理普测|心理健康普查/g,' 心理测评 ')
    .replace(/看病|就医|就诊|门诊|挂号|接诊/g,' 就诊 ');
}

export function knowledgeTopics(question) {
  // Split on procedural and conversational wording before generating bigrams,
  // so e.g. the 么流 in 什么流程 cannot become evidence for a topic.
  const subject=topicText(question)
    .replace(/华中师范大学|华中师大|学校|本科生|硕士(?:研究生)?|博士(?:研究生)?|研究生|大学生/g,' ')
    .replace(/(?:在|去)哪(?:里|儿)?(?:可以|能够|能)?(?:查看|查询|找到|查|看|找)?|(?:哪里|哪儿)(?:可以|能够|能)?(?:查看|查询|找到|查|看|找)|(?:从|通过)哪个入口/g,' ')
    .replace(/^(?:我是说|我说的是|我指的是|我的意思是|我想问的是)/,' ')
    .replace(/什么时候|什么是|是什么|想知道|告诉我|我想|想要|请问|请教|什么|怎么|如何|是否|哪些|多少|可以/g,' ')
    .replace(/流程|步骤|手续|材料(?!学|科学|工程)|申请(?!表|书)|需要|准备|办理|完成|操作|提交|登录|填写|填报|查询|查看|入口|具体|相关|要求|规定/g,' ')
    .replace(/\b(?:the|how|what|where|do|does|is|are|at|to|of|for|in|i|need|procedure|process)\b/gi,' ');
  return queryTokens(subject).filter(token=>token.length>=2);
}

export function sourceIdentity(source) {
  if (source.documentId) return 'file:'+source.documentId;
  const value=source.originalUrl || source.source;
  try {
    const url=new URL(value);
    if (['http:','https:'].includes(url.protocol)) {
      url.hash='';
      for (const key of [...url.searchParams.keys()]) if (/^utm_|^fbclid$|^spm$/i.test(key)) url.searchParams.delete(key);
      url.searchParams.sort();
      return 'url:'+url.href;
    }
  } catch {}
  return 'record:'+String(source.id || source.title || value);
}

export function selectSources(candidates,question,{maximum=8,characterBudget=24000,reviewed=false,strictTopic=false}={}) {
  const tokens=queryTokens(question);
  const allTopics=knowledgeTopics(question);
  const distinctive=allTopics.filter(term=>!broadCampusTerms.has(term));
  const topics=distinctive.length ? distinctive : allTopics;
  const historicalQuestion=/历史|往年|去年|以前|过往/.test(question);
  const groups=new Map();
  for (const [index,source] of candidates.entries()) {
    if (!source || !String(source.excerpt || source.summary || '').trim()) continue;
    const key=sourceIdentity(source);
    let group=groups.get(key);
    if (!group) {
      group={source,index,parts:[],seen:new Set(),hits:new Set(),topicHits:new Set(),native:0,hasScore:false};
      groups.set(key,group);
    }
    const excerpt=String(source.excerpt || source.summary || '').trim();
    if (!group.seen.has(excerpt)) {
      const excerptHits=tokens.filter(token=>excerpt.toLowerCase().includes(token)).length;
      const native=Number.isFinite(source.score)?Math.max(0,Math.min(1,source.score)):0;
      group.parts.push({id:source.id,page:source.page || 0,excerpt,order:index,ordinal:Number.isInteger(source.ordinal)?source.ordinal:index,kind:source.kind||'text',revision:source.revision,
        relevance:excerptHits/Math.max(1,tokens.length)*0.4+native*0.6});
      group.seen.add(excerpt);
    }
    const haystack=(source.title+' '+excerpt).toLowerCase();
    for (const token of tokens) if (haystack.includes(token)) group.hits.add(token);
    const content=topicText(excerpt);
    const title=topicText(source.title||'');
    for (const term of topics) {
      if (title.includes(term)||content.includes(term)) group.topicHits.add(term);
    }
    if (Number.isFinite(source.score)) {
      group.hasScore=true;
      group.native=Math.max(group.native,Math.max(0,Math.min(1,source.score)));
    }
  }
  const scored=[...groups.values()].map(group=>{
    const overlap=group.hits.size/Math.max(1,tokens.length);
    const relevance=group.hasScore ? group.native*0.6+overlap*0.4 : overlap*0.7+0.3/(1+group.index*0.15);
    return {...group,overlap,relevance};
  });
  const requiredBodyMatches=topics.length>1 ? 2 : 1;
  const matchesTopic=group=>group.topicHits.size>=requiredBodyMatches;
  const hasTopicalEvidence=scored.some(matchesTopic);
  // A body-only match on 学历 in a competition notice does not establish
  // that the document answers a question about 学历表 or 学历证明.
  const ranked=scored.filter(group=>reviewed || matchesTopic(group) || !strictTopic && !hasTopicalEvidence && topics.length &&
    (group.source.engine==='lancedb' && group.native>=0.72 || group.source.engine==='web' && !group.hits.size))
    .sort((a,b)=>b.relevance-a.relevance ||
    (historicalQuestion ? Number(b.source.historical)-Number(a.source.historical) : Number(a.source.historical)-Number(b.source.historical)) ||
    a.index-b.index);
  if (!ranked.length) return [];

  const chosen=[], covered=new Set(), contentSeen=new Set();
  const strongest=ranked[0].relevance;
  for (const group of ranked) {
    const newHits=[...group.topicHits].filter(token=>!covered.has(token)).length;
    const close=group.relevance>=strongest*0.72;
    const complementary=newHits>0 && group.overlap>=0.12 && group.relevance>=strongest*0.45;
    const semantic=group.hasScore && group.native>=0.7 && group.relevance>=strongest*0.8;
    if (chosen.length && !(close && group.overlap>0 || complementary || semantic)) continue;
    const fingerprint=group.parts.map(part=>part.excerpt.replace(/【历史资料[^】]*】\s*/g,'').replace(/\s+/g,'')).join('\n');
    if (contentSeen.has(fingerprint)) continue;
    contentSeen.add(fingerprint);
    chosen.push(group);
    for (const hit of group.topicHits) covered.add(hit);
    if (chosen.length>=maximum) break;
  }
  const allowance=Math.max(1500,Math.floor(characterBudget/chosen.length));
  return chosen.map(group=>{
    const relevant=group.parts.slice().sort((a,b)=>b.relevance-a.relevance || a.order-b.order).slice(0,6);
    const parts=[];
    let remaining=allowance;
    for(const part of relevant){
      if(remaining<100)break;
      const excerpt=part.excerpt.slice(0,Math.max(0,remaining-30));
      parts.push({id:part.id,page:part.page,excerpt,order:part.order,ordinal:part.ordinal,kind:part.kind,revision:part.revision,relevance:part.relevance});
      remaining-=excerpt.length+30;
    }
    const previewPassages=parts.slice().sort((a,b)=>b.relevance-a.relevance||a.order-b.order).map(({order,relevance,...part})=>part);
    parts.sort((a,b)=>a.page-b.page||a.ordinal-b.ordinal||a.order-b.order);
    const pages=[...new Set(parts.map(part=>part.page).filter(Boolean))].sort((a,b)=>a-b);
    const passages=parts.map(({order,relevance,...part})=>part);
    const excerpt=passages.map(part=>(passages.length>1&&part.page?'【第 '+part.page+' 页】\n':'')+part.excerpt).join('\n\n');
    return {...group.source,excerpt,page:passages[0]?.page || group.source.page || 0,pages,passages,previewPassages,partCount:passages.length};
  });
}
