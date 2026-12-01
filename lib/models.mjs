import { HttpError, field, validateAgent } from './agents.mjs';
import {webSources} from './web-search.mjs';

export function createGateway(env, upstreamFetch) {
  const options = [
    { id: 'demo', name: '本地演示', model: '' },
    {
      id: 'deepseek', name: 'DeepSeek', keyName: 'DEEPSEEK_API_KEY',
      url: 'https://api.deepseek.com/chat/completions',
      model: env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash',
    },
    {
      id: 'doubao', name: '豆包 · 火山方舟', keyName: 'ARK_API_KEY',
      url: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
      model: env.ARK_MODEL?.trim() || 'doubao-seed-2-1-pro-260915',
    },
  ];
  const providers = options.map(p => ({
    id: p.id, name: p.name, defaultModel: p.model, configured: !p.keyName || Boolean(env[p.keyName]?.trim()),
  }));

  async function completion(provider, model, messages, stream, signal = new AbortController().signal, parameters = {}) {
    const config = options.find(p => p.id === provider && p.keyName);
    if (!config) throw new HttpError(400, '请选择一个已接入的模型。');
    const key = env[config.keyName]?.trim();
    if (!key) throw new HttpError(409, '请在「模型接入」中填写并保存 ' + config.name + ' 的 API Key（' + config.keyName + '）。');
    let response;
    const timeout = AbortSignal.timeout(95000);
    try {
      response = await upstreamFetch(config.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || config.model, messages, stream,
          max_tokens: parameters.maxTokens ?? (stream ? 4096 : 3000),
          ...(parameters.temperature !== undefined && {temperature: parameters.temperature}),
          ...(config.id === 'deepseek' && { thinking: { type: 'disabled' } }),
        }),
        redirect: 'error',
        signal: AbortSignal.any([signal, timeout]),
      });
    } catch {
      if (signal.aborted) throw new HttpError(499, '本次运行已取消。');
      if (timeout.aborted) throw new HttpError(504, config.name + ' 响应超时，请重试。');
      throw new HttpError(502, '无法连接到 ' + config.name + '，请检查本机网络后重试。');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const tip = {
        400: '请核对模型 ID 和模型配置。',
        401: '请检查 API Key 是否有效。',
        402: '请检查账户余额或模型额度。',
        403: '请检查 API Key 是否有权调用这个模型。',
        404: '请检查模型 ID 或推理接入点 ID。',
        429: '请检查调用额度，或稍后重试。',
      }[response.status] || '请稍后重试。';
      throw new HttpError(502, config.name + ' 返回 ' + response.status + '。' + tip);
    }
    return response;
  }

  return {
    providers,
    async search(query,signal) {
      const key=env.DEEPSEEK_API_KEY?.trim();
      if(!key)throw new HttpError(409,'联网搜索需先保存 DeepSeek 密钥。');
      let response;
      try{response=await upstreamFetch('https://api.deepseek.com/v1/tools/search',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({query,count:5,need_content:true}),redirect:'error',signal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(25000)])});}
      catch{throw new HttpError(503,'联网搜索连接失败或超时。');}
      if(!response.ok){await response.body?.cancel().catch(()=>{});throw new HttpError(502,'联网搜索返回 '+response.status+'，请检查网络、密钥权限或账户额度。');}
      let result;try{result=await response.json();}catch{throw new HttpError(502,'联网搜索结果格式异常。');}
      if(!Array.isArray(result.results))throw new HttpError(502,'联网搜索未返回有效结果。');
      return webSources(result.results);
    },
    async complete(agent, messages, signal, onDelta) {
      const response = await completion(agent.provider,agent.model,messages,Boolean(onDelta),signal,agent);
      if (onDelta && response.headers.get('Content-Type')?.startsWith('text/event-stream')) {
        if (!response.body) throw new HttpError(502,'模型没有返回可显示的回答。');
        const metadata={truncated:false,usage:null};
        const parts=[];
        for await (const part of visibleText(response.body,metadata)) {
          await onDelta(part);
          parts.push(part);
        }
        return {text:parts.join(''),...metadata};
      }
      let result;
      try { result=await response.json(); } catch { throw new HttpError(502,'模型返回了无法解析的回答。'); }
      const content=result.choices?.[0]?.message?.content;
      if (typeof content!=='string' || !content.trim()) throw new HttpError(502,'模型没有返回可显示的回答。');
      const finish=result.choices?.[0]?.finish_reason;
      if (finish && finish!=='stop' && finish!=='length') throw new HttpError(502,'模型未正常完成回答，请修改问题后重试。');
      return {text:content,usage:result.usage || null,truncated:finish==='length'};
    },
    async chat(agent, messages, signal) {
      if (agent.provider === 'demo') return demoReply(agent, messages);
      const upstream = await completion(agent.provider, agent.model, [
        { role: 'system', content: agent.prompt }, ...messages,
      ], true, signal, agent);
      if (!upstream.body || !upstream.headers.get('Content-Type')?.startsWith('text/event-stream')) {
        await upstream.body?.cancel().catch(() => {});
        throw new HttpError(502, '模型没有返回可用的对话流，请核对模型配置。');
      }
      return visibleText(upstream.body);
    },
    async generate(provider, brief, signal) {
      const option = providers.find(p => p.id === provider);
      const response = await completion(provider, '', [
        { role: 'system', content: '你是智能体配置设计助手。把用户的需求变成可直接编辑的智能体草稿。只输出一个合法 JSON 对象，不添加 Markdown 或解释。字段：name（简洁名称，40 字符内）、description（简介，120 字符内）、prompt（可执行的系统提示词，8000 字符内）、greeting（开场白，300 字符内）。提示词应写清任务、工作步骤和回答方式，并避免编造信息。使用用户的语言。' },
        { role: 'user', content: brief },
      ], false, signal);
      try {
        const result = await response.json();
        const content = result.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
        const draft = JSON.parse(content);
        return validateAgent({
          name: draft.name, description: draft.description, prompt: draft.prompt, greeting: draft.greeting,
          provider, model: option.defaultModel,
        }, providers);
      } catch {
        throw new HttpError(502, '模型没有返回完整的智能体草稿，请换一种描述或重试。');
      }
    },
  };
}

