import {readFileSync,writeFileSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {parseEnv} from 'node:util';
import {HttpError,field} from './agents.mjs';
import {createGateway} from './models.mjs';

const variables = {
  deepseek: {key:'DEEPSEEK_API_KEY', model:'DEEPSEEK_MODEL'},
  doubao: {key:'ARK_API_KEY', model:'ARK_MODEL'},
};

function readConfigText(filename) {
  try { return readFileSync(filename,'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return '';
    throw new HttpError(500,'无法读取本机配置文件，请检查 .env 文件权限。');
  }
}

export function readEnvironment(filename) {
  return parseEnv(readConfigText(filename));
}

function replaceVariable(text,name,value) {
  // Existing quoted values may span lines; replace the whole assignment.
  const expression = new RegExp('^(?:export[ \\t]+)?' + name + '[ \\t]*=[ \\t]*(?:"[^"]*"|\'[^\']*\'|[^\\r\\n]*)(?:[ \\t]*#[^\\r\\n]*)?', 'gm');
  const assignment = name + "='" + value + "'";
  if (expression.test(text)) return text.replace(expression, () => assignment);
  return text + (text && !text.endsWith('\n') ? '\n' : '') + assignment + '\n';
}

export function createConnections(filename,env,upstreamFetch) {
  const baseline = {...env};
  let current = createGateway({...baseline,...readEnvironment(filename)},upstreamFetch);
  const gateway = {
    get providers() { return current.providers; },
    complete: (...args) => current.complete(...args),
    chat: (...args) => current.chat(...args),
    generate: (...args) => current.generate(...args),
    search: (...args) => current.search(...args),
  };
  function provider(id) {
    if (!Object.hasOwn(variables,id)) throw new HttpError(400,'请选择 DeepSeek 或豆包进行配置和连接测试。');
    return gateway.providers.find(item=>item.id===id);
  }
  function reload() {
    current = createGateway({...baseline,...readEnvironment(filename)},upstreamFetch);
    return gateway.providers;
  }
  return {
    gateway, reload,
    save(id,input) {
      provider(id);
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400,'模型配置格式无效。');
      if (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || input.apiKey.length>512 || /[^\x20-\x7e]|'/.test(input.apiKey))) {
        throw new HttpError(400,'API Key 格式无效：请填写完整的单行英文密钥，不要附带引号。');
      }
      const apiKey = input.apiKey?.trim();
      if (apiKey && /\s/.test(apiKey)) throw new HttpError(400,'API Key 中不能包含空格。');
      const model = input.model === undefined ? undefined : field(input.model,'模型 ID',120);
      if (model && !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(model)) throw new HttpError(400,'模型 ID 格式无效，请填写供应商提供的模型标识。');
      let text = readConfigText(filename);
      const keys = variables[id];
      if (apiKey) text = replaceVariable(text,keys.key,apiKey);
      if (model !== undefined) text = replaceVariable(text,keys.model,model);
      mkdirSync(dirname(filename),{recursive:true});
      const temporary = filename + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(temporary,text,{mode:0o600,flag:'wx'});
        renameSync(temporary,filename);
      } catch {
        throw new HttpError(500,'无法保存本机配置，请检查 .env 文件是否可写。');
      } finally {
        rmSync(temporary,{force:true});
      }
      reload();
      return provider(id);
    },
    async test(id,signal) {
      const connection = provider(id);
      if (!connection.configured) throw new HttpError(409,'尚未配置 '+connection.name+' 的 API Key。请先填写密钥并保存，再测试连接。');
      const started = Date.now();
      const result = await gateway.complete({
        provider:id,model:connection.defaultModel,maxTokens:128,temperature:0,
      },[
        {role:'system',content:'你正在执行模型 API 连接测试。请简短回答，不需要其他信息。'},
        {role:'user',content:'请只回复：连接成功。'},
      ],signal);
      return {ok:true,provider:id,model:connection.defaultModel,reply:result.text,durationMs:Date.now()-started};
    },
  };
}
