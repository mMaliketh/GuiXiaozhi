import assert from 'node:assert/strict';
import {test} from 'node:test';
import {eligibleHomeMaterials, homeQuestionLabels, matchingHomeMaterials} from '../public/home-questions.js';

const today = new Date('2026-12-01T02:00:00Z');
const school = '测试大学';
const profile = {school, college:'教育学部', major:'计算机'};
const question = '图书借阅到期可以怎样续借？';
const schoolGuide = {enabled:true, school, title:'借阅指南', recommendedQuestion:question};

test('首页按当前范围先列本专业和本院精选题，去重并限制数量', () => {
  const college = {...schoolGuide, college:profile.college, recommendedQuestion:'借用学部设备如何预约？'};
  const major = {...college, major:profile.major, recommendedQuestion:'实习申请表交到哪里？'};
  const other = {...major, college:'其他学院', recommendedQuestion:'其他学院去哪里报到？'};
  const files = {configured:true, publishedScopes:[major, other]};
  const matches = eligibleHomeMaterials([schoolGuide, college, {...college}], files, profile, school, today);
  assert.deepEqual(homeQuestionLabels(matches), [major.recommendedQuestion, college.recommendedQuestion]);
  assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials([college, schoolGuide], files, {school}, school, today)), [question]);
});

test('已停用、尚未生效、过期、未配置文件检索以及未设置推荐的问题都不展示', () => {
  const texts = [{...schoolGuide, enabled:false}, {...schoolGuide, validFrom:'2026-12-02'},
    {...schoolGuide, validTo:'2026-11-30'}, {...schoolGuide, recommendedQuestion:''}];
  const offline = {configured:false, publishedScopes:[schoolGuide]};
  assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials(texts, offline, profile, school, today)), []);
  assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials([{...schoolGuide, validTo:'2026-12-01'}], offline, profile, school, today)), [question]);
});

test('空库或没有适用资料时，首页没有推荐题', () => {
  for (const scope of [{}, {school:'华中师范大学'}, {school:'其他大学'}]) {
    assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials([], {}, scope, '', today)), []);
    assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials([schoolGuide], {}, scope, '', today)), []);
  }
});

test('只有对应的推荐问题匹配已选资料，其他问题继续走普通检索', () => {
  const materials = eligibleHomeMaterials([schoolGuide], {}, profile, school, today);
  assert.deepEqual(matchingHomeMaterials(materials, '请问，图书借阅到期可以怎样续借?'), [schoolGuide]);
  assert.deepEqual(matchingHomeMaterials(materials, '图书遗失如何赔偿？'), []);
});

test('仅校级咨询与培养层次同时约束首页题目', () => {
  const undergrad = {...schoolGuide, scopeLevel:'school', educationLevels:['undergraduate']};
  const college = {...undergrad, scopeLevel:'college', college:profile.college, educationLevels:['master'],
    recommendedQuestion:'学部研究生申请实践项目有哪些条件？'};
  const student = {...profile, educationLevel:'master', scopeMode:'school'};
  assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials([undergrad, college], {}, student, school, today)), []);
  assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials([undergrad, college], {}, {...student,scopeMode:'college'}, school, today)), [college.recommendedQuestion]);
});

const ccnu = '华中师范大学';
const college = '人工智能教育学部';
const undergraduateQuestion = '本科生放假回家或留校，怎么报备？';
const graduateQuestion = '生病或有事要请假，怎么申请？';
const scholarshipQuestion = '奖学金怎么评定？';
const hospitalQuestion = '去校医院看病，怎么挂号、要带什么？';
const dormQuestion = '想换宿舍，应该怎么办？';
const schoolRecord = {enabled:true, scopeLevel:'school', school:ccnu};
const holiday = {...schoolRecord,id:'holiday',title:'学校-2026-本科生假期留（离）校填写操作指南',educationLevels:['undergraduate']};
const safety = {...schoolRecord,id:'safety',title:'学校-2026-大学生暑期防范电信网络诈骗全攻略'};
const dorm = {...schoolRecord,id:'dorm',title:'学校-2026-华中师范大学宿舍异动申请表2026'};
const leave = {enabled:true,scopeLevel:'college',college,id:'leave',title:'学部-研究生智慧学工请假流程',educationLevels:['master','doctor']};
const bachelorAward = {...leave,id:'ba',educationLevels:['undergraduate'],source:'https://foaie.ccnu.edu.cn/info/1046/14813.htm'};
const masterAward = {...leave,id:'ma',educationLevels:['master'],title:'学部-2025-人工智能教育学部硕士研究生学业奖学金评定细则（2025年修订）'};
const hospital = {...schoolRecord,id:'clinic',title:'大学生医保指南',source:'https://hosp.ccnu.edu.cn/info/1122/6345.htm'};
const student = {school:ccnu, college, scopeMode:'college'};
const records = [leave, safety, dorm, holiday, masterAward, bachelorAward, hospital];
function eligible(scope, files=records) {
  return eligibleHomeMaterials([], {configured:true, publishedScopes:files}, scope, ccnu, today);
}

