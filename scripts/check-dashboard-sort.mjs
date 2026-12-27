import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const stats = ['Bravo', 'Delta', 'Alpha', 'Charlie'].map((name, i) => ({
  id: name.toLowerCase(), name, enabled: true, status: i === 1 ? 'error' : 'ok',
  error: i === 1 ? 'Test' : undefined,
  lastUpdated: '2026-12-01T10:00:00Z',
  lastLoginAt: i === 1 ? undefined : '2026-12-0' + (i + 2) + 'T10:00:00Z',
  qbitLastAddedAt: i === 1 ? undefined : '2026-12-0' + (6 - i) + 'T10:00:00Z',
  qbitSeeding: i === 0 ? 2 : undefined,
  fields: i === 1 ? {} : {
    uploadedBytes: [20, 0, 0, 10][i], downloadedBytes: i === 3 ? 0 : 10,
    seeding: i === 0 ? undefined : i + 1, seedBonus: ['1 234,50', '', '0', '21'][i],
  },
}));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const width of [3440, 1440, 390, 320]) {
    const mobile = width < 760;
    const page = await browser.newPage({
      viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile,
      locale: mobile ? 'en-GB' : 'fr-FR',
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    let refreshed;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith('/api/refresh/')) {
        refreshed = path;
        return route.fulfill({ json: { ok: true } });
      }
      if (path === '/api/dashboard/trends') {
        return route.fulfill({ json: { points: [
          { id: 'bravo', day: '2026-12-01', ratio: 1 },
          { id: 'bravo', day: '2026-12-02', ratio: 2 },
        ] } });
      }
      if (path === '/api/stats') return route.fulfill({ json: { stats } });
      if (path === '/api/config') return route.fulfill({ json: { trackers: stats } });
      if (path.startsWith('/api/')) return route.fulfill({ json: {} });
      if (['/', '/i18n.js', '/i18n/en.js', '/responsive.css', '/observe.js', '/observe.css', '/navigation.svg', '/compact.css', '/compact.js', '/accent.js'].includes(path)) {
        return route.fulfill({ path: 'public' + (path === '/' ? '/index.html' : path) });
      }
      return route.abort();
    });
    const sort = page.locator('#dashboard-sort');
    const direction = page.locator('#dashboard-direction');
    const search = page.locator('#dashboard-tracker-search');
    const drag = page.locator('#grid [draggable="true"]');
    const check = async expected => {
      const names = page.locator('#grid .card-name');
      await names.first().waitFor();
      assert.equal((await names.allTextContents()).map(s => s.trim()[0]).join(''), expected);
    };
    const press = locator => mobile ? locator.tap() : locator.click();
    await page.goto('https://dashboard.test/');
    await check('BDAC');
    assert.equal(await drag.count(), 4);
    assert(await direction.isDisabled());
    assert.equal(await sort.locator('option').first().textContent(), mobile ? 'Manual order' : 'Ordre manuel');
    for (const control of [search, sort, direction]) {
      const box = await control.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= width && (!mobile || box.height >= 44), JSON.stringify(box));
    }
    for (const [key, order] of Object.entries({
      name: 'ABCD', download: 'BACD', buffer: 'BCAD', seeding: 'CABD',
      bonus: 'BCAD', lastconn: 'CABD', lastdl: 'BACD', status: 'DBAC',
    })) {
      await sort.selectOption(key);
      await check(order);
    }
    await sort.selectOption('ratio');
    await check('CBAD');
    assert.equal(await drag.count(), 0);
    await press(direction);
    await check('ABCD');
    stats[1].fields.ratio = 'N/A';
    await page.evaluate(() => loadStats());
    await check('ABCD');
    await press(direction);
    await check('CBAD');
    await press(direction);
    delete stats[1].fields.ratio;
    await page.reload();
    await check('ABCD');
    await search.fill('brav');
    await check('B');
    await search.clear();
    await page.evaluate(() => loadStats());
    await check('ABCD');
    const mode = key => page.locator('.sidebar [data-mode="' + key + '"]');
    assert.equal(await page.locator('.dashboard-tools [data-mode], #view-toggle').count(), 0);
    assert.equal(await page.locator('.sidebar [data-mode]').count(), 3);
    const selectMode = async key => {
      if (mobile) await press(page.locator('#sidebar-toggle'));
      if (mobile) assert((await mode(key).boundingBox()).height >= 44);
      await press(mode(key));
      assert.equal(await mode(key).getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.sidebar [data-mode][aria-pressed=true]').count(), 1);
      if (mobile) assert(await page.locator('body.sidebar-hidden').count());
    };
    const full = page.locator('#dashboard-full-width');
    const changeWidth = async enabled => {
      if (mobile) await press(page.locator('#sidebar-toggle'));
      assert.equal(await full.isChecked(), !enabled);
      await press(page.locator('.dashboard-width'));
      assert.equal(await full.isChecked(), enabled);
      if (mobile) await press(page.locator('#sidebar-toggle'));
      const grid = await page.locator('#grid').boundingBox();
      const tools = await page.locator('.dashboard-tools').boundingBox();
      if (enabled) {
        assert.equal(grid.x, tools.x);
        assert.equal(grid.width, tools.width);
        assert.equal(grid.x + grid.width, width - (mobile ? 6 : 28));
      } else if (width === 3440) {
        assert.equal(tools.width, 1560);
        assert.equal(grid.width, await mode('compact').getAttribute('aria-pressed') === 'true' ? 1560 : 2010);
      }
    };
    await changeWidth(true);
    assert.equal((await page.locator('#grid .card').first().boundingBox()).x, (await page.locator('#grid').boundingBox()).x);
    await selectMode('rows');
    await changeWidth(true);
    await changeWidth(false);
    await selectMode('compact');
    await changeWidth(false);
    await page.reload();
    await page.locator('.compact-card').first().waitFor();
    await changeWidth(true);
    await selectMode('cards');
    await changeWidth(false);
    await selectMode('rows');
    await changeWidth(true);
    await check('ABCD');
    await press(page.locator('#grid th').filter({ hasText: 'Upload' }));
    assert.equal(await sort.inputValue(), 'upload');
    await check('BCAD');
    await press(direction);
    await check('ACBD');
    await sort.selectOption('');
    await check('BDAC');
    await selectMode('cards');
    await check('BDAC');
    assert.equal(await drag.count(), 4);
    assert(await page.locator('#priority-warning').isVisible());
    assert.deepEqual(await page.evaluate(() => {
      const sample = { id: 'test', status: 'ok', fields: { uploadedBytes: '', downloadedBytes: 100 } };
      betaSettings.trackerAlerts.test = { bufferEnabled: true, bufferThresholdGo: 1 };
      const missing = priorityReasons(sample);
      sample.fields.uploadedBytes = 0;
      const zero = priorityReasons(sample);
      delete betaSettings.trackerAlerts.test;
      return [missing.length, zero.length];
    }), [0, 1]);
    const priority = page.locator('#priorities');
    assert.equal(await priority.locator('b').textContent(), '1');
    await press(priority);
    await check('D');
    assert.equal(await drag.count(), 0);
    await selectMode('rows');
    await check('D');
    await selectMode('compact');
    const cards = page.locator('.compact-card');
    const panel = page.locator('#compact-detail');
    const checkWidth = async open => {
      const main = await page.locator('main').boundingBox();
      const tools = await page.locator('.dashboard-tools').boundingBox();
      const grid = await page.locator('#grid').boundingBox();
      const right = open && !mobile ? await panel.boundingBox() : grid;
      const padding = await page.locator('main').evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
      assert.equal(grid.x, main.x + padding);
      assert.equal(tools.x, grid.x);
      assert.equal(tools.x + tools.width, main.x + main.width - padding);
      assert.equal(right.x + right.width, tools.x + tools.width);
      if (open && !mobile) assert(grid.x + grid.width <= right.x);
    };
    assert.equal(await cards.count(), 1);
    await checkWidth(false);
    await press(cards.first());
    await checkWidth(true);
    assert.match(await panel.innerText(), /Delta/);
    assert.equal(await panel.evaluate(el => el.matches(':modal')), mobile);
    await press(panel.locator('.compact-head button'));
    assert.equal(await panel.isVisible(), false);
    await checkWidth(false);
    await press(priority);
    assert.equal(await cards.count(), 4);
    await page.reload();
    await cards.first().waitFor();
    assert.equal(await mode('compact').getAttribute('aria-pressed'), 'true');
    assert.equal(await priority.locator('span').last().innerText(), mobile ? 'Priorities' : 'Priorités');
    await press(cards.first());
    await panel.locator('svg polyline').waitFor();
    await press(panel.locator('.compact-refresh'));
    await page.waitForFunction(() => !document.querySelector('.compact-refresh').disabled);
    assert.equal(refreshed, '/api/refresh/bravo');
    await panel.locator('svg polyline').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(), false);
    await sort.selectOption('name');
    assert.equal(await cards.first().getAttribute('data-id'), 'alpha');
    await search.fill('charlie');
    assert.equal(await cards.count(), 1);
    assert.equal(await priority.locator('b').textContent(), '0');
    await press(priority);
    assert.equal(await cards.count(), 0);
    await search.clear();
    assert.equal(await cards.count(), 1);
    assert.equal(await cards.first().getAttribute('data-id'), 'delta');
    await selectMode('cards');
    await check('D');
    if (mobile) await press(page.locator('#sidebar-toggle'));
    const accent = page.locator('#accent-toggle');
    const swatch = page.locator('#accent-palette button').nth(2);
    const color = () => page.locator('[data-nav-group="add"]').evaluate(el => getComputedStyle(el).backgroundColor);
    await press(page.locator('[data-theme-mode="dark"]'));
    await press(accent);
    await press(swatch);
    assert.equal(await color(), 'rgb(96, 165, 250)');
    await page.keyboard.press('Escape');
    await press(page.locator('[data-theme-mode="light"]'));
    assert.notEqual(await color(), 'rgb(96, 165, 250)');
    await press(page.locator('[data-theme-mode="system"]'));
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.equal(await color(), 'rgb(96, 165, 250)');
    await page.reload();
    await page.locator('#grid .card-name').first().waitFor();
    assert.equal(await color(), 'rgb(96, 165, 250)');
    if (await page.locator('body.sidebar-hidden').count()) await press(page.locator('#sidebar-toggle'));
    await press(accent);
    assert.equal(await swatch.getAttribute('aria-pressed'), 'true');
    await page.locator('#accent-custom').fill('#ff99aa');
    assert.equal(await color(), 'rgb(255, 153, 170)');
    await press(page.locator('#accent-reset'));
    assert.equal(await color(), 'rgb(74, 222, 128)');
    if (width === 3440) {
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
      });
      await changeWidth(true);
      await selectMode('rows');
      await selectMode('cards');
      assert(await full.isChecked());
      await page.evaluate(() => {
        Storage.prototype.getItem = () => { throw new DOMException('Blocked', 'SecurityError'); };
      });
      await selectMode('rows');
      assert.equal(await full.isChecked(), false);
      await changeWidth(true);
      await selectMode('cards');
      await changeWidth(false);
    }
    assert.deepEqual(errors, []);
    console.log('Dashboard sort OK', width);
    await page.close();
  }
} finally {
  await browser.close();
}