export function validateMessages(input) {
  if (!Array.isArray(input) || !input.length || input.length > 21 || input.length % 2 === 0) {
    throw new HttpError(400, '请提供有效的多轮对话。');
  }
  return input.map((item, index) => {
    const role = index % 2 === 0 ? 'user' : 'assistant';
    if (item?.role !== role) throw new HttpError(400, '对话消息顺序有误。');
    return { role, content: field(item.content, '对话消息', 12000, true) };
  });
}

async function* demoReply(agent, messages) {
  const question = messages.at(-1).content;
  const excerpt = [...question].slice(0, 100).join('') + ([...question].length > 100 ? '…' : '');
  const turns = (messages.length + 1) / 2;
  const lines = [
    '【本地演示】这是预设回复，未调用模型。\n\n',
    '「' + agent.name + '」收到了第 ' + turns + ' 轮消息：“' + excerpt + '”。\n\n',
    '你可以在左侧修改智能体的名称、提示词和开场白。要让提示词生成真实回复，请前往「模型接入」配置 DeepSeek 或豆包，然后在左侧切换模型。',
  ];
  for (const line of lines) yield line;
}

async function* visibleText(body,metadata={}) {
  let lineBuffer = '';
  let data = [];
  let finish = '';
  let heardText = false;
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    lineBuffer += chunk;
    if (lineBuffer.length > 1_000_000) throw new HttpError(502, '模型返回了异常大的数据片段。');
    let end;
    while ((end = lineBuffer.indexOf('\n')) !== -1) {
      const line = lineBuffer.slice(0, end).replace(/\r$/, '');
      lineBuffer = lineBuffer.slice(end + 1);
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      if (line || !data.length) continue;
      const event = data.join('\n');
      data = [];
      if (event === '[DONE]') {
        if (!heardText) throw new HttpError(502, '模型没有返回可显示的回答。');
        return;
      }
      let packet;
      try { packet=JSON.parse(event); } catch { throw new HttpError(502,'模型返回了无法解析的回答。'); }
      if (packet.error) throw new HttpError(502, '模型在生成过程中返回错误，请重试。');
      if (packet.usage) metadata.usage=packet.usage;
      const choice = packet.choices?.[0];
      const part = choice?.delta?.content;
      if (typeof part === 'string' && part) {
        heardText ||= Boolean(part.trim());
        yield part;
      }
      finish = choice?.finish_reason || finish;
      metadata.truncated=finish==='length';
      if (finish && !['length', 'stop'].includes(finish)) {
        throw new HttpError(502, '模型没有完成回答，请修改输入后重试。');
      }
    }
  }
  if (!heardText || !finish) throw new HttpError(502, '模型响应中断或没有返回可显示的回答。');
}
