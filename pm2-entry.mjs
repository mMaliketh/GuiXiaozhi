// PM2 entry: bypass import.meta.url main-module check in server.mjs
import { createServer } from './server.mjs';
import { readEnvironment } from './lib/connections.mjs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, '.env');

let config = {};
try {
  config = readEnvironment(envPath);
} catch (e) {
  console.warn('Could not load .env:', e.message);
}

const port = Number(config.PORT || process.env.PORT || '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT must be between 1 and 65535');
  process.exit(1);
}

const server = createServer();
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} already in use` : error.message);
  process.exitCode = 1;
});
server.listen(port, '0.0.0.0', () => {
  console.log(`方格智能体工作台：http://127.0.0.1:${port}`);
});
