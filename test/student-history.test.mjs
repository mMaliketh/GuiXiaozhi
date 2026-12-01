import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createServer} from '../server.mjs';

test('student history returns only matching sessions and supports continuing a saved session',async t => {
  const directory = await mkdtemp(join(tmpdir(),'student-history-'));
  const server = createServer({dataFile:join(directory,'agents.json'),env:{}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const get = path => fetch(base+path);
  const profile = {college:'计算机学院',major:'软件工程',studentId:'学生甲'};
  const run = async (question,extra={}) => {
    const response = await fetch(base+'run',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({agentId:'counselor',profile,question,...extra}),
    });
    assert.equal(response.status,200);
    return response.json();
  };
  const first = await run('你好');
  const second = await run('谢谢');
  const anotherStudent = await run('你是谁',{profile:{...profile,studentId:'学生乙'}});
  await run('你好',{profile:{...profile,major:'人工智能'}});
  const followUp = await run('你能做什么',{sessionId:first.sessionId});
  const query = new URLSearchParams({agentId:'counselor',...profile});
  const list = await (await get('runs?'+query)).json();
  assert.deepEqual(list,[
    {sessionId:first.sessionId,title:first.question,updatedAt:followUp.createdAt},
    {sessionId:second.sessionId,title:second.question,updatedAt:second.createdAt},
  ]);
  query.set('q',followUp.question);
  const search = await (await get('runs?'+query)).json();
  assert.deepEqual(search.map(item => item.sessionId),[first.sessionId]);
  assert.deepEqual(search[0].match,{runId:followUp.id,role:'user',excerpt:followUp.question});
  query.set('q',anotherStudent.question);
  assert.deepEqual(await (await get('runs?'+query)).json(),[]);
  query.delete('q');
  query.set('sessionId',first.sessionId);
  const transcript = await (await get('runs?'+query)).json();
  assert.deepEqual(transcript.map(record => record.id),[first.id,followUp.id]);
  assert.equal(followUp.sessionId,first.sessionId);
  query.set('sessionId',anotherStudent.sessionId);
  assert.equal((await get('runs?'+query)).status,404);
  query.delete('sessionId');
  query.delete('studentId');
  assert.deepEqual(await (await get('runs?'+query)).json(),[]);
  assert.equal((await get('runs?college=测试')).status,400);
  assert.equal((await (await get('runs')).json()).length,5);
  const remove = () => fetch(base+'runs?'+query,{method:'DELETE'});
  assert.equal((await remove()).status,400);
  query.set('studentId',profile.studentId);
  query.set('sessionId',anotherStudent.sessionId);
  assert.equal((await remove()).status,404);
  query.set('sessionId',first.sessionId);
  assert.equal((await remove()).status,204);
  assert.equal((await get('runs?'+query)).status,404);
  assert.equal((await remove()).status,404);
  query.delete('sessionId');
  assert.deepEqual((await (await get('runs?'+query)).json()).map(item => item.sessionId),[second.sessionId]);
  const stored = JSON.parse(await readFile(join(directory,'workspace.json'),'utf8'));
  assert.equal(stored.runs.length,3);
  assert(stored.runs.some(record => record.id === anotherStudent.id));
  assert(!stored.runs.some(record => record.sessionId === first.sessionId));
});
