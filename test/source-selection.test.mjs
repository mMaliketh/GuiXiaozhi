import assert from 'node:assert/strict';
import {test} from 'node:test';
import {selectSources} from '../lib/source-selection.mjs';
import {webSources} from '../lib/web-search.mjs';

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
