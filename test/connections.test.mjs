import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {createServer} from '../server.mjs';

async function fixture(t, {initialFile = '', ...options} = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'fangge-connections-'));
  const configFile = join(directory, '.env');
  await writeFile(configFile, initialFile);
  const servers = [];
  t.after(async () => {
    for (const server of servers) await new Promise(resolve => server.close(resolve));
    await rm(directory, {recursive:true, force:true});
  });
  async function start() {
    const server = createServer({dataFile:join(directory, 'agents.json'), configFile, env:{}, ...options});
    servers.push(server);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    return async (path, method = 'GET', body) => {
      const response = await fetch(base + '/api/' + path, {
        method,
        ...(body !== undefined && {headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}),
      });
      const raw = await response.text();
      return {status:response.status, raw, data:raw ? JSON.parse(raw) : null};
    };
  }
  return {configFile, start, request:await start()};
}

test('saving a provider updates status immediately, persists across restarts and preserves other config', async t => {
  const secret = 'test-only-deepseek-save-key';
  const {request, configFile, start} = await fixture(t, {
    initialFile:'# keep this comment\nPORT=9123\nCUSTOM_NOTE="keep this # value"\nARK_API_KEY=test-only-ark-key\n',
  });
  const saved = await request('providers/deepseek/config', 'POST', {apiKey:secret, model:'connection-test-model'});
  assert.equal(saved.status, 200);
  assert.equal(saved.data.id, 'deepseek');
  assert.equal(saved.data.configured, true);
  assert.equal(saved.data.defaultModel, 'connection-test-model');
  assert.ok(!saved.raw.includes(secret), 'A configuration response must never expose the API key');
  const current = await request('providers');
  assert.equal(current.data.find(p => p.id === 'deepseek').configured, true);
  assert.ok(!current.raw.includes(secret));
  const file = await readFile(configFile, 'utf8');
  const config = parseEnv(file);
  assert.equal(config.DEEPSEEK_API_KEY, secret);
  assert.equal(config.DEEPSEEK_MODEL, 'connection-test-model');
  assert.equal(config.PORT, '9123');
  assert.equal(config.CUSTOM_NOTE, 'keep this # value');
  assert.equal(config.ARK_API_KEY, 'test-only-ark-key');
  assert.ok(file.includes('# keep this comment'));
  const restarted = await start();
  const restored = (await restarted('providers')).data.find(p => p.id === 'deepseek');
  assert.equal(restored.configured, true);
  assert.equal(restored.defaultModel, 'connection-test-model');
});

test('blank key preserves a saved credential while a blank model restores the default', async t => {
  const secret = 'test-only-preserved-key';
  const {request, configFile} = await fixture(t);
  assert.equal((await request('providers/deepseek/config', 'POST', {apiKey:secret, model:'old-test-model'})).status, 200);
  const saved = await request('providers/deepseek/config', 'POST', {apiKey:'', model:''});
  assert.equal(saved.status, 200);
  assert.equal(saved.data.configured, true);
  assert.equal(saved.data.defaultModel, 'deepseek-flash');
  assert.equal(parseEnv(await readFile(configFile, 'utf8')).DEEPSEEK_API_KEY, secret);
});

test('connection test calls the configured model without knowledge or business context and does not create runs', async t => {
  const secret = 'test-only-connection-key';
  const calls = [];
  const {request} = await fixture(t, {
    upstreamFetch:async (url, options) => {
      calls.push({url, auth:options.headers.Authorization, payload:JSON.parse(options.body)});
      return Response.json({choices:[{message:{role:'assistant', content:'连接成功'}, finish_reason:'stop'}]});
    },
  });
  const agents = (await request('agents')).data;
  const agent = agents[0];
  await request('agents/' + agent.id, 'PUT', {...agent, prompt:'PRIVATE_CONTEXT_MUST_NOT_BE_SENT'});
  assert.equal((await request('providers/deepseek/config', 'POST', {apiKey:secret, model:'connection-test-model'})).status, 200);
  assert.equal((await request('workspace')).data.knowledge.length, 0);
  const result = await request('providers/deepseek/test', 'POST', {});
  assert.equal(result.status, 200);
  assert.equal(result.data.ok, true);
  assert.equal(result.data.provider, 'deepseek');
  assert.equal(result.data.model, 'connection-test-model');
  assert.equal(result.data.reply, '连接成功');
  assert.ok(Number.isFinite(result.data.durationMs) && result.data.durationMs >= 0);
  assert.ok(!result.raw.includes(secret));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(calls[0].auth, 'Bearer ' + secret);
  assert.equal(calls[0].payload.model, 'connection-test-model');
  assert.equal(calls[0].payload.stream, false);
  assert.ok(calls[0].payload.max_tokens <= 256);
  assert.ok(!JSON.stringify(calls[0].payload.messages).includes('PRIVATE_CONTEXT_MUST_NOT_BE_SENT'));
  assert.equal((await request('runs')).data.length, 0);
  assert.equal((await request('tickets')).data.length, 0);
});

