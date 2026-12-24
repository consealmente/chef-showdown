import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
const target = new URL('../dist/', import.meta.url);
await mkdir(target, { recursive: true });
await cp(new URL('../public/', import.meta.url), target, { recursive: true });
const read = file => readFile(new URL('../public/' + file, import.meta.url), 'utf8');
const [html, css, simulation, scene, app, icon] = await Promise.all(['index.html', 'style.css', 'game/simulation.js', 'game/scene.js', 'game/app.js', 'assets/favicon.svg'].map(read));
const strip = source => source.replace(/^import .+;\r?\n/gm, '').replace(/^export /gm, '');
const bundle = [simulation, scene, app].map(strip).join('\n\n').replace(/<\/script/gi, '<\\/script');
const standalone = html.replace('<link rel="stylesheet" href="/style.css">', () => `<style>${css}</style>`)
  .replace('<script type="module" src="/game/app.js"></script>', () => `<script type="module">${bundle}</script>`)
  .replace('href="/assets/favicon.svg"', `href="data:image/svg+xml;base64,${Buffer.from(icon).toString('base64')}"`);
await writeFile(new URL('chef-showdown.html', target), standalone);
console.log('Built dist/ and dist/chef-showdown.html (double-click to play offline). Run server.mjs for online rooms.');
