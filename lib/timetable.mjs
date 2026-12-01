import {educationKeys,educationLabels,matchesKnowledgeScope} from '../public/knowledge-scope.js';

const scheduleWords=/课程表|课表|课程安排|上课(?:安排|时间|地点|教室)/;
const accessWords=/查|看|找|进入|打开|入口|网址|链接|登录|登陆|在哪|哪里|哪儿|几点|第几节/;
const levelsByName={本科:['undergraduate'],硕士:['master'],博士:['doctor'],研究生:['master','doctor']};

export function isTimetableLookup(text='') {
  if (!scheduleWords.test(text) || /制作|做一个|模板|安排一[张份]|设计|排一[下份张]|上传|提交|申请调课|课表冲突/.test(text)) return false;
  return accessWords.test(text) || /^(?:请问)?(?:我的|本学期的?)?(?:课表|课程表)[呢啊吗？?！!\s]*$/.test(text);
}

export function isTimetableFollowup(text) {
  return /^(?:那(?:么)?|请问)?[，,\s]*(?:(?:我是|我读|我是读|我想问|如果是)?(?:本科生?|研究生|[硕博]士(?:研究生|生)?)|(?:具体|登录|登陆|查询)?(?:入口|链接|网址)|(?:怎么|如何)(?:登录|登陆|进去|打开))(?:的|在|是|怎么查|哪[里儿]?|是什么|在哪[里儿]?)?[呢呀啊吗？?！!。\s]*$/.test(text);
}

function requestedLevels(text) {
  const names=text.match(/本科|硕士(?:研究生)?|博士(?:研究生)?|研究生/g) || [];
  return [...new Set(names.flatMap(name=>levelsByName[name.replace(/^(硕士|博士)研究生$/,'$1')]))];
}

export function timetableLevels(profile,history,question) {
  for (const text of [question,...history.map(run=>run.question).reverse()]) {
    const levels=requestedLevels(text);
    if (levels.length) return levels;
  }
  return profile.educationLevel ? [profile.educationLevel] : educationKeys;
}

// A guide must connect a timetable to a lookup service. A notice requiring a student
// to submit a printed timetable for a competition is not a timetable lookup guide.
export function timetableEvidence(item) {
  const title=item.title||'';
  const text=item.content||item.excerpt||'';
  if (/^[^。\n]*(?:查询|查看|指南|入口|操作|智慧教务|教务系统|事务大厅)[^。\n]*$/.test(title) && scheduleWords.test(title)) return true;
  return text.split(/[\n。；;]/).some(line=>scheduleWords.test(line) &&
    /登录|登陆|点击|进入|教务系统|教务管理系统|智慧教务|网上事务大厅|信息门户/.test(line));
}

export function timetableGuides(items,profile,levels) {
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  return items.flatMap(item=>{
    if (!item.enabled || item.validFrom>today || (item.validTo && item.validTo<today) || !timetableEvidence(item)) return [];
    const educationLevel=levels.find(level=>matchesKnowledgeScope(item,{...profile,educationLevel:level}));
    return educationLevel ? [{...item,questionEducationLevel:educationLevel}] : [];
  });
}

export function timetableFallback(levels) {
  const bachelor=levels.includes('undergraduate'),graduate=levels.includes('master')||levels.includes('doctor');
  const terms=[bachelor?'“教务”':'',graduate?'“研究生培养”':''].filter(Boolean).join('或');
  return '目前还没有能核实的个人课表直达入口。你可以先从学校官网进入校园门户，登录后搜索“课表”或“课程表”；没有结果时，试试搜索'+terms+'，再查看学生个人服务。'+
    (bachelor && graduate?'本科生和研究生的入口可能不同，你也可以告诉我你的培养层次。':'');
}

export function timetableInstruction(levels) {
  return '\n这是个人课表入口查询，本轮查询对象为'+levels.map(level=>educationLabels[level]).join('、')+'。按本轮资料区分本科和研究生的入口；某层次缺少依据时，说明其入口待核实。仅列有依据的入口与操作，附可点击的官方链接和对应来源，不推测登录后个人课程和地点。';
}
