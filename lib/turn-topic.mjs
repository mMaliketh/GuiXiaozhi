import {isTimetableLookup,isTimetableFollowup} from './timetable.mjs';

const ambiguousEducationForm='calendar-or-credential';
const calendarOrCredential='你想查学校的校历（开学、放假安排），还是自己的学历证明（学信网学历信息）？';
const formSubjects={报名:/报名|竞赛|比赛|大赛|院赛|活动|参赛|考试/,申请:/申请|申报|审批|认定|奖学金|助学金|补助|休学|请假|换宿舍/,登记:/登记|注册|报到|报备/};

function educationFormIntent(question,prior) {
  const text=question.replace(/[，,。.!！?？\s]/g,'');
  const priorTopic=prior?.contextQuestion||prior?.question||'';
  if (/^(?:那|这)(?:张|份|个)学历表/.test(text)) {
    const calendar=/校历|学期安排/.test(priorTopic),credential=/学历证明|学信网|学历信息/.test(priorTopic);
    if (!prior?.clarificationKey && calendar!==credential) {
      return {kind:'followup',question:question.replace('学历表',calendar?'校历':'学历证明')};
    }
    return {kind:'clarify',key:ambiguousEducationForm,prompt:calendarOrCredential};
  }
  // A name that can refer to two different services should be resolved before retrieval.
  const bareForm=text.match(/^(.*?)学历表(?:格)?(?:是(?:什么|哪个)|在(?:哪[里儿]?)|怎么查|怎么找|哪里查|在哪下载|有吗|呢|吗|呀)?$/);
  if (bareForm) {
    const qualifier=bareForm[1].replace(/请问|请|我想|我指的是|我要找|帮我|怎么|如何|在哪[里儿]?|查[看询]?|看(?:一下)?|找(?:一下)?|一下|要|那么|那个|这个|那|我们?|本|华中师范大学|华中师大|学校|的/g,'');
    if (!qualifier) return {kind:'clarify',key:ambiguousEducationForm,prompt:calendarOrCredential};
  }
  if (prior?.clarificationKey!==ambiguousEducationForm) return;
  const choice=text.replace(/^(?:我|就|是|要|想|指的是?|问的是?|说的是?|指|问|说|查询|查|看|找|选择|选)+/,'').replace(/[啊呀呢]$/,'');
  if (/^(?:第?[一1]个|前者|前面(?:那个)?|第[一1]项|校历(?:表)?|(?:学校的?)?校历(?:表)?|开学(?:和|、)?放假(?:安排)?(?:的那个)?)$/.test(choice)){
    return {kind:'resolved',question:'学校校历和学期开学、放假安排在哪里查？'};
  }
  if (/^(?:第?[二2]个|后者|后面(?:那个)?|第[二2]项|(?:我的|个人)?学历证明|(?:学信网)?学历信息|学信网)$/.test(choice)){
    return {kind:'resolved',question:'个人学历证明和学信网学历信息在哪里查？'};
  }
  if (/^(?:就是)?(?:这个|那个|那张表|这张表|在哪[里儿]?查|具体在哪[里儿]?查)$/.test(choice)){
    return {kind:'clarify',key:ambiguousEducationForm,prompt:calendarOrCredential};
  }
}

function proceduralFollowup(text) {
  // Remove grammatical modifiers first, then check that the action has only
  // an unspecified object. An explicitly named scholarship or activity survives.
  const action=text.replace(/^(?:我们?|自己)/,'').replace(/^(?:还|也|又)/,'')
    .replace(/^(?:需不需要|要不要|可不可以|能不能|是否|必须|应该|应当|需要|可以|应|得|要|需|能)/,'')
    .replace(/^(?:线上|在线|线下|现场|当面|提前|另外|一并|分别|自行)/,'')
    .match(/^(?:提交|补充提交|上交|补交|递交|上传|交|提供|出示|准备|携带|带|打印|填写|填报|下载|领取|递送)(.*)$/);
  if (!action) return false;
  const object=action[1].replace(/哪几(?:项|份|个|种|张)|哪(?:个|种|些)|什么|几份|几张|多少|所有|这些|那些|相关|所需|其他|其它|电子版|纸质版|原件|复印件|材料|资料|文件|证明|附件|表格|表单|手续|清单|方式|要求|报名表|申请表|登记表|的|吗|呢|呀|啊|[?？！!，,。\s]/g,'');
  return !object;
}

