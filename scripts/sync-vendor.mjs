import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'node_modules', 'hls.js', 'dist', 'hls.min.js');
const license = path.join(root, 'node_modules', 'hls.js', 'LICENSE');

for (const target of ['public', 'extension']) {
  const vendorDir = path.join(root, target, 'vendor');
  await mkdir(vendorDir, { recursive: true });
  await copyFile(source, path.join(vendorDir, 'hls.min.js'));
  await copyFile(license, path.join(vendorDir, 'hls.js.LICENSE'));
}
