import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';
import {studentAgentPrompt,studentGreeting,studentFallback,specialistPrompts,withStudentStyle} from '../lib/student-style.mjs';
test('student identity and response instructions prefer concise answers and purposeful tables',()=>{
  assert.match(studentAgentPrompt,/智能辅导员/);assert.match(studentAgentPrompt,/Markdown表格/);assert.match(studentAgentPrompt,/先直接回答/);assert.match(studentAgentPrompt,/最多出现一次/);
  assert.match(studentFallback,/辅导员或班级干部咨询/);assert.match(studentGreeting,/你的智能辅导员/);
  assert.ok(!studentGreeting.includes('先填写学校、学院、专业和年级'));
  const combined=withStudentStyle('自定义提示词');assert.equal(withStudentStyle(combined),combined);
  assert.match(specialistPrompts['review-guide'],/不.*堆砌/);
});
test('three-role requests receive student-facing instructions while tables remain in saved answers',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'student-style-test-')),calls=[];
  const answer='主要看以下方面：\n\n| 年级 | 评定依据 |\n| --- | --- |\n| 一年级 | 录取成绩 |\n| 其他年级 | 学业、科研等 |\n\n**先确认自己的年级**，再核对对应要求。[1]';
  const server=createServer({dataFile:join(dir,'agents.json'),env:{DEEPSEEK_API_KEY:'synthetic-key'},upstreamFetch:async(_url,{body})=>{calls.push(JSON.parse(body));return Response.json({choices:[{message:{content:answer}}]});}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  async function req(path,method='GET',data){const res=await fetch(base+'/api/'+path,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});assert.equal(res.ok,true);return await res.json();}
  const [agent]=await req('agents');await req('agents/'+agent.id,'PUT',{...agent,provider:'deepseek'});
  await req('knowledge','POST',{title:'合成奖学金示例',category:'办事流程',content:'奖学金一年级按录取成绩，其他年级按学业科研等方面评定。',enabled:true});
  const run=await req('run','POST',{agentId:agent.id,question:'奖学金按年级如何评定？',profile:{}});
  assert.equal(calls.length,3);
  for(const c of calls){
    assert.match(c.messages[0].content,/【面向学生的答复规范】/);
    assert.match(c.messages[0].content,/仅有词语重合/);
  }
  assert.match(calls[2].messages[0].content,/人工咨询建议最多一次/);assert.equal(run.answer,answer);
  const history=await req('runs');assert.equal(history[0].answer,answer);
  for(const asset of ['/answer-renderer.js','/vendor/marked.esm.js','/vendor/purify.es.mjs']){const response=await fetch(base+asset);assert.equal(response.status,200);assert.match(response.headers.get('Content-Type'),/javascript/);}
});
