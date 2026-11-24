import {cp, mkdir, readdir, rm} from 'node:fs/promises';

const files = [
  'index.html', 'office.mp4', 'office.jpg',
  'knowledge-overview.webp', 'knowledge-soc-demo.webp',
  'favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png', 'analytics.js', 'privacy.html',
  'chat-widget.js', 'chat-widget.css',
];
await rm('dist', {recursive: true, force: true});
await mkdir('dist', {recursive: true});
for (const file of files) await cp(file, `dist/${file}`);
await cp('crew', 'dist/crew', {recursive: true});
await mkdir('dist/office');
for (const file of await readdir('office')) {
  if (/\.(js|css)$/.test(file)) await cp(`office/${file}`, `dist/office/${file}`);
}
console.log('Prepared the website and Office assets in dist/.');