test('unconfigured connection tests fail locally with a helpful error', async t => {
  const {request} = await fixture(t, {upstreamFetch:() => assert.fail('Missing credentials must stop locally')});
  const result = await request('providers/deepseek/test', 'POST', {});
  assert.equal(result.status, 409);
  assert.match(result.data.error, /密钥|API Key|DEEPSEEK_API_KEY/);
});

test('upstream connection failures preserve status guidance without returning secrets', async t => {
  const secret = 'test-only-error-secret';
  const {request} = await fixture(t, {
    upstreamFetch:async () => new Response('Request rejected for ' + secret, {status:401}),
  });
  await request('providers/deepseek/config', 'POST', {apiKey:secret});
  const result = await request('providers/deepseek/test', 'POST', {});
  assert.equal(result.status, 502);
  assert.match(result.data.error, /401/);
  assert.ok(!result.raw.includes(secret));
  assert.equal((await request('runs')).data.length, 0);
});

test('unsafe keys and unsupported providers cannot modify local config', async t => {
  const initialFile = '# no secrets in this fixture\nPORT=3000\n';
  const {request, configFile} = await fixture(t, {initialFile});
  for (const apiKey of ['valid\nARK_API_KEY=injected', 'valid\r\nINJECTED=yes', 'x'.repeat(513), "unescaped'quote", '密钥']) {
    const result = await request('providers/deepseek/config', 'POST', {apiKey});
    assert.equal(result.status, 400);
    assert.equal(await readFile(configFile, 'utf8'), initialFile);
  }
  assert.equal((await request('providers/deepseek/config', 'POST', {apiKey:'test-only-key', model:'x'.repeat(121)})).status, 400);
  for (const provider of ['demo', 'unknown']) {
    assert.ok([400,404].includes((await request('providers/' + provider + '/config', 'POST', {apiKey:'test-only-key'})).status));
  }
  assert.equal(await readFile(configFile, 'utf8'), initialFile);
});

test('reloading a changed file refreshes both models and key presence without restart', async t => {
  const {request, configFile} = await fixture(t);
  await writeFile(configFile, 'DEEPSEEK_API_KEY=test-only-file-key\nDEEPSEEK_MODEL=model-from-file\n');
  const loaded = await request('providers/reload', 'POST', {});
  assert.equal(loaded.status, 200);
  const first = loaded.data.find(p => p.id === 'deepseek');
  assert.equal(first.configured, true);
  assert.equal(first.defaultModel, 'model-from-file');
  assert.ok(!loaded.raw.includes('test-only-file-key'));
  await writeFile(configFile, 'PORT=3000\n');
  assert.equal((await request('providers/reload', 'POST', {})).status, 200);
  const removed = (await request('providers')).data.find(p => p.id === 'deepseek');
  assert.equal(removed.configured, false);
  assert.equal(removed.defaultModel, 'deepseek-flash');
});

test('empty knowledge explains that the selected real model was not called', async t => {
  const {request} = await fixture(t, {upstreamFetch:() => assert.fail('Empty knowledge must not send a model request')});
  const agent = (await request('agents')).data[0];
  await request('agents/' + agent.id, 'PUT', {...agent, provider:'deepseek'});
  const result = await request('run', 'POST', {agentId:agent.id, question:'教务处的联系电话是什么？', profile:{}});
  assert.equal(result.status, 200);
  assert.equal(result.data.modelCalls, 0);
  assert.match(result.data.answer, /^【未调用模型】/);
  assert.ok(!result.data.answer.includes('本地演示'));
  assert.equal(result.data.needsHuman, true);
});
