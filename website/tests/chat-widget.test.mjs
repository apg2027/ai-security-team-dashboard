import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('the chat panel is loaded by the page, published, and talks only to the scylax.ai chat API', async () => {
  const [page, build, widget] = await Promise.all([read('index.html'), read('scripts/prepare-deploy.mjs'), read('chat-widget.js')]);
  assert.match(page, /<link rel="stylesheet" href="\/chat-widget\.css">/);
  assert.match(page, /<script type="module" src="\/chat-widget\.js"><\/script>/);
  assert.match(build, /'chat-widget\.js', 'chat-widget\.css'/);
  assert.match(widget, /const API = 'https:\/\/scylax\.ai';/);
  const targets = [...widget.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]);
  assert.deepEqual(targets, ['`${API}/api/chat`', '`${API}/api/chat-config`']);
});
