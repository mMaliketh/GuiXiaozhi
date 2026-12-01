import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { counselorAgent } from './seeds.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function field(value, label, limit, required = false) {
  const normalized = value == null ? '' : typeof value === 'string' ? value.trim() : null;
  if (normalized === null || normalized.length > limit) {
    throw new HttpError(400, label + '须为不超过 ' + limit + ' 字符的文本。');
  }
  if (required && !normalized) throw new HttpError(400, '请填写' + label + '。');
  return normalized;
}

export function validateAgent(input, providers) {
  const provider = input?.provider;
  if (!providers.some(p => p.id === provider)) throw new HttpError(400, '请选择支持的模型供应商。');
  const offTopicMode = input.offTopicMode ?? 'brief';
  if (!['brief', 'guide', 'disabled'].includes(offTopicMode)) throw new HttpError(400, '题外话处理方式须为简短回答、引导回任务或关闭。');
  return {
    name: field(input.name, '智能体名称', 40, true),
    description: field(input.description, '简介', 120),
    provider,
    model: provider === 'demo' ? '' : field(input.model, '模型 ID', 120),
    prompt: field(input.prompt, '系统提示词', 8000, true),
    greeting: field(input.greeting, '开场白', 300),
    temperature: numeric(input.temperature, '温度', 0, 2, 0.3),
    maxTokens: numeric(input.maxTokens, '最大输出长度', 128, 8192, 2048, true),
    historyTurns: numeric(input.historyTurns, '历史轮数', 0, 10, 5, true),
    topK: numeric(input.topK, '检索条数', 1, 10, 5, true),
    threshold: numeric(input.threshold, '检索阈值', 0, 1, 0.08),
    workflowId: field(input.workflowId, '工作流 ID', 100),
    offTopicMode,
  };
}

export function numeric(value, label, min, max, fallback, integer=false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new HttpError(400, label + '须为 ' + min + ' 至 ' + max + ' 的' + (integer ? '整数。' : '数值。'));
  }
  return value;
}

export function openStore(filename) {
  let items;
  try {
    items = JSON.parse(readFileSync(filename, 'utf8'));
    if (!Array.isArray(items)) throw new Error('Invalid agent store');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    items = [{ ...counselorAgent }];
  }

  function commit(next) {
    mkdirSync(dirname(filename), { recursive: true });
    const temporary = filename + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(temporary, filename);
    } finally {
      rmSync(temporary, { force: true });
    }
    items = next;
  }

  return {
    list: () => items,
    create(value) {
      const item = { ...value, id: randomUUID() };
      commit([...items, item]);
      return item;
    },
    update(id, value) {
      if (!items.some(item => item.id === id)) throw new HttpError(404, '找不到这个智能体。');
      const item = { ...value, id };
      commit(items.map(old => old.id === id ? item : old));
      return item;
    },
    delete(id) {
      if (!items.some(item => item.id === id)) throw new HttpError(404, '找不到这个智能体。');
      commit(items.filter(item => item.id !== id));
    },
  };
}
