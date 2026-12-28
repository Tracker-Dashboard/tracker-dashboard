import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const destination = process.env.TD_PREVIEW_DIR;
const now = Date.UTC(2026, 11, 26, 10),
  from = Date.UTC(2026, 10, 27);
const stats = ['Aurora', 'Cobalt', 'Meridian'].map((name, i) => ({
  name,
  id: name.toLowerCase(),
  enabled: true,
  status: 'ok',
  lastUpdated: new Date(now).toISOString(),
  fields: {
    uploadedBytes: [12, 7, 21, 6][i] * 2 ** 40,
    downloadedBytes: (i + 1) * 2 ** 40,
    seeding: 129 + i * 57,
    seedBonus: 10520 + i * 3350,
  },
}));
const data = {
  now,
  from,
  raw: 90,
  summary: 365,
  sab: true,
  rows: [
    'altHUB',
    'NZBFinder',
    'NZBPlanet',
    'Tabula Rasa',
    'Usenet Crawler',
    'Atlas Demo',
    'Orion Demo',
    'Nova Demo',
  ].map((name, i) => {
    const history = Array.from({ length: 30 }, (_, j) => ({
      at: from + j * 86400000,
      searches: Math.round((32 - 3 * i) * (1 + Math.sin(j * 0.7 + i) * 0.3 + Math.cos(j * 2.7 + i) * 0.5)),
      calls: 51 - i * 4,
      grabs: (j + i) % 4 === 0 ? 2 : i % 3,
      ms: (280 + 37 * i) * 5,
      timed: 5,
      errors: i === 3 && j % 3 === 0 ? 1 : 0,
    }));
    const measured = history.reduce((a, x) => a + x.searches, 0);
    return {
      name,
      icon: i === 0 ? '/logo.png' : undefined,
      websiteHost: i === 6 ? 'example.invalid/?token=test' : i === 7 ? undefined : 'site' + i + '.invalid',
      monogram: ['AH', 'NF', 'NP', 'TR', 'UC', 'AT', 'OR', 'NV'][i],
      history,
      key: 's:' + i,
      collector: 'Prowlarr',
      last: now - i * 60000,
      settings: {
        plan: ['Premium', 'Basic', 'LULT', 'VIP', 'BFF', 'Free', 'Pro', 'VIP'][i],
        annual: [15, 10, null, 12, 10, 0, 20, 10][i],
        expires: i === 2 ? null : '2027-0' + (i + 1) + '-18',
      },
      account: {},
      positive: Math.round(measured * (0.91 - 0.052 * i)),
      measured,
      hits: measured * 3,
      confirmed: 10 + i,
      probable: 2,
      comparison: { unique: 10 - i, shared: 13 + i, samples: 30 },
      quotas: i !== 5 && i !== 7,
      counters: i === 5 ? { grabUsed: 7, grabs: 50, periodDays: 14, credits: 37, next: '2027-03-19', amount: 12 } : undefined,
      queries: 1000,
      queryLeft: 851 - 100 * i,
      grabs: 100,
      grabLeft: i === 4 ? 1 : 90 - i,
      hours: 24,
      stale: i === 6,
      cost: 0.11,
      sync: {
        web: {
          lifetime: i === 2, registered: '2024-01-02',
          ...(i === 1 ? { queryUsed: 801, queries: 1000, queryLeft: 199, grabUsed: 2 } : {}),
          ...(i === 4 ? { queryUsed: 900, queries: 1000, queryLeft: 100, grabUsed: 0, grabs: 10, grabLeft: 10 } : {}),
          ...(i === 2 ? { unlimited: true, grabUsed: 5 } : {}),
          ...(i === 6 ? { queryUsed: 8, grabUsed: 0 } : {}),
        },
        api: i < 5 ? {
          queryLeft: [420, 200, 980, 30, 101][i], queries: 1000,
          ...(i === 2 ? {} : { grabs: 100, grabLeft: [100, 60, 0, 20, 10][i] }),
        } : undefined,
        host: 'example.invalid',
        at: now,
        auto: true,
        configured: true,
      },
    };
  }),
};
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, chromiumSandbox: true });
  try {
    for (const [lang, width] of [
      ['fr', 1580],
      ['fr', 390],
      ['en', 360],
    ]) {
      const page = await browser.newPage({
        locale: lang,
        colorScheme: 'dark',
        viewport: { width, height: width > 500 ? 1050 : 880 },
      });
      page.setDefaultTimeout(3000);
      let settingsData = {};
      let tests = 0, commits = 0;
      let releaseUpload, uploads = 0;
      const resume = new Promise((resolve) => { releaseUpload = resolve; });
      let added = false,
        presenting = false,
        empty = false;
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', async (r) => {
        const route = new URL(r.request().url()).pathname;
        if (
          [
            '/',
            '/i18n.js',
            '/i18n/en.js',
            '/logo.png',
            '/logo-dark.png',
            '/aerya.webp',
            '/zup.jpg',
            '/compact.js',
            '/accent.js',
            '/responsive.css',
            '/compact.css',
            '/navigation.svg',
            '/observe.css',
            '/observe.js',
            '/usenet.css',
            '/usenet.js',
          ].includes(route)
        )
          return r.fulfill({ path: path.resolve('public' + (route === '/' ? '/index.html' : route)) });
        if (route === '/api/beta/settings' || route === '/api/beta/overview') {
          if (r.request().method() === 'POST') settingsData = r.request().postDataJSON();
          return r.fulfill({ json: { ok: true, settings: settingsData } });
        }
        if (route === '/api/dashboard/trends')
          return r.fulfill({
            json: {
              points: stats.flatMap((s, i) =>
                data.rows[i].history.map((h) => ({
                  id: s.id,
                  day: new Date(h.at).toISOString(),
                  ratio: h.searches / 5,
                })),
              ),
            },
          });
        if (route === '/api/observe') {
          const { action, id, enabled } = r.request().postDataJSON();
          if (presenting) return r.fulfill({ json: { presentation: true } });
          if (action === 'usenetImport') {
            assert.equal(r.request().postDataJSON().profile, '{"version":1}');
            uploads++;
            await resume;
            return r.fulfill({ json: { ok: true, id: 'sample' } });
          }
          if (action === 'usenetSettings')
            return r.fulfill({ json: { options: [
              { id: 'used', name: 'Active', added: true },
              { id: 'import', name: 'Imported', imported: true },
              { id: 'other', name: 'Other' },
              { id: 'sample', name: 'Sample', capabilities: { api: true, form: true, cookie: true } },
            ], active: data.rows } });
          if (action === 'usenetCreate') {
            assert.deepEqual(r.request().postDataJSON().profile, {
              name: 'My NZB', host: 'nzb.example.org', login: '/login', emailLogin: true,
            });
            return r.fulfill({ status: 400, json: { ok: false } });
          }
          if (action === 'usenetTest') {
            const { login } = r.request().postDataJSON();
            assert.equal(login.apiKey, '');
            assert.equal(login.username, 'reader');
            tests++;
            if (login.password !== 'valid') return r.fulfill({ status: 400, json: { ok: false } });
            return r.fulfill({ json: { token: 'checked-' + tests, expiresIn: 300000 } });
          }
          if (action === 'usenetSave') {
            assert.deepEqual(r.request().postDataJSON(), {
              action, key: 'web:sample', host: 'example.invalid', token: 'checked-' + tests, auto: true,
            });
            commits++;
            return r.fulfill({ json: { ok: true } });
          }
          if (action === 'usenetToggle') {
            assert.equal(id, 'sample');
            assert.equal(enabled, true);
            return r.fulfill({ json: { ok: true } });
          }
          if (action === 'usenetIcons') return r.fulfill({ json: { available: 1, total: 1, icons: [] } });
          if (action === 'usenet')
            return r.fulfill({
              json: empty
                ? { ...data, rows: [] }
                : added
                  ? {
                      ...data,
                      rows: [
                        ...data.rows,
                        {
                          ...data.rows[0], name: 'Sample', key: 'web:sample', standalone: true,
                          sync: { ...data.rows[0].sync, form: true, apiSupported: true, apiKeySaved: true },
                          snapshot: {at: now, fields: [
                            {label:'Duration',value:'4',warning:true,spanDays:8},
                            {label:'First',value:'2'}, {label:'Last',value:'1'},
                          ]},
                        },
                      ],
                    }
                  : data,
            });
        }
        if (route === '/api/config') return r.fulfill({ json: { trackers: stats } });
        if (route === '/api/stats') return r.fulfill({ json: { stats } });
        return r.fulfill({ json: route === '/api/observe' ? data : {} });
      });
      await page.addInitScript(() => localStorage.setItem('tracker-dashboard-flare-smeinecke-v1', '1'));
      await page.goto('https://dashboard.invalid/#/usenet');
      const root = page.locator('#usenet');
      async function capture(file) {
        const size = page.viewportSize();
        const height = await page.locator('.content-area').evaluate(el => {
          el.scrollTop = 0;
          return el.scrollHeight;
        });
        if (width > 500) await page.setViewportSize({ width, height: Math.max(height, size.height) });
        await page.mouse.move(1, 1);
        await page.screenshot({ path: destination + '/' + file + '.png', animations: 'disabled' });
        await page.setViewportSize(size);
      }
      await root.locator('.nz-tools').waitFor();
      const sidebar = page.locator('#sidebar');
      const menu = async () => {
        if (await sidebar.isHidden()) await page.locator('#sidebar-toggle').click();
      };
      const network = key => sidebar.locator(`button[data-network="${key}"]`);
      const addIndexer = sidebar.locator('[data-nav-group="nz-add"]');
      const group = key => sidebar.locator(`[data-nav-group="${key}"]`);
      await menu();
      assert.equal(await network('usenet').getAttribute('aria-pressed'), 'true');
      assert.equal(await addIndexer.innerText(), lang === 'fr' ? 'Ajouter un indexeur' : 'Add an indexer');
      assert(await sidebar.locator('#sidebar-run-btn').isHidden());
      const viewport = page.viewportSize();
      await page.setViewportSize({ width, height: 720 });
      const switchHeight = (await sidebar.locator('.network-switch').boundingBox()).height;
      assert(switchHeight >= (width > 760 ? 34 : 44) && switchHeight < 54);
      assert(await sidebar.evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.setViewportSize(viewport);
      await network('torrent').click();
      assert(await addIndexer.isHidden());
      assert(await sidebar.locator('#sidebar-run-btn').isVisible());
      await group('fiche').click();
      assert(await sidebar.locator('#nav-sub-fiche').isVisible());
      await group('configure').click();
      assert(await sidebar.locator('#nav-sub-fiche').isHidden());
      assert(await sidebar.locator('#nav-sub-configure').isVisible());
      await group('configure').click();
      const addTracker = group('add');
      const chevron = addTracker.locator('.nav-caret');
      assert(await chevron.isVisible());
      assert.equal(await addIndexer.locator('.nav-caret').count(), 1);
      assert.equal(await addTracker.getAttribute('aria-expanded'), 'false');
      await chevron.click();
      assert.equal(await addTracker.getAttribute('aria-expanded'), 'true');
      await group('add-personal').click();
      assert(await sidebar.locator('[href="#/add-tracker/guided"]').isVisible());
      assert(await sidebar.locator('[href="#/add-tracker/expert"]').isVisible());
      await group('add-integrated').click();
      assert(await sidebar.locator('#nav-sub-personal').isHidden());
      await addTracker.click();
      assert.equal(await addTracker.getAttribute('aria-expanded'), 'false');
      assert(await sidebar.locator('#nav-sub-add-menu').isHidden());
      await network('usenet').click();
      assert.equal(new URL(page.url()).hash, '#/usenet');
      if (width <= 760) await page.locator('#sidebar-toggle').click();
      async function checkSummary(area, mode) {
        const entries = area.locator('.nz-grid ' + ({ cards: '.card', rows: '.row-main', compact: '.compact-card' })[mode]);
        const entry = name => entries.filter({ hasText: name }).first();
        const link = entry('altHUB').getByRole('link', { name: 'altHUB' });
        assert.equal(await link.getAttribute('href'), 'https://site0.invalid/');
        assert.equal(await link.getAttribute('target'), '_blank');
        assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
        assert.equal(await entry('Orion Demo').locator('a.nz-site').count(), 0);
        assert.equal(await entry('altHUB').locator('.nz-fill').count(), 2);
        assert.equal(await entry('altHUB').locator('.nz-fill').first().evaluate(e => e.style.width), '58%');
        assert.equal(await entry('altHUB').locator('.nz-fill').last().evaluate(e => e.style.width), '0%');
        assert.equal(await entry('NZBFinder').locator('.nz-fill.medium').count(), 1);
        const finder = entry('NZBFinder').locator('.nz-meter');
        assert.equal(await finder.first().locator('.nz-fill').evaluate(e => e.style.width), '80.1%');
        assert.match(await finder.first().getAttribute('title'), lang === 'fr' ? /^Profil ·/ : /^Profile ·/);
        assert.equal(await finder.last().locator('.nz-fill').evaluate(e => e.style.width), '40%');
        assert.match(await finder.last().getAttribute('title'), /^API ·/);
        const crawler = entry('Usenet Crawler').locator('.nz-fill');
        assert.deepEqual(await crawler.evaluateAll(es => es.map(e => e.style.width)), ['90%', '0%']);
        assert.equal(await entry('Tabula Rasa').locator('.nz-fill.high').count(), 1);
        assert.equal(await entry('Nova Demo').locator('.nz-meter').count(), 0);
        assert.equal(await entry('Orion Demo').locator('.nz-track').count(), 0);
        assert((await entry('NZBPlanet').textContent()).includes('∞'));
        assert((await entry('NZBPlanet').textContent()).includes(lang === 'fr' ? 'À vie' : 'Lifetime'));
        assert((await entry('Atlas Demo').innerText()).includes('37'));
        assert((await entry('Atlas Demo').innerText()).includes('2027'));
      }
      for (const mode of ['cards', 'rows', 'compact']) {
        await root.locator('[data-format=' + mode + ']').click();
        await checkSummary(root, mode);
        await page.evaluate(() => window.scrollTo(0, 0));
        if (destination && lang === 'fr' && (width > 500 || mode === 'compact'))
          await capture(width > 500 ? mode : 'mobile');
        assert(await root.evaluate((x) => x.scrollWidth <= x.clientWidth + 1), mode + width);
        if (mode === 'rows') {
          await root.locator('[data-order=searches]').click();
          assert.equal(
            await root
              .locator('[data-item]:not([data-action=refresh],[data-action=edit])')
              .first()
              .getAttribute('data-item'),
            's:0',
          );
        }
        {
          await root.locator('[data-item]:not([data-action=refresh],[data-action=edit])').first().click();
          await root.locator('.nz-side').waitFor();
          const badge = root.locator('.nz-side img.badge');
          await badge.waitFor();
          assert(
            await badge.evaluate((img) => {
              const style = getComputedStyle(img);
              return style.objectFit === 'contain' && style.paddingLeft === style.paddingTop && img.width === img.height;
            }),
          );
          assert(await root.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
          if (destination && width > 500 && mode === 'compact')
            await page.screenshot({ path: destination + '/detail.png' });
          await page.keyboard.press('Escape');
          assert.equal(await root.locator('.nz-side').count(), 0);
        }
      }
      const side = root.locator('.nz-side');
      const profile = lang === 'fr' ? 'Profil' : 'Profile';
      const calls = lang === 'fr' ? 'Appels restants' : 'Calls left';
      const grabs = lang === 'fr' ? 'NZB restants' : 'NZB left';
      const balance = async label => (await side.getByText(label, { exact: true })
        .evaluate(e => e.nextElementSibling.textContent)).replace(/[\s,]/g, '');
      await root.locator('.compact-card').filter({ hasText: 'NZBFinder' }).click();
      assert.equal(await balance(calls + ' (' + profile + ')'), '199/1000');
      assert.equal(await balance(grabs + ' (API)'), '60/100');
      await page.keyboard.press('Escape');
      await root.locator('.compact-card').filter({ hasText: 'Usenet Crawler' }).click();
      assert.equal(await balance(calls + ' (' + profile + ')'), '100/1000');
      assert.equal(await balance(grabs + ' (' + profile + ')'), '10/10');
      assert.match(await side.innerText(), lang === 'fr' ? /Quota API faible/ : /Low API quota/);
      assert.doesNotMatch(await side.innerText(), lang === 'fr' ? /Quota NZB faible/ : /Low NZB quota/);
      await page.keyboard.press('Escape');
      await root.locator('[data-find]').fill('planet');
      assert.equal(await root.locator('[data-item]:not([data-action=refresh],[data-action=edit])').count(), 1);
      await root.locator('[data-wide]').uncheck();
      await page.reload();
      await root.locator('.nz-small').waitFor();
      assert.equal(await root.locator('[data-wide]').isChecked(), false);
      await page.evaluate(() => (location.hash = '/dashboard'));
      const toggle = page.locator('#nz-toggle'),
        mixed = page.locator('#nz-mixed');
      await toggle.click();
      await mixed.locator('[data-item]').first().waitFor();
      assert.equal(await mixed.locator('.card').count(), data.rows.length);
      await page.locator('#grid .card').first().waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      for (const [format, selector] of [
        ['cards', '.card'],
        ['rows', '.rows-table'],
        ['compact', '.compact-card'],
      ]) {
        await page.evaluate((m) => applyViewMode(m), format);
        await mixed.locator(selector).first().waitFor();
        await checkSummary(mixed, format);
        const tracker = page.locator('#grid ' + selector).first();
        await tracker.waitFor();
        if (format !== 'rows') {
          const a = await tracker.boundingBox(),
            b = await mixed.locator(selector).first().boundingBox();
          assert(
            Math.abs(a.height - b.height) < 2 && Math.abs(a.width - b.width) < 2,
            JSON.stringify({ width, format, a, b }),
          );
        }
        if (destination && width > 500)
          await capture('mixed-' + format);
      }
      assert(await mixed.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
      const layout = page.locator('#nz-layout');
      const shared = page.locator('#grid');
      assert.equal(await layout.inputValue(), 'separate');
      assert.equal(await layout.locator('option[value=joined]').textContent(), lang === 'fr' ? 'Grille commune' : 'Shared grid');
      await layout.selectOption('joined');
      assert(await mixed.isHidden());
      for (const [mode, selector] of [['cards', '.card'], ['rows', '.row-main'], ['compact', '.compact-card']]) {
        await page.evaluate(m => applyViewMode(m), mode);
        const entries = shared.locator(selector);
        assert.equal(await entries.count(), stats.length + data.rows.length);
        const kinds = await entries.evaluateAll(nodes => nodes.map(n => n.classList.contains('nz-entry')));
        assert(kinds.slice(0, -1).some((k, i) => k && !kinds[i + 1]));
        assert.equal(await shared.locator('a.nz-site').count(), 6);
        assert.equal(await shared.locator('[draggable=true]').count(), 0);
        if (mode === 'rows') {
          assert.equal(await shared.locator('table').count(), 1);
          assert.equal(await shared.locator('tr.nz-entry').first().locator('td').count(), 12);
        }
        if (destination && width > 500) await capture('joined-' + mode);
        const site = shared.locator('a.nz-site').first();
        await site.click({ trial: true });
        assert.equal(await site.evaluate(a => {
          const box = a.getBoundingClientRect();
          return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('a') === a;
        }), true);
        const search = page.locator('#dashboard-tracker-search');
        await search.fill('NZBFinder');
        assert.equal(await entries.count(), 1);
        assert.equal(await shared.locator('.nz-entry a.nz-site').innerText(), 'NZBFinder');
        await search.fill('Cobalt');
        assert.equal(await entries.count(), 1);
        await search.fill('');
      }
      await page.reload();
      await shared.locator('.nz-entry').first().waitFor();
      assert.equal(await layout.inputValue(), 'joined');
      // Masquer Usenet depuis son menu, puis restaurer la grille commune.
      const display = page.locator('[data-view="visual-settings"]');
      const visibility = display.getByLabel(lang === 'fr' ? 'Afficher le menu Usenet' : 'Show the Usenet menu');
      async function changeVisibility(visible) {
        await page.evaluate(() => (location.hash = '/settings/visual'));
        await visibility.waitFor();
        assert.equal(await visibility.isChecked(), !visible);
        await visibility.setChecked(visible);
        await display.locator('button.primary').click();
        await page.waitForFunction(value => document.querySelector('.network-switch').hidden === !value, visible);
        assert.equal(settingsData.features.usenetVisible, visible);
      }
      await changeVisibility(false);
      await menu();
      assert(await addTracker.isVisible());
      assert(await addIndexer.isHidden());
      assert(await network('usenet').isHidden());
      await page.goto('https://dashboard.invalid/#/usenet');
      await page.reload();
      await page.waitForURL('**/#/dashboard');
      assert(await toggle.isHidden());
      assert(await layout.isHidden());
      assert.equal(await shared.locator('.nz-entry').count(), 0);
      for (const hash of ['/settings/usenet', '/add-indexer/guided', '/add-indexer/expert']) {
        await page.evaluate(value => (location.hash = value), hash);
        await page.waitForURL('**/#/dashboard');
      }
      await changeVisibility(true);
      await page.evaluate(() => (location.hash = '/dashboard'));
      await shared.locator('.nz-entry').first().waitFor();
      assert.equal(await layout.inputValue(), 'joined');
      await page.locator('#dashboard-sort').selectOption('name');
      assert.match(await shared.locator('.compact-card').first().innerText(), /altHUB/);
      await page.locator('#dashboard-direction').click();
      assert.match(await shared.locator('.compact-card').first().innerText(), /Usenet Crawler/);
      await layout.selectOption('separate');
      assert.equal(await shared.locator('.nz-entry').count(), 0);
      assert.equal(await mixed.locator('.compact-card').count(), data.rows.length);
      await layout.selectOption('joined');
      await page.evaluate(() => window.tdUsenet.dashboard(true));
      assert.equal(await shared.locator('.nz-entry').count(), 0);
      assert(await layout.isHidden());
      await page.evaluate(() => window.tdUsenet.dashboard(false));
      await shared.locator('.nz-open').first().click();
      await root.locator('.nz-side').waitFor();
      await page.evaluate(() => (location.hash = '/dashboard'));
      await toggle.click();
      assert(await mixed.isHidden());
      assert.equal(await shared.locator('.nz-entry').count(), 0);
      assert(await layout.isHidden());
      await menu();
      await addIndexer.locator('.nav-caret').click();
      assert.equal(await addIndexer.getAttribute('aria-expanded'), 'true');
      const shortcut = sidebar.locator('#nz-import-shortcut');
      assert.equal((await shortcut.innerText()).trim(), lang === 'fr' ? 'Importer des profils JSON' : 'Import JSON profiles');
      const sidebarChooser = page.waitForEvent('filechooser');
      await shortcut.click();
      await (await sidebarChooser).setFiles([
        { name: 'check.json', mimeType: 'application/json', buffer: Buffer.from('{') },
      ]);
      await page.locator('#nz-settings [data-import-result]').filter({ hasText: 'check.json' }).waitFor();
      assert.equal(new URL(page.url()).hash, '#/settings/usenet');
      assert.equal(await sidebar.isHidden(), width <= 760);
      assert.equal(uploads, 0);
      await menu();
      await group('nz-add-integrated').click();
      const sample = sidebar.locator('[data-indexer="sample"]');
      await sample.waitFor();
      assert.equal(await sidebar.locator('[data-indexer]').count(), 2);
      assert.equal(await sample.locator('.req-mark').count(), 3);
      await group('nz-add-personal').click();
      assert(await sample.isHidden());
      await sidebar.locator('[href="#/add-indexer/guided"]').click();
      const wizard = page.locator('.active .nz-editor');
      await wizard.locator('[name=name]').fill('My NZB');
      await wizard.locator('[name=host]').fill('https://nzb.example.org/');
      await wizard.locator('.cta').click();
      await wizard.locator('select').selectOption('email');
      assert.equal(await wizard.locator('[name=login]').inputValue(), '/login');
      await wizard.locator('.cta').click();
      assert.match(await wizard.locator('[data-review]').innerText(), /nzb.example.org/);
      await wizard.locator('.cta').click();
      await wizard.locator('[role=alert]').waitFor();
      await wizard.locator('[data-back]').click();
      assert.equal(await wizard.locator('select').inputValue(), 'email');
      await menu();
      await sidebar.locator('[href="#/add-indexer/expert"]').click();
      await page.locator('[data-view=indexer-expert].active').waitFor();
      await wizard.locator('select').selectOption('username');
      assert(await wizard.locator('[name=marker]').isVisible());
      assert(await wizard.locator('[name=api]').isVisible());
      assert(await wizard.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
      await menu();
      await group('nz-add-integrated').click();
      await sample.click();
      const settings = page.locator('#nz-settings');
      await settings.locator('select:focus').waitFor();
      assert.equal(await settings.locator('select').inputValue(), 'sample');
      assert.equal(new URL(page.url()).hash, '#/settings/usenet');
      assert.equal(await sidebar.isHidden(), width <= 760);
      await menu();
      await network('torrent').click();
      await sidebar.locator('[data-nav="dashboard"]').click();
      await page.locator('[data-view="dashboard"].active').waitFor();
      await page.reload();
      await page.locator('#grid .compact-card').first().waitFor();
      assert.equal(await network('torrent').getAttribute('aria-pressed'), 'true');
      await page.goBack();
      await settings.locator('select').waitFor();
      assert.equal(await network('usenet').getAttribute('aria-pressed'), 'true');
      await menu();
      await addIndexer.locator('.nav-caret').click();
      assert.equal(await addIndexer.getAttribute('aria-expanded'), 'true');
      await group('nz-add-integrated').click();
      await sidebar.locator('[data-indexer="sample"]').click();
      await settings.locator('select:focus').waitFor();
      assert.equal(await settings.locator('select').inputValue(), 'sample');
      assert(await settings.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
      await settings.locator('[data-icons]').click();
      await settings.getByText('1 / 1', { exact: false }).waitFor();
      if (destination && width > 500) await page.screenshot({ path: destination + '/usenet-settings.png' });
      const chooser = page.waitForEvent('filechooser');
      await settings.locator('[data-import-profiles]').click();
      await (await chooser).setFiles([
        { name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1}') },
        { name: 'second.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1}') },
        { name: 'snapshot.json', mimeType: 'application/json', buffer: Buffer.from('{"snapshot":{}}') },
        { name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{') },
        { name: 'oversize.json', mimeType: 'application/json', buffer: Buffer.alloc(32769) },
      ]);
      await settings.locator('[data-import-profiles]:disabled').waitFor();
      assert(await shortcut.isDisabled());
      await page.evaluate(() => window.tdUsenet.settings());
      assert(await settings.locator('[data-import-profiles]').isDisabled());
      releaseUpload();
      await settings.locator('select:focus').waitFor();
      await settings.locator('[data-import-result]').filter({ hasText: 'oversize.json' }).waitFor();
      assert.equal(uploads, 2);
      assert.match(await settings.locator('[data-import-result]').innerText(), /second\.json/);
      assert(await settings.locator('[data-import-profiles]').isEnabled());
      assert(await shortcut.isEnabled());
      assert.match(await settings.locator('[data-import-result]').innerText(), lang === 'fr' ? /Profil importé/ : /Profile imported/);
      assert.match(await settings.locator('[data-import-result]').innerText(), /"snapshot"/);
      assert.equal(await settings.locator('select:focus').inputValue(), 'sample');
      assert(await settings.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
      added = true;
      await settings.locator('form button').click();
      await root.locator('.nz-side form[data-host] input').first().waitFor();
      assert.equal(await root.locator('.nz-side h3').textContent(), 'Sample');
      const form = root.locator('.nz-side form[data-host]');
      const testLogin = form.locator('[data-test-login]');
      const saveLogin = form.locator('[data-save-login]');
      assert(await form.locator('[data-api-saved]').isVisible());
      assert.equal(await form.locator('[name=apiKey]').inputValue(), '');
      assert(await form.locator('[name=auto]').isChecked());
      assert(await saveLogin.isDisabled());
      await form.locator('[name=username]').fill('reader');
      await form.locator('[name=password]').fill('invalid');
      await testLogin.click();
      await form.locator('[role=status].warn').waitFor();
      assert(await saveLogin.isDisabled());
      await form.locator('[name=password]').fill('valid');
      await testLogin.click();
      await form.locator('[role=status].good').waitFor();
      assert.equal(commits, 0);
      assert(await saveLogin.isEnabled());
      await form.locator('[name=apiKey]').fill('changed');
      assert(await saveLogin.isDisabled());
      await form.locator('[name=apiKey]').fill('');
      await testLogin.click();
      await form.locator('[role=status].good').waitFor();
      await saveLogin.click();
      await form.locator('[role=status]').filter({ hasText: /enregistrés|saved/i }).waitFor();
      assert.equal(commits, 1);
      assert.equal(tests, 3);
      assert.equal(await form.locator('[name=password]').inputValue(), '');
      assert(await saveLogin.isDisabled());
      assert(await form.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
      const snapshot = root.locator('.nz-side .nz-local');
      await snapshot.locator('summary').click();
      assert.equal(await snapshot.locator('p.warn').count(), 1);
      assert.match(await snapshot.locator('p.warn').innerText(), lang === 'fr' ? /8 jours/ : /8 days/);
      assert.equal(await snapshot.locator('dd.warn').count(), 1);
      assert.equal(await snapshot.locator('dd').count(), 3);
      empty = true;
      await root.locator('[data-days="7"]').click();
      await root.locator('p.panel').waitFor();
      assert.equal(await root.locator('[data-format]').count(), 0);
      assert.equal(await shortcut.evaluate((node) => node.hidden), false);
      presenting = true;
      await page.evaluate(() => window.tdUsenet.open());
      await page.evaluate(() => window.tdUsenet.settings());
      await page.evaluate(() => window.tdUsenet.loadCatalog());
      assert.equal(await shortcut.evaluate((node) => node.hidden), true);
      assert.match(await sidebar.locator('#nav-sub-nz').textContent(), /pr[eé]sentation/);
      await page.evaluate(() => window.tdUsenet.dashboard(false));
      assert.match(await root.innerText(), /pr[eé]sentation/);
      assert.match(await settings.textContent(), /pr[eé]sentation/);
      assert(await mixed.isHidden());
      assert.equal(await mixed.locator('[data-item]').count(), 0);
      assert.deepEqual(errors, []);
      console.log(width, lang, 'OK');
      await page.close();
    }
  } finally {
    await browser.close();
  }
})();
