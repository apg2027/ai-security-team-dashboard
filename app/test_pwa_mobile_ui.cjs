/* Run: node app/test_pwa_mobile_ui.cjs (npm install --prefix app first).
   Real app/CSS, isolated API fixtures, no live server. Emulates the iOS standalone flag
   and real CSS safe-area env() values using Chromium's DevTools override. This does not
   replace a physical iOS/Android install check. Set CHROMIUM_PATH for a local Chromium. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = __dirname;
const origin = 'https://scylax.test';
const crew = [{ key: 'default', name: 'Scylax', role: 'Chief of staff', initials: 'SC', state: 'idle', share: 100, reachable: true }];
const tasks = Array.from({ length: 10 }, (_, i) => ({ id: `mobile-${i}`, title: `Mobile work item ${i}`, status: ['review', 'blocked'][i] || 'ready', assignee: 'default', created_at: 100 }));
const responses = {
  '/api/state': { crew, gateway: { state: 'running' }, capabilities: {}, ops: [], alerts: [], hourly: [], heatmap: { rows: [], max: 1 } },
  '/api/work': { tasks, missions: [], boards: [{ slug: 'default', name: 'Default board' }], selected_board: 'default', agents: crew },
  '/api/content': { shelves: [] }, '/api/chat/history': { messages: [] },
  '/api/voice/config': { auto_greet: false }, '/api/motion': { all: true }, '/api/cron': { jobs: [] },
};

async function fixtures(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  if (route.request().method() !== 'GET') return route.fulfill({ status: 403, json: { error: 'Writes forbidden in this test' } });
  if (url.pathname.startsWith('/api/')) return route.fulfill({ json: responses[url.pathname] || { ok: true } });
  if (url.pathname === '/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
  if (url.pathname === '/avatars-map.js') return route.fulfill({ contentType: 'application/javascript', body: 'window.__BUILTIN_PORTRAITS__=window.__PORTRAITS__;window.__CUSTOM_PORTRAITS__={};' });
  if (url.pathname === '/sections-map.js') return route.fulfill({ contentType: 'application/javascript', body: '' });
  const filename = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
  try {
    await fs.access(filename);
    return await route.fulfill({ path: filename });
  } catch {
    return route.fulfill({ status: 404, body: '' });
  }
}

async function tapTargets(page) {
  return page.evaluate(() => [...document.querySelectorAll('button,a[href],input,select,textarea,summary,[role="button"]')]
    .filter(element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !element.disabled && getComputedStyle(element).pointerEvents !== 'none')
    .map(element => {
      // The label is the hit area for a native checkbox. Its visual mark can stay small.
      const target = element.matches('input[type="checkbox"],input[type="radio"]') && element.closest('label') || element;
      const rect = target.getBoundingClientRect();
      return { name: element.id || element.getAttribute('aria-label') || element.textContent.trim().slice(0, 40), width: rect.width, height: rect.height };
    }).filter(target => target.width < 40 || target.height < 40));
}

async function navigate(page, view) {
  await page.locator('#nav-burger').click();
  await page.locator(`[data-nav="${view}"]`).first().click();
  await page.locator(`.view[data-view="${view}"]`).waitFor({ state: 'visible' });
  if (view === 'work') await page.waitForFunction(() => document.querySelector('#work-sync').dataset.state === 'ok');
}

async function assertDockClearance(page, selector) {
  await page.locator(selector).last().scrollIntoViewIfNeeded();
  // Go to the end of the document so that the last content can clear the fixed dock.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const target = await page.locator(selector).last().boundingBox();
  const dock = await page.locator('.conversation-bar').boundingBox();
  assert(target.y + target.height <= dock.y, `${selector} should scroll above Talk/Chat`);
  const point = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  assert(await page.locator(selector).last().evaluate((element, p) => element.contains(document.elementFromPoint(p.x, p.y)), point), `${selector} should be reachable`);
}

(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  try {
    for (const [width, height] of [[390, 844], [412, 915], [390, 640]]) {
      const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', serviceWorkers: 'block' });
      try {
        await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
        await context.route('**/*', fixtures);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
        await page.goto(`${origin}/?nosse=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.ScylaxState !== undefined && document.documentElement.classList.contains('is-standalone'));
        for (const view of ['home', 'chat', 'work']) {
          if (view !== 'home') await navigate(page, view);
          else {
            for (const tab of ['today', 'workstreams', 'overview']) {
              await page.locator(`[data-subnav="home"] [data-sub="${tab}"]`).click();
              assert.deepEqual(await tapTargets(page), [], `Home ${tab}: tap targets under 40px`);
            }
          }
          assert.deepEqual(await tapTargets(page), [], `${view} ${width}px: tap targets under 40px`);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${view}: horizontal page overflow`);
          assert.equal(await page.locator('.topbar').evaluate(element => getComputedStyle(element).borderTopWidth), '47px');
          const dock = await page.locator('.conversation-bar').boundingBox();
          assert(dock.y + dock.height <= height - 44, `${view}: dock should clear the home indicator by 10px`);
          const end = { home: '.home-shortcuts', chat: '.comms-input', work: '#work-columns' }[view];
          if (view !== 'work') await assertDockClearance(page, end);
          else {
            await assertDockClearance(page, '.wk-lane[data-lane="ready"] .wk-card');
            await page.locator('[data-work-view="list"]').click();
            assert.deepEqual(await tapTargets(page), [], 'list controls should have touch targets');
          }
        }
        await page.locator('[data-conversation-toggle]').click();
        const popup = page.locator('[data-conversation-panel]');
        await popup.waitFor({ state: 'visible' });
        const box = await popup.boundingBox();
        const header = await page.locator('.topbar').boundingBox();
        assert(box.y >= header.y + header.height, 'chat popup should clear the header and status bar');
        assert(box.x >= 0 && box.x + box.width <= width, 'chat popup should fit the phone');
        assert.deepEqual(await tapTargets(page), [], 'popup controls should have touch targets');
        await page.locator('[data-conversation-close]').click();
        assert.deepEqual(errors, []);
        console.log(`PASS ${width}×${height}: Home, Comms, Work, list and popup; touch targets and safe areas`);
      } finally {
        await context.close();
      }
    }
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    try {
      await desktop.route('**/*', fixtures);
      const page = await desktop.newPage();
      await page.goto(`${origin}/?nosse=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.ScylaxState !== undefined);
      assert.equal(await page.locator('.stage').evaluate(element => getComputedStyle(element).paddingBottom), '0px');
      assert.equal(await page.locator('[data-conversation-toggle]').evaluate(element => getComputedStyle(element).minHeight), '34px');
      assert.equal(await page.locator('.subnav').first().evaluate(element => getComputedStyle(element).top), '0px');
      console.log('PASS desktop: sidebar dock and page spacing keep their existing sizes');
    } finally {
      await desktop.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
