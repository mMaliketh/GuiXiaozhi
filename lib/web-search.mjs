export function isPublicQuestion(question) {
  if (/院赛|校赛|校内选拔/.test(question)) return false;
  if(/本校|我校|本院|我院|我部|学部|我(?:们)?学校|加几分|加多少分|怎么加分|分值|计分|折算|(?:奖学金|助学金).*(?:申请|材料|截止|资格)|(?:学校|学院|大学).*(?:电话|手续|规定|政策|截止)/.test(question))return false;
  return /什么是|什么叫|是什么意思|有哪些(?:会议|期刊|竞赛)|介绍|解释|如何学习|怎么学习|怎么写|学习建议|职业规划|CCF|SCI|CSSCI|中科院分区|投稿|学术会议|国际会议/i.test(question);
}
export function webQuery(question) {
  // Search only the public topic, never the profile, retrieved files or history.
  if(/CCF/i.test(question))return 'CCF '+(/A类|CCF[-\s]?A|CCFA/i.test(question)?'A类 ':'')+'推荐国际学术会议和期刊 最新目录 '+(/人工智能|机器学习|深度学习/.test(question)?'人工智能 ':'')+'site:ccf.org.cn';
  if(/(?:\d[\s-]?){7,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|学号|身份证|学生档案|个人档案|我的成绩|心理咨询记录/i.test(question))return '';
  return question.replace(/https?:\/\/\S+/g,'').trim().slice(0,128);
}
export function needsWebSearch(question) {
  return /最新|今年|现在|目前|近期|有哪些|名单|目录|会议|期刊|联网|搜索|查一下|查询|新闻|推荐|报名/i.test(question);
}
export function webSources(results) {
  const seen=new Set(),sources=[];
  for(const item of results) {
    let url;try{url=new URL(item.url);}catch{continue;}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||/^(?:localhost|127\.|10\.|192\.168\.|\[|169\.254\.)/i.test(url.hostname)||seen.has(url.href))continue;
    seen.add(url.href);
    sources.push({id:'web-'+(sources.length+1),title:String(item.title||url.hostname).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,160),source:url.href,excerpt:[item.summary||item.snippet,item.content].filter(Boolean).join('\n\n').slice(0,12000),summary:String(item.summary||item.snippet||'').slice(0,1200),engine:'web',publishedAt:item.date||'',retrievedAt:new Date().toISOString()});
    if(sources.length>=20)break;
  }
  return sources;
}
