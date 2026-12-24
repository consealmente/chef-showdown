import { readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
async function walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'dist', 'test-results'].includes(e.name)) continue;
    const url = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) await walk(url);
    else if (/\.(m?js)$/.test(e.name)) execFileSync(process.execPath, ['--check', fileURLToPath(url)], { stdio: 'inherit' });
  }
}
await walk(new URL('../', import.meta.url));
console.log('JavaScript syntax checks passed.');
