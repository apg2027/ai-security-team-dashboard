/* Run: npm test --prefix app (or node app/test_connections_ui.cjs). Reads the live dashboard at
   BASE_URL (default http://127.0.0.1:8900); every write is intercepted. */
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://127.0.0.1:8900';
const launch = { headless: true };
if (process.env.CHROMIUM_PATH) launch.executablePath = process.env.CHROMIUM_PATH;

// Connections live under Settings > Integrations (the old Control tab was removed).
async function openIntegrations(page) {
  const burger = page.locator('#nav-burger');
  if (await burger.isVisible()) await burger.click();
  await page.locator('[data-nav="settings"]').first().click();
  const settingsRail = page.locator('.set-rail-item[data-set="integrations"]:visible');
  const desktopPanel = page.locator('#wn-panel').getByRole('button', { name: /^Integrations/ }).filter({ visible: true });
  await settingsRail.or(desktopPanel).click();
  await page.locator('[data-set-panel="integrations"]').waitFor({ state: 'visible' });
}

(async () => {
  const browser = await chromium.launch(launch);
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      let selected = false;
      await page.route('**/api/voice/timing', route => route.fulfill({ status: 204 }));
      await page.route(/\/api\/connections(?:\?.*)?$/, async route => {
        const response = await route.fetch();
        const state = await response.json();
        state.cli = true;
        state.signed_in = true;
        if (selected) state.connections.push({ id: 'linear', name: 'Linear', description: 'Issue tracking', status: 'connected', connected: true, accounts: [{ id: 'fixture', label: 'Test account', status: 'ACTIVE' }], account: 'fixture', agents: [], access: 'read_only' });
        await route.fulfill({ response, json: state });
      });
      await page.route('**/api/connections/catalogue/select', async route => {
        selected = true;
        await route.fulfill({ json: { selected: 'linear' } });
      });
      await page.route('**/api/connections/search', route => route.fulfill({ json: { tools: [{ slug: 'LINEAR_LIST_ISSUES', description: 'List issues' }] } }));
      await page.route('**/api/connections/schema', route => route.fulfill({ json: { inputSchema: { type: 'object', properties: {} } } }));
      await page.route('**/api/connections/read-action', route => route.fulfill({ json: { data: { issues: [{ title: 'Fixture result' }] } } }));
      await page.route('**/api/connections/configure', route => { throw Error('Unexpected real settings change'); });
      await page.route('**/api/connections/disconnect', route => { throw Error('Unexpected real account removal'); });
      await page.route('**/api/connections/catalogue/search', route => route.fulfill({ json: {
        items: [{ id: 'linear', name: 'Linear', description: 'Issue tracking' }]
      } }));
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      await page.keyboard.press('Escape');
      await openIntegrations(page);
      await page.locator('[data-connection="wingman"]').waitFor({ state: 'visible', timeout: 30000 });
      const cards = page.locator('#connection-cards');
      await cards.screenshot({ path: `/tmp/scylax-connections-${width}.png` });
      await page.locator('[data-connection="composio"]').click();
      const pane = page.locator('#connection-detail');
      await pane.locator('[name="query"]').fill('linear');
      await pane.getByRole('button', { name: 'Search catalogue' }).click();
      await pane.getByRole('button', { name: 'Configure Linear', exact: true }).waitFor({ timeout: 30000 });
      await pane.screenshot({ path: `/tmp/scylax-composio-parity-${width}.png` });
      await pane.getByRole('button', { name: 'Configure Linear', exact: true }).click();
      await pane.locator('h3').filter({ hasText: 'Linear' }).waitFor();
      await pane.locator('.connection-action-search input').fill('list issues');
      await pane.getByRole('button', { name: 'Find actions' }).click();
      await pane.getByRole('button', { name: 'Run read action' }).click();
      await pane.locator('[data-read-result]').filter({ hasText: 'Fixture result' }).waitFor();
      await pane.getByRole('button', { name: 'Prepare action', exact: true }).click();
      assert.equal(await pane.getByRole('button', { name: 'Find actions' }).isDisabled(), true);
      await page.locator('[data-connection="wingman"]').click();
      await pane.locator('h3').filter({ hasText: 'Wingman' }).waitFor();
      assert.equal(await pane.locator('[name="agent"], [name="mode"], [name="port"]').count(), 0);
      assert.equal(await pane.getByRole('button', {name:'Save Wingman',exact:true}).count(),0);
      await pane.getByRole('button',{name:'Pair Wingman',exact:true}).waitFor();
      assert.deepEqual(await pane.locator('[data-wingman-access] option').allTextContents(),['Read only','Read and control browser']);
      await pane.screenshot({ path: `/tmp/scylax-wingman-parity-${width}.png` });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}px: navigation, both cards, catalogue fixture, generic app reads and permissions; writes mocked`);
      await page.close();
    }
    // Exercise Alfred's exact connect -> code -> paired -> access -> DELETE flow.
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    let paired=false,savedAccess='read_only',accessCalls=0,disconnectCalls=0;
    const wingmanState=()=>({paired,online:paired,configured:paired,mode:'remote',connection_state:paired?'online':'not_connected',status:paired?'connected':'not_paired',device:'Fixture browser',device_name:'Fixture browser',access_level:savedAccess,agent_tools_ready:paired});
    await page.route('https://scylax.test/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      if (path === '/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if(path==='/api/integrations/wingman'){
        if(request.method()==='DELETE'){disconnectCalls++;paired=false;}
        else assert.equal(request.method(),'GET');
        return route.fulfill({json:wingmanState()});
      }
      if (request.method() === 'POST') {
        if (path === '/api/voice/timing') return route.fulfill({ status: 204 });
        if (path === '/api/integrations/wingman/connect') {
          assert.deepEqual(request.postDataJSON(),{access_level:'read_only'});
          return route.fulfill({ json: { pairing_code: 'fixture-one-time-code-for-ui-only', expires_in_seconds: 600 } });
        }
        if(path==='/api/integrations/wingman/access'){
          accessCalls++;savedAccess=request.postDataJSON().access_level;
          return route.fulfill({json:wingmanState()});
        }
        throw Error('Unexpected write: ' + path);
      }
      let response;
      try { response = await route.fetch({ url: base + path }); }
      catch (error) { if (page.isClosed()) return; throw error; } // asset still loading at teardown
      if (path === '/api/connections') {
        const state = await response.json();
        state.cli = true;
        state.signed_in = true;
        state.wingman = wingmanState();
        return route.fulfill({ response, json: state });
      }
      await route.fulfill({ response });
    });
    await page.goto('https://scylax.test/', { waitUntil: 'domcontentloaded' });
    await page.keyboard.press('Escape');
    await openIntegrations(page);
    await page.locator('[data-connection="wingman"]').waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('[data-connection="wingman"]').click();
    await page.getByRole('button', { name: 'Pair Wingman', exact: true }).click();
    await page.locator('[data-pair-code]').filter({ hasText: 'fixture-one-time-code-for-ui-only' }).waitFor();
    await page.getByRole('button',{name:'Copy pairing code',exact:true}).waitFor();
    assert.match(await page.locator('[data-wingman-command]').textContent(),/node bin\/wingman.js connect --dashboard https:\/\/scylax.test/);
    await page.locator('#connection-detail').screenshot({ path: '/tmp/scylax-wingman-pairing-parity.png' });
    paired=true;
    await page.getByRole('button',{name:'Disconnect Wingman',exact:true}).waitFor({state:'visible',timeout:10000});
    assert.equal(await page.getByRole('button',{name:'Pair Wingman',exact:true}).isVisible(),false);
    assert.equal(await page.locator('[data-pair-code]').isVisible(),false);
    await page.locator('[data-wingman-access]').selectOption('browser_control');
    await page.locator('[data-core-status]').filter({hasText:'Access saved.'}).waitFor();
    assert.equal(accessCalls,1);assert.equal(savedAccess,'browser_control');
    await page.getByRole('button',{name:'Disconnect Wingman',exact:true}).click();
    await page.getByRole('button',{name:'Pair Wingman',exact:true}).waitFor();
    assert.equal(disconnectCalls,1);
    console.log('PASS Alfred Wingman setup: direct pairing, one-time code/copy, automatic paired status, immediate access save, DELETE disconnect; browser/device writes mocked');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.close();
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
