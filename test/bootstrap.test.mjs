import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from '../server.mjs';
import {eligibleHomeMaterials,homeQuestionLabels} from '../public/home-questions.js';

test('large library bootstraps with compact scope and recommendation data without transferring file metadata or content',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'counselor-bootstrap-'));const root=join(dir,'file-knowledge');await mkdir(root);
  const common={enabled:true,scopeLevel:'school',school:'华中师范大学',college:'',major:'',grade:'',educationLevels:[],validFrom:'',validTo:'',processing:{run:'DONE',chunkCount:1}};
  const files=Array.from({length:2543},(_,i)=>({...common,id:'id-'+i,title:'普通资料 '+i,source:'https://example.edu.cn/'+i,governance:{version:1,modelNotes:[{review:'详细审核'.repeat(200)}]}}));
  files[20].source='https://hosp.ccnu.edu.cn/info/1122/6345.htm';files[30].recommendedQuestion='校园卡怎么充值？';
  files[40]={...files[40],scopeLevel:'college',college:'人工智能教育学部',educationLevels:['master']};
  await writeFile(join(root,'manifest.json'),JSON.stringify(files));
  const server=createServer({dataFile:join(dir,'agents.json'),env:{}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const full=await (await fetch(base+'/api/file-knowledge/status')).json();const res=await fetch(base+'/api/bootstrap');assert.equal(res.status,200);const text=await res.text();const boot=JSON.parse(text);
  assert.ok(text.length<30000,'first request should be small even with thousands of files');assert.equal(boot.fileKnowledge.publishedDocumentCount,2543);assert.ok(boot.fileKnowledge.publishedScopes.length<10);
  const profile={school:common.school,educationLevel:'master',scopeMode:'school'};
  assert.deepEqual(homeQuestionLabels(eligibleHomeMaterials([],boot.fileKnowledge,profile,common.school)),homeQuestionLabels(eligibleHomeMaterials([],full,profile,common.school)));
  assert.ok(boot.fileKnowledge.publishedScopes.some(s=>s.college==='人工智能教育学部'));assert.ok(boot.fileKnowledge.publishedScopes.some(s=>s.id==='id-30'));
  assert.ok(boot.workspace.knowledge.every(k=>!Object.hasOwn(k,'content')&&!Object.hasOwn(k,'governance')));
  const response=await fetch(base+'/api/file-knowledge/status',{headers:{'Accept-Encoding':'gzip'}});assert.equal(response.headers.get('content-encoding'),'gzip');assert.equal((await response.json()).publishedDocumentCount,2543);
  const identity=await fetch(base+'/api/file-knowledge/status',{headers:{'Accept-Encoding':'gzip;q=0'}});assert.equal(identity.headers.get('content-encoding'),null);await identity.arrayBuffer();
  const asset=await fetch(base+'/studio.js',{headers:{'Accept-Encoding':'gzip'}});assert.equal(asset.headers.get('content-encoding'),'gzip');assert.match(await asset.text(),/api\('bootstrap'/);
});
