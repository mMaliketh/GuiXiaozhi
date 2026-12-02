import assert from 'node:assert/strict';
import {test} from 'node:test';
import {selectSources} from '../lib/source-selection.mjs';
import {webSources} from '../lib/web-search.mjs';
import {retrieveKnowledge} from '../lib/workspace.mjs';

test('a passing mention of education level in a competition notice is not evidence about an academic record form',()=>{
  const contest={id:'contest',title:'关于举办大学生职业规划大赛院赛的通知',engine:'lancedb',score:0.467,
    excerpt:'就业赛道面向已获得本科学历的学生。请在报名系统填写信息，并提交获奖证明。'};
  assert.deepEqual(selectSources([contest],'学校的学历表'),[]);
  const guide={id:'form',title:'校务服务办事指南',score:0.42,excerpt:'如需学历证明，请登录学信档案查询。'};
  assert.deepEqual(selectSources([contest,guide],'学历证明在哪里看').map(i=>i.id),['form']);
  const other={id:'aid',title:'困难学生认定通知',score:0.55,excerpt:'提交个人信息及困难家庭的相关证明。'};
  const chsi={id:'chsi',title:'学信网学历注册备案表',score:0.7,excerpt:'登录学信网学信档案申请个人学历证明。'};
  assert.deepEqual(selectSources([contest,other,chsi],'个人学历证明和学信网学历信息在哪里查？').map(i=>i.id),['chsi']);
});

test('where-to-look wording does not supply a topic match for a different student document',()=>{
  const wrong={id:'contest',title:'竞赛获奖名单在哪里看',engine:'lancedb',score:0.46,excerpt:'获奖名单在网页公示。'};
  const guide={id:'library',title:'学校服务指南',score:0.44,excerpt:'登录后可以查询个人借阅证的状态。'};
  assert.deepEqual(selectSources([wrong,guide],'借阅证在哪里看').map(i=>i.id),['library']);
});

test('sharing the word 学生 in titles does not pull a competition notice into a student ID question',()=>{
  const contest={id:'contest',title:'全国大学生职业规划大赛院赛',score:0.48,excerpt:'参赛学生须在截止日期前报名。'};
  const idGuide={id:'guide',title:'学生证补办指南',score:0.56,excerpt:'学生证补办可以在门户申请。'};
  assert.deepEqual(selectSources([contest],'学生证在哪里补办'),[]);
  assert.deepEqual(selectSources([contest,idGuide],'学生证在哪里补办').map(i=>i.id),['guide']);
});

test('an independent question about the campus clinic does not cite unrelated procedures',()=>{
  const question='去校医院看病什么流程？';
  const candidates=[
    {id:'contest',title:'职业规划大赛通知',engine:'lancedb',score:0.456,excerpt:'院赛流程包括材料审核和现场比赛。'},
    {id:'award',title:'国家奖学金评选方案',engine:'lancedb',score:0.447,excerpt:'本次评选流程为个人申请、学部审核。'},
    {id:'leave',title:'学生请假指南',score:0.2,excerpt:'病假超过三天须提供医院诊断证明。'},
  ];
  assert.deepEqual(selectSources(candidates,question),[]);
  const clinic={id:'guide',title:'医务室门诊指南',score:0.5,excerpt:'携证到导诊台登记，候诊后由医生接诊。'};
  assert.deepEqual(selectSources([...candidates,clinic],question).map(source=>source.id),['guide']);
  const items=[...candidates,clinic].map(source=>({...source,enabled:true,category:'办事流程',content:source.excerpt}));
  const results=retrieveKnowledge(items,question,{}, {topK:5,threshold:0.08});
  assert.deepEqual(selectSources(results,question).map(source=>source.id),['guide']);
});

test('generic application language cannot turn an unrelated award or dorm notice into library evidence',()=>{
  const materials=[
    {id:'dorm',title:'学生宿舍管理办法',score:0.55,excerpt:'办理申请需要填写申请表并提交材料。'},
    {id:'library',title:'图书借阅须知',score:0.4,excerpt:'在图书馆的个人账号中完成续借。'},
  ];
  assert.deepEqual(selectSources(materials,'在学校，图书续借的申请流程和材料是什么？').map(source=>source.id),['library']);
});

test('the student audience alone does not connect a new question to a previous award or contest topic',()=>{
  const sources=[
    {id:'award',title:'本科生国家奖学金评选办法',score:0.65,excerpt:'本科生可以申请本奖项。'},
    {id:'holiday',title:'学生假期管理',score:0.4,excerpt:'放假后留校须先通过智慧学工报备。'},
  ];
  assert.deepEqual(selectSources(sources,'本科生放假想要留校怎么报备？').map(item=>item.id),['holiday']);
});

test('multiple chunks from one file become one document without losing table and page evidence',()=>{
  const fragments=[
    {id:'file-1',documentId:'file',title:'行政服务',score:0.9,page:2,excerpt:'学生工作办公室主任李老师，电话67867917。',fileUrl:'/api/file-knowledge/documents/file/download'},
    {id:'file-2',documentId:'file',title:'行政服务',score:0.88,page:3,excerpt:'学生工作办公室研究生事务电话67866915。',fileUrl:'/api/file-knowledge/documents/file/download'},
    {id:'file-3',documentId:'file',title:'行政服务',score:0.87,page:3,excerpt:'学生工作办公室研究生事务电话67866915。',fileUrl:'/api/file-knowledge/documents/file/download'},
  ];
  const selected=selectSources(fragments,'学生工作办公室主任和研究生事务电话是多少？');
  assert.equal(selected.length,1);
  assert.equal(selected[0].partCount,2);
  assert.deepEqual(selected[0].pages,[2,3]);
  assert.match(selected[0].excerpt,/67867917/);
  assert.match(selected[0].excerpt,/67866915/);
});

