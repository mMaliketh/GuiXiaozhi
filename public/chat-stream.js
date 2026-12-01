// Adapt old saved notices at the student-facing boundary only. Keep audit records verbatim.
export function studentReplyPresentation(run) {
  const answer = run.answer || '';
  const marker = /^((?:\*\*参考提醒：[^\n]*以下内容仅供参考。\*\*\r?\n\r?\n)?)(【未调用模型】|【本地演示 · [^】\r\n]+】)(?:\r?\n|$)/;
  const legacy = marker.exec(answer);
  const noModel = run.modelCalls === 0 || (run.modelCalls == null &&
    (run.mode === 'demo' || (!run.mode && Boolean(legacy))));
  const demo = noModel && legacy?.[2].startsWith('【本地演示');
  const statusLabel = noModel ? (demo ? '本地演示 · 未调用模型' : '未调用模型') : '';
  const reason = run.knowledgeStatus?.reason;
  return {
    body:noModel && legacy ? answer.replace(marker, '$1') : answer,
    statusLabel,
    showScopeAction:run.route === 'clarify' && !run.clarificationKey && ['missing_scope','scope_mismatch'].includes(reason),
  };
}

export async function readChatRun(response, onDelta) {
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || '请求失败（' + response.status + '）');
  }
  if (response.headers.get('Content-Type')?.includes('application/json')) return response.json();
  if (!response.body) throw new Error('回答传输中断，请重新提问。');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      buffer += decoder.decode(value, {stream:!done});
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'error') throw new Error(event.message || '回答生成失败。');
        if (event.type === 'delta' && typeof event.text === 'string') onDelta(event.text);
        if (event.type === 'done' && typeof event.run?.answer === 'string') return event.run;
      }
      if (done) throw new Error('回答传输中断，请重新提问。');
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Some workflows supply tokens, others supply a complete reviewed answer.
// Pace both through the same single timer; avoid replaying text already shown.
export function createAnswerReveal(paint, immediate = () => false) {
  let target = '', shown = '', timer, finish, disposed = false;
  function tick() {
    timer = undefined;
    if (disposed) return;
    const remaining = target.length - shown.length;
    if (remaining > 0) {
      const step = Math.max(2, Math.ceil(remaining / (finish ? 10 : 17)));
      let end = immediate() ? target.length : Math.min(target.length, shown.length + step);
      if (end < target.length && /[\uDC00-\uDFFF]/.test(target[end])) end++;
      if (!finish && end === target.length && /[\uD800-\uDBFF]/.test(target[end - 1])) end--;
      if (end <= shown.length) return;
      shown = target.slice(0, end);
      paint(shown);
    }
    if (shown === target) finish?.();
    else queue();
  }
  function queue() {
    if (timer !== undefined || disposed) return;
    if (immediate()) tick();
    else timer = setTimeout(tick, 32);
  }
  return {
    append(text) {
      target += text;
      queue();
    },
    finish(answer) {
      target = answer;
      if (!target.startsWith(shown)) shown = '';
      return new Promise(resolve => {
        finish = resolve;
        if (disposed || shown === target) resolve();
        else queue();
      });
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      finish?.();
    },
  };
}
