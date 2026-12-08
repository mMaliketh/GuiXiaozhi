import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';
import {workspaceSeed} from '../lib/seeds.mjs';
import {analytics,categorize} from '../lib/workspace.mjs';
import {knowledgeCategories} from '../public/knowledge-categories.js';
import {activityDates,trendBuckets} from '../public/activity.js';

test('activity endpoints use inclusive Beijing dates for runs, tickets, and statistics',async t => {
  const directory = await mkdtemp(join(tmpdir(),'counselor-activity-'));
  const state = workspaceSeed();
  state.runs = [
    {id:'first',category:'通知',createdAt:'2026-11-23T16:00:00.000Z'},
    {id:'last',category:'旧类别',createdAt:'2026-11-24T15:59:59.999Z'},
    {id:'after',category:'竞赛',createdAt:'2026-11-24T16:00:00.000Z'},
    {id:'before',category:'通知',createdAt:'2026-11-23T15:59:59.999Z'},
  ];
  state.tickets = [{id:'ticket',status:'open',createdAt:state.runs[0].createdAt},
    {id:'outside',status:'open',createdAt:state.runs[2].createdAt}];
  Object.assign(state.runs[0],{sessionId:'same-session',feedback:'unhelpful',answer:'这条回答需要改进。'});
  Object.assign(state.runs[2],{sessionId:'other-session',feedback:'unhelpful'});
  Object.assign(state.runs[3],{sessionId:'same-session',answer:'此前的回答。'});
  const workspaceFile = join(directory,'workspace.json');
  await writeFile(workspaceFile,JSON.stringify(state));
  const server = createServer({dataFile:join(directory,'agents.json'),workspaceFile,env:{}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  });
  const base = 'http://127.0.0.1:'+server.address().port+'/api/activity/';
  const range = '?from=2026-11-24&to=2026-11-24';
  const [runs,tickets,stats] = await Promise.all(['runs','tickets','analytics'].map(async name => (await fetch(base+name+range)).json()));
  assert.deepEqual(runs.items.map(run => run.id),['first','last']);
  assert.deepEqual(tickets.items.map(ticket => ticket.id),['ticket']);
  assert.equal(stats.totalRuns,2);
  assert.equal(stats.unresolved,1);
  assert.deepEqual(stats.byDay,[{date:'2026-11-24',count:2}]);
  assert.equal(stats.byCategory.reduce((sum,item) => sum+item.count,0),2);
  assert.deepEqual(stats.byCategory.map(item=>item.name),knowledgeCategories);
  assert.equal(stats.byCategory[0].count,1);
  assert.equal(stats.byCategory[7].count,1);
  assert.deepEqual((await (await fetch(base+'feedback'+range+'&rating=unhelpful')).json()).map(row=>row.id),['first']);
  const transcript = await (await fetch(base+'feedback'+range+'&rating=unhelpful&runId=first')).json();
  assert.deepEqual(transcript.map(row=>row.id),['before','first']);
  assert.equal(transcript[1].feedback,'unhelpful');
  assert.equal((await fetch(base+'feedback'+range+'&rating=unhelpful&runId=after')).status,404);
  assert.equal((await fetch(base+'analytics?from=2026-02-30&to=2026-11-24')).status,400);
});

test('question distribution uses the eight knowledge categories for new and historical runs',()=>{
  const questions=[
    '宿舍维修怎么申请','学业奖学金申请条件','选课与科研创新怎么安排','实习就业招聘信息',
    '心理测评与焦虑咨询','校园消防安全应急','入党和团委活动','校内活动通知',
  ];
  assert.deepEqual(questions.map(categorize),knowledgeCategories);
  const state=workspaceSeed();
  state.runs=questions.map((question,index)=>({id:String(index),question,category:'常见问题',
    createdAt:'2026-12-08T00:00:00.000Z'}));
  const stats=analytics(state);
  assert.deepEqual(stats.byCategory,knowledgeCategories.map(name=>({name,count:1})));
});

test('date presets cross Beijing midnight and chart buckets preserve totals and zero days',() => {
  const now = Date.parse('2026-11-24T16:00:00.000Z');
  assert.deepEqual(activityDates('7d',now),{from:'2026-11-19',to:'2026-11-25'});
  assert.deepEqual(activityDates('12m',now),{from:'2025-11-26',to:'2026-11-25'});
  const data = [{date:'2026-11-23',count:2},{date:'2026-11-25',count:1}];
  assert.deepEqual(trendBuckets(data,{from:'2026-11-23',to:'2026-11-25'}).buckets.map(row=>row.count),[2,0,1]);
  for (const range of [{from:'2026-10-01',to:'2026-11-25'},{from:'2026-01-01',to:'2026-11-25'}]) {
    assert.equal(trendBuckets(data,range).buckets.reduce((sum,row)=>sum+row.count,0),3);
  }
});