test('首页优先展示奖学金和就医，同一个奖学金问题只关联适用的评定细则', () => {
  for (const [selection,expected] of [['',['ba','ma']],['undergraduate',['ba']],['master',['ma']]]) {
    const entries = eligible({...student,educationLevel:selection});
    assert.deepEqual(homeQuestionLabels(entries), [scholarshipQuestion,hospitalQuestion]);
    const bindings = matchingHomeMaterials(entries, scholarshipQuestion);
    assert.deepEqual(bindings.map(item=>item.id),expected);
    assert.deepEqual(bindings.map(item=>item.questionEducationLevel),
      expected.map(id=>id==='ba' ? 'undergraduate' : 'master'));
  }
  assert.deepEqual(homeQuestionLabels(eligible({...student,educationLevel:'doctor'})),[hospitalQuestion,graduateQuestion]);
  assert.deepEqual(homeQuestionLabels(eligible({school:ccnu})),[hospitalQuestion,undergraduateQuestion]);
  assert.deepEqual(homeQuestionLabels(eligible({...student,educationLevel:'master'},[masterAward,leave])),[scholarshipQuestion,graduateQuestion]);
});

test('仅过期或没有经审核的校医院资料时，不展示就医题；防骗资料保持可检索', () => {
  const entries = eligible(student,[safety,{...hospital,validTo:'2026-09-01'},{...hospital,id:'other',source:'https://other.example/医保指南'}]);
  assert.deepEqual(homeQuestionLabels(entries),[]);
  assert.deepEqual(homeQuestionLabels(eligible(student,[{...hospital,source:'',sourcePage:hospital.source}])),[hospitalQuestion]);
});

test('有已发布的校级奖学金通知时，博士只关联硕博通用通知，不采用学部硕士细则', () => {
  const bachelors = {...schoolRecord,id:'ug',educationLevels:['undergraduate'],source:'https://zizhu.ccnu.edu.cn/info/1071/7066.htm'};
  const graduates = {...schoolRecord,id:'grad',educationLevels:['master','doctor'],source:'https://zizhu.ccnu.edu.cn/info/1071/7146.htm'};
  const files = [...records, bachelors, graduates];
  const forDoctor = eligible({...student,educationLevel:'doctor'}, files);
  assert.deepEqual(homeQuestionLabels(forDoctor),[scholarshipQuestion,hospitalQuestion]);
  assert.deepEqual(matchingHomeMaterials(forDoctor,scholarshipQuestion).map(item=>[item.id,item.questionEducationLevel]),[['grad','doctor']]);
  const schoolEntries = eligible({school:ccnu,scopeMode:'school'}, files);
  assert.deepEqual(matchingHomeMaterials(schoolEntries,scholarshipQuestion).map(item=>item.id),['ug','grad']);
});

test('复制资料只绑定一次，失效、未发布、其他学校和学院资料不能成为精选题', () => {
  const copy={...holiday,id:'copy',title:'本科生假期留（离）校填写操作指南 (2).pdf'};
  const entries=eligible(student,[copy, holiday,safety,leave]);
  assert.deepEqual(matchingHomeMaterials(entries,undergraduateQuestion).map(row=>row.id), ['holiday']);
  assert.deepEqual(homeQuestionLabels(eligible(student,[{...holiday,enabled:false},{...safety,validTo:'2026-11-30'}])),[]);
  assert.deepEqual(homeQuestionLabels(eligible({...student,school:'其他大学'})),[]);
  assert.deepEqual(homeQuestionLabels(eligible({...student,college:'其他学院',educationLevel:'master'})), [hospitalQuestion,dormQuestion]);
  assert.deepEqual(homeQuestionLabels(eligible({school:ccnu,scopeMode:'school',educationLevel:'master'},[leave])),[]);
  assert.deepEqual(homeQuestionLabels(eligible({...student,educationLevel:'master'},[holiday,safety])),[]);
  const replacement = {...safety,recommendedQuestion:'管理员自拟的反诈问题？'};
  assert.deepEqual(homeQuestionLabels(eligible(student,[replacement])),[replacement.recommendedQuestion]);
});