test('complementary evidence can retain several files while unrelated candidates are dropped',()=>{
  const candidates=[
    {id:'award',title:'奖学金办理',score:0.9,excerpt:'奖学金申请需要成绩单，具体办理材料请对照申请表。'},
    {id:'phone',title:'学生工作办公室电话',score:0.8,excerpt:'学生工作办公室的咨询电话为67867917。'},
    {id:'dorm',title:'宿舍管理',score:0.5,excerpt:'宿舍晚上十一点熄灯。'},
    {id:'parking',title:'校园停车',score:0.4,excerpt:'车辆进入停车场后请停入车位。'},
    {id:'library',title:'图书馆',score:0.4,excerpt:'借阅图书需要校园卡。'},
  ];
  const selected=selectSources(candidates,'奖学金申请需要什么材料，学生工作办公室电话是多少？');
  assert.deepEqual(selected.map(source=>source.id),['award','phone']);
  assert.equal(selectSources(candidates.slice(2),'奖学金申请需要什么材料？').length,0);
});

test('selection preserves expired evidence when it is the relevant available source',()=>{
  const source={id:'old',title:'2024年奖学金办法',score:0.8,excerpt:'奖学金申请需要申请表和成绩单。',historical:true,validTo:'2024-09-30'};
  assert.equal(selectSources([source],'奖学金申请需要什么材料？')[0].historical,true);
  const current={...source,id:'current',historical:false,validTo:'',title:'现行奖学金办法'};
  assert.deepEqual(selectSources([source,current],'奖学金申请需要什么材料？').map(item=>item.id),['current']);
  assert.deepEqual(selectSources([current,source],'往年的奖学金申请需要什么材料？').map(item=>item.id),['old']);
});

test('web candidates are normalized and selected by topic rather than filled to five',()=>{
  const candidates=webSources([
    {url:'https://www.ccf.org.cn/ai/?utm_source=a',title:'CCF 人工智能会议目录',content:'CCF 推荐人工智能学术会议包括 AAAI、IJCAI。'},
    {url:'https://www.ccf.org.cn/ai/',title:'CCF 人工智能会议目录',content:'CCF 人工智能会议中还包括相关领域会议。'},
    {url:'https://example.org/weather',title:'天气预报',content:'今天气温20度。'},
    {url:'https://example.org/food',title:'美食推荐',content:'当地餐厅菜单。'},
  ]);
  const selected=selectSources(candidates,'CCF-A有哪些人工智能会议？');
  assert.equal(selected.length,1);
  assert.equal(selected[0].engine,'web');
  assert.equal(selected[0].partCount,2);
});

test('a high-scoring but unrelated leading candidate is excluded before choosing evidence',()=>{
  const selected=selectSources([
    {id:'parking',title:'校园停车',score:0.99,excerpt:'停车场有300个停车位，入口位于东侧。'},
    {id:'phone',title:'学生工作办公室',score:0.3,excerpt:'学生工作办公室电话67867917。'},
  ],'学生工作办公室电话是多少？');
  assert.deepEqual(selected.map(source=>source.id),['phone']);
});

test('relevant table evidence later in a file keeps its page metadata after fragment selection',()=>{
  const fragments=Array.from({length:9},(_,index)=>({
    id:'file-'+index,documentId:'file',title:'奖学金评定细则',page:index+1,score:0.9-index*0.02,
    excerpt:index===8?'论文加分表：CCF-A 论文每篇加15分。':'本页说明评定工作的一般安排。',
  }));
  const selected=selectSources(fragments,'CCF-A论文加分是多少？');
  assert.equal(selected.length,1);
  assert.match(selected[0].excerpt,/每篇加15分/);
  assert(selected[0].pages.includes(9));
  assert(selected[0].passages.some(part=>part.page===9&&part.excerpt.includes('15分')));
});

test('retrieved notice excerpts include matching sections beyond the first 3500 characters',()=>{
  const item={id:'monthly-notices',title:'2026年9月通知',category:'通知',enabled:true,
    content:'【其他通知】\n'+'无关活动安排。'.repeat(700)+'\n【校园地助学贷款】\n校园地助学贷款通过资助服务平台申请，完成资料提交后等待审核。'};
  const result=retrieveKnowledge([item],'校园地助学贷款怎么申请？',{}, {topK:5,threshold:0.08});
  assert.equal(result.length,1);
  assert.match(result[0].excerpt,/【校园地助学贷款】/);
  assert.match(result[0].excerpt,/通过资助服务平台申请/);
  assert.ok(!result[0].excerpt.startsWith('【其他通知】'));
});

test('a single overlapping word in a title cannot substitute for a specific assessment topic',()=>{
  const results=selectSources([
    {id:'lecture',title:'研究生心理健康主题讲座',source:'讲座',excerpt:'讲座介绍情绪管理和心理调适。',score:0.65},
    {id:'guide',title:'心理测评系统操作指导',source:'手册',excerpt:'心理测评通过学生系统完成并提交。',score:0.65}
  ],'研究生秋季心理测评怎么完成');
  assert.deepEqual(results.map(source=>source.id),['guide']);
});
