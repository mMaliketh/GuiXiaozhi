import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const inline = text => escape(text)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]]+)\]\(([^\s)]+)\)/g, '<a href="$2">$1</a>');

for (const stem of ['counselor-plan', 'user-guide']) {
  const input = fileURLToPath(new URL(stem + '.md', import.meta.url));
  const lines = readFileSync(input, 'utf8').split(/\r?\n/);
  const output = [];
  const toc = [];
  let title = '';
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    if (line.startsWith('```')) {
      const block = [];
      index++;
      while (index < lines.length && !lines[index].startsWith('```')) block.push(lines[index++]);
      output.push('<pre><code>' + escape(block.join('\n')) + '</code></pre>');
      index++;
      continue;
    }
    if (/^#{1,3} /.test(line)) {
      const match = /^(#{1,3}) (.+)$/.exec(line);
      const level = match[1].length;
      const text = match[2];
      let id = '';
      if (level === 1) title = text;
      if (level === 2) {
        id = 'section-' + (toc.length + 1);
        toc.push({ text, id });
      }
      output.push('<h' + level + (id ? ' id="' + id + '"' : '') + '>' + inline(text) + '</h' + level + '>');
      index++;
      continue;
    }
    if (line.startsWith('> ')) {
      output.push('<blockquote><p>' + inline(line.slice(2)) + '</p></blockquote>');
      index++;
      continue;
    }
    if (line.startsWith('|')) {
      const rows = [];
      while (index < lines.length && lines[index].startsWith('|')) rows.push(lines[index++]);
      const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
      output.push('<div class="table-wrap"><table><thead><tr>' + cells(rows[0]).map(cell => '<th>' + inline(cell) + '</th>').join('') + '</tr></thead><tbody>' + rows.slice(2).map(row => '<tr>' + cells(row).map(cell => '<td>' + inline(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    if (/^(?:- |\d+\. )/.test(line)) {
      const ordered = /^\d+\. /.test(line);
      const items = [];
      while (index < lines.length && (ordered ? /^\d+\. / : /^- /).test(lines[index])) items.push(lines[index++].replace(/^(?:- |\d+\. )/, ''));
      const tag = ordered ? 'ol' : 'ul';
      output.push('<' + tag + '>' + items.map(item => '<li>' + inline(item) + '</li>').join('') + '</' + tag + '>');
      continue;
    }
    const paragraph = [];
    while (index < lines.length && lines[index].trim() && !/^(?:#|>|\||- |\d+\. |```)/.test(lines[index])) paragraph.push(lines[index++]);
    if (!paragraph.length) paragraph.push(lines[index++]);
    output.push('<p>' + inline(paragraph.join(' ')) + '</p>');
  }
  const document = '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + escape(title) + '</title>\n<link rel="stylesheet" href="docs.css">\n</head>\n<body>\n<header class="topbar"><a class="brand" href="/">方格 · 辅导员工作台</a><nav aria-label="文档导航"><a href="counselor-plan.html">详细方案</a><a href="user-guide.html">操作手册</a><a href="' + stem + '.md" download>下载 Markdown</a></nav></header>\n<div class="layout"><aside class="toc" aria-label="文档目录"><p class="toc-title">阅读目录</p><ol>' + toc.map(item => '<li><a href="#' + item.id + '">' + escape(item.text) + '</a></li>').join('') + '</ol></aside><main><p class="eyebrow">FANGGE / COUNSELOR AGENT</p>\n' + output.join('\n') + '\n<footer class="footer">方格智能体工作台 · 本地单用户版。可使用浏览器打印功能保存为 PDF。</footer></main></div>\n</body>\n</html>\n';
  writeFileSync(fileURLToPath(new URL(stem + '.html', import.meta.url)), document);
  console.log(stem + '.html: ' + toc.length + ' sections, ' + Buffer.byteLength(document) + ' bytes');
}
