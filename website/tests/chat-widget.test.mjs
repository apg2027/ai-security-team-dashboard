import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('the chat panel is loaded by the page, published, and talks only to the scylax.ai chat API', async () => {
  const [page, build, widget, styles] = await Promise.all([read('index.html'), read('scripts/prepare-deploy.mjs'), read('chat-widget.js'), read('chat-widget.css')]);
  // Browsers keep these files for hours, so each URL carries a version taken from the file's contents.
  // If this fails after editing a file, put the expected value in index.html.
  const version = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);
  assert.ok(page.includes(`<link rel="stylesheet" href="/chat-widget.css?v=${version(styles)}">`), `chat-widget.css?v=${version(styles)}`);
  assert.ok(page.includes(`<script type="module" src="/chat-widget.js?v=${version(widget)}"></script>`), `chat-widget.js?v=${version(widget)}`);
  assert.match(build, /'chat-widget\.js', 'chat-widget\.css'/);
  assert.match(widget, /const API = 'https:\/\/scylax\.ai';/);
  const targets = [...widget.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]);
  assert.deepEqual(targets, ['`${API}/api/chat`', '`${API}/api/chat-config`']);
  // The only other host it loads from is the bot check's.
  const hosts = [...widget.matchAll(/https:\/\/[a-z0-9.-]+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(hosts)].sort(), ['https://challenges.cloudflare.com', 'https://scylax.ai']);
});
