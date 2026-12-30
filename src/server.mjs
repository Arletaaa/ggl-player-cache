import { createApp } from './app.mjs';

const app = await createApp();
const address = await app.listen();
const host = address.address === '127.0.0.1' ? '127.0.0.1' : address.address;

console.log(`缓存放映室已启动：http://${host}:${address.port}/`);
console.log(
  `预取 ${app.config.workers} 路并发 · 目标提前量 ${app.config.prefetchSeconds}s · 缓存目录 ${app.config.cacheDir}`,
);

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await app.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
