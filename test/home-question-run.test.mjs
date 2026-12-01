import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from '../server.mjs';

async function setup(t) {
  const directory=await mkdtemp(join(tmpdir(),'home-question-'));
  const server=createServer({dataFile:join(directory,'agents.json'),env:{},
    upstreamFetch:()=>assert.fail('Home questions must use local evidence')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  });
  const api=async(path,method='GET',input)=>{
    const form=input instanceof FormData;
    const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method,headers:form?{}:{'Content-Type':'application/json'},body:form?input:JSON.stringify(input),
    });
    const data=await result.json();
    assert.ok(result.ok,JSON.stringify(data));
    return data;
  };
  return {api,run:(question,profile={})=>api('run','POST',{agentId:'counselor',question,profile})};
}

test('empty knowledge does not supply built-in college or university evidence',async t=>{
  const {run}=await setup(t);
  for (const question of ['奖学金怎么评定？','去校医院看病，怎么挂号、要带什么？',
    '华中师大本科生在哪里查选课和考试通知？','华中师大研究生院的各部门联系方式在哪查？']) {
    const result=await run(question, {school:'华中师范大学'});
    assert.deepEqual(result.sources, []);
  }
});

test('recommended wording reaches its reviewed text and excludes unrelated, expired and other-college material',async t=>{
  const {api,run}=await setup(t);
  const recommendedQuestion='借阅要带哪张卡？';
  const template={title:'借阅凭证',content:'凭有效校园一卡通登记。',category:'常见问题',enabled:true,
    scopeLevel:'college',college:'测试学院',recommendedQuestion};
  const current=await api('knowledge','POST',template);
  await api('knowledge','POST',{...template,content:'只接受旧款绿卡。',validTo:'2001-12-31'});
  await api('knowledge','POST',{...template,content:'使用紫卡。',college:'其他学院'});
  const result=await run(recommendedQuestion,{college:'测试学院'});
  assert.equal(result.route,'knowledge');
  assert.deepEqual(result.sources.map(source=>source.id),[current.id]);
  assert.match(result.answer,/校园一卡通/);
  assert.doesNotMatch(result.answer,/旧款绿卡|紫卡/);
  const other=await run(recommendedQuestion,{});
  assert.deepEqual(other.sources,[]);
});

test('the scholarship card retrieves the reviewed file and text for each applicable degree', {timeout:90000},async t=>{
  const {api,run}=await setup(t);
  const question='奖学金怎么评定？';
  const scope={school:'华中师范大学',college:'人工智能教育学部'};
  const title='学部-2025-人工智能教育学部硕士研究生学业奖学金评定细则（2025年修订）';
  const path='file-knowledge/documents';
  const form=new FormData();
  form.set('file',new Blob(['硕士新生学业奖学金按入学成绩评定。'],{type:'text/plain'}),'硕士奖学金.txt');
  form.set('metadata',JSON.stringify({...scope,title,scopeLevel:'college',educationLevels:['master'],category:'通知'}));
  const {document:{id}}=await api(path,'POST',form);
  for (let i=0;i<180;i++) {
    const {documents:[document]}=await api(path);
    if (document.processing.run==='DONE') break;
    assert.notEqual(document.processing.run,'FAIL',document.processing.message);
    await delay(250);
  }
  await api(path+'/'+id,'PUT',{enabled:true});
  const bachelor=await api('knowledge','POST',{...scope,title:'本科生国家奖学金、国家励志奖学金评选方案',
    content:'本科生国家奖学金先审核评选资格，再由培养单位组织评审。',source:'https://foaie.ccnu.edu.cn/info/1046/14813.htm',
    scopeLevel:'college',educationLevels:['undergraduate'],category:'通知'});
  const result=await run(question,{...scope,scopeMode:'college'});
  assert.equal(result.route,'knowledge');
  assert.deepEqual(new Set(result.sources.map(item=>item.documentId || item.id)),new Set([id,bachelor.id]));
  assert.equal(result.profile.educationLevel,'');
  const master=await run(question,{...scope,scopeMode:'college',educationLevel:'master'});
  assert.deepEqual(master.sources.map(item=>item.documentId),[id]);
  const undergrad=await run(question,{...scope,scopeMode:'college',educationLevel:'undergraduate'});
  assert.deepEqual(undergrad.sources.map(item=>item.id),[bachelor.id]);
});
