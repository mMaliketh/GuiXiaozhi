import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEnvironment } from './lib/connections.mjs';
import { createServer } from './server.mjs';

function start() {
  const configFile = fileURLToPath(new URL('./.env', import.meta.url));
  const config = readEnvironment(configFile);
  const port = Number(config.PORT || '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('请在 .env 文件中将 PORT 改为 1 到 65535 之间的整数。');
  }

  const server = createServer({ configFile });
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error('端口 ' + port + ' 正在使用。如果工作台已经启动，请直接访问 http://127.0.0.1:' + port);
      console.error('如果是其他程序占用，请在本包 .env 文件中修改 PORT 后再启动。');
    } else {
      console.error('无法启动本地服务（' + (error.code || '未知错误') + '）。');
    }
    process.exitCode = 1;
  });

  server.listen(port, '0.0.0.0', () => {
    const url = 'http://127.0.0.1:' + server.address().port + '/chat';
    console.log('方格智能体工作台  ' + url);
    console.log('请保持此窗口打开。关闭窗口即停止工作台。');
    if (process.argv.includes('--no-browser')) return;

    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const cmd = join(systemRoot, 'System32', 'cmd.exe');
    const browser = spawn(cmd, ['/d', '/c', 'start "" ' + url], {
      windowsVerbatimArguments: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    browser.once('error', () => console.log('请在浏览器中手动打开 ' + url));
    browser.once('exit', (code) => {
      if (code !== 0) console.log('请在浏览器中手动打开 ' + url);
    });
  });
}

try {
  start();
} catch (error) {
  const guidance = error.message.startsWith('请在 .env') ? error.message : '读取配置或数据失败。请确认压缩包已完整解压，且所在目录可读写。';
  console.error(guidance);
  process.exitCode = 1;
}