export function resolveTurn(question,prior,{directMatch,publicIntent,degree,isGeneral}) {
  const ambiguous=educationFormIntent(question,prior);
  if (ambiguous) return ambiguous;
  const topic=prior?.contextQuestion||prior?.question;
  if (prior?.clarificationKey==='form-owner' && !/[?？]|怎么|如何|哪[里儿]|是否|要不要|我想知道|换个|另外/.test(question)) {
    const form=Object.keys(formSubjects).find(term=>prior.question.includes(term));
    if (form && formSubjects[form].test(question)) return {kind:'resolved',question:question+'：'+prior.question};
  }
  if (directMatch || question===topic || isTimetableLookup(question) || prior?.clarificationKey ||
      /^(?:换个(?:话题|问题)|另(?:外|一个问题)|顺便问|还有个问题|再问个问题)/.test(question)) return {kind:'new'};
  if (topic && isTimetableLookup(topic) && isTimetableFollowup(question)) return {kind:'followup'};
  if (publicIntent) return {kind:'new'};
  if (topic && degree) return {kind:'followup'};
  const text=question.replace(/^(?:那(?:么)?|所以|具体|请问)[，,、\s]*/, '');
  // A bare form has no owner in the current question. Verify the immediately
  // preceding topic can actually have this kind of form before inheriting it.
  const form=/^(?:(?:这个|那个|这份|那份|这张|那张|该|其)的?)?(报名|申请|登记)(表格?)?(?:[在从]哪|去哪里|在哪|怎么|如何|给谁|交给|何时|什么时候|哪天|几号|截止|要|能|需|呢|[？?]|$)/.exec(text);
  if (form) {
    const previousSubjects=[topic,prior?.question].join(' ');
    if (formSubjects[form[1]].test(previousSubjects)) return {kind:'followup'};
    return {kind:'clarify',key:'form-owner',prompt:form[2]?'你想查哪项业务的'+form[1]+'表？告诉我活动或事项名称，我可以帮你找对应的表格。':'你想了解哪项活动或业务的'+form[1]+'安排？'};
  }
  if (!topic) return {kind:'new'};
  const continuation=/^(?:它|这(?:个|些|是|份|张)|那(?:个|份|张)|该(?:项|表)|刚才|上面|前面|继续|还有|还要|还需|要带|要交|交给谁|发给谁|谁负责|要找谁|要去哪|需不需要|需要|(?:需|要)满足|要准备|要不要|什么时候|何时|多久|多少钱|在哪|去哪|几号|几点|有多少|如果|能否|可以吗|怎么办|怎么申请|怎么提交|怎么操作|举个例子|第[一二三两123]种|是哪个网站)/.test(text);
  const evidenceReference=/分值表|计分表|评分表|具体.*(?:分值|分数|表格)|(?:你|我).*(?:看不到|看到|没看到|找不到)|(?:pdf|文档|资料|原文|附件|表格).*(?:里|中|有|写|内容)|但是.*有/i.test(text);
  const subject=text.replace(/申请|办理|手续|审批|资格|材料|证明|办公室|受理|工作时间|截止|期限|政策|规定|制度|电话|联系|号码|报名|收费/g,'');
  // “要带什么材料？” is elliptical. “去校医院要带什么材料？” names its own subject.
  return {kind:proceduralFollowup(text) || (continuation||evidenceReference) && isGeneral(subject)?'followup':'new'};
}

export function topicHistory(previous,topic) {
  let start=previous.length;
  while (start>0) {
    const run=previous[start-1];
    if ((run.contextQuestion||run.question)!==topic || run.clarificationKey) break;
    start--;
    if (run.question===topic || run.resolvedTopic) break;
  }
  return previous.slice(start);
}

export function searchWithinTopic(topic,history,question) {
  const root=/现在|当前|今年|本年度|最新/.test(question)?topic.replace(/历史|往年|去年|以前|过往/g,''):topic;
  const last=history.at(-1)?.question;
  const detail=last && last!==topic && !history.at(-1).resolvedTopic ? [last] : [];
  return [root,...detail,question].join('\n');
}
