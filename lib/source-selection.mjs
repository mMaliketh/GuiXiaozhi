const stopWords = new Set(['什么','怎么','如何','哪些','多少','是否','可以','需要','一下','相关','关于','请问','我们','你们','这个','那个','当前','以及','还有']);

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

export function selectSources(candidates,question,{maximum=8,characterBudget=24000}={}) {
  const tokens=queryTokens(question);
  const historicalQuestion=/历史|往年|去年|以前|过往/.test(question);
  const groups=new Map();
  for (const [index,source] of candidates.entries()) {
    if (!source || !String(source.excerpt || source.summary || '').trim()) continue;
    const key=sourceIdentity(source);
    let group=groups.get(key);
    if (!group) {
      group={source,index,parts:[],seen:new Set(),hits:new Set(),native:0,hasScore:false};
      groups.set(key,group);
    }
    const excerpt=String(source.excerpt || source.summary || '').trim();
    if (!group.seen.has(excerpt)) {
      const excerptHits=tokens.filter(token=>excerpt.toLowerCase().includes(token)).length;
      const native=Number.isFinite(source.score)?Math.max(0,Math.min(1,source.score)):0;
      group.parts.push({id:source.id,page:source.page || 0,excerpt,order:index,
        relevance:excerptHits/Math.max(1,tokens.length)*0.4+native*0.6});
      group.seen.add(excerpt);
    }
    const haystack=(source.title+' '+excerpt).toLowerCase();
    for (const token of tokens) if (haystack.includes(token)) group.hits.add(token);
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
  const hasLexicalEvidence=scored.some(group=>group.hits.size);
  // Every document, including the leading candidate, must pass the relevance check.
  // Semantic fallback is useful only when the whole pool lacks literal query matches.
  const ranked=scored.filter(group=>group.hits.size || !hasLexicalEvidence &&
    (group.hasScore && group.native>=0.62 || group.source.engine==='web'))
    .sort((a,b)=>b.relevance-a.relevance ||
    (historicalQuestion ? Number(b.source.historical)-Number(a.source.historical) : Number(a.source.historical)-Number(b.source.historical)) ||
    a.index-b.index);
  if (!ranked.length) return [];

  const chosen=[], covered=new Set(), contentSeen=new Set();
  const strongest=ranked[0].relevance;
  for (const group of ranked) {
    const newHits=[...group.hits].filter(token=>!covered.has(token)).length;
    const close=group.relevance>=strongest*0.72;
    const complementary=newHits>0 && group.overlap>=0.12 && group.relevance>=strongest*0.45;
    const semantic=group.hasScore && group.native>=0.7 && group.relevance>=strongest*0.8;
    if (chosen.length && !(close && group.overlap>0 || complementary || semantic)) continue;
    const fingerprint=group.parts.map(part=>part.excerpt.replace(/【历史资料[^】]*】\s*/g,'').replace(/\s+/g,'')).join('\n');
    if (contentSeen.has(fingerprint)) continue;
    contentSeen.add(fingerprint);
    chosen.push(group);
    for (const hit of group.hits) covered.add(hit);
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
      parts.push({id:part.id,page:part.page,excerpt,order:part.order});
      remaining-=excerpt.length+30;
    }
    parts.sort((a,b)=>a.order-b.order);
    const pages=[...new Set(parts.map(part=>part.page).filter(Boolean))].sort((a,b)=>a-b);
    const passages=parts.map(({order,...part})=>part);
    const excerpt=passages.map(part=>(passages.length>1&&part.page?'【第 '+part.page+' 页】\n':'')+part.excerpt).join('\n\n');
    return {...group.source,excerpt,page:passages[0]?.page || group.source.page || 0,pages,passages,partCount:passages.length};
  });
}
