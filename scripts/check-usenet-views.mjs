import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const destination = process.env.TD_PREVIEW_DIR;
const now = Date.UTC(2026, 11, 26, 10),
  from = Date.UTC(2026, 10, 27);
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
      queries: 1000,
      queryLeft: 851 - 100 * i,
      grabs: 100,
      grabLeft: 90 - i,
      hours: 24,
      stale: i === 6,
      cost: 0.11,
      sync: {
        web: { lifetime: i === 2, registered: '2024-01-02' },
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
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (r) => {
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
            '/observe.css',
            '/observe.js',
            '/usenet.css',
            '/usenet.js',
          ].includes(route)
        )
          return r.fulfill({ path: path.resolve('public' + (route === '/' ? '/index.html' : route)) });
        return r.fulfill({ json: route === '/api/observe' ? data : {} });
      });
      await page.addInitScript(() => localStorage.setItem('tracker-dashboard-flare-smeinecke-v1', '1'));
      await page.goto('https://dashboard.invalid/#/usenet');
      const root = page.locator('#usenet');
      await root.locator('.nz-tools').waitFor();
      for (const mode of ['cards', 'rows', 'compact']) {
        await root.locator('[data-format=' + mode + ']').click();
        await page.evaluate(() => window.scrollTo(0, 0));
        if (destination && lang === 'fr' && (width > 500 || mode === 'compact'))
          await page.screenshot({ path: destination + '/' + (width > 500 ? mode : 'mobile') + '.png' });
        assert(await root.evaluate((x) => x.scrollWidth <= x.clientWidth + 1), mode + width);
        if (mode === 'rows') {
          await root.locator('[data-order=searches]').click();
          assert.equal(await root.locator('[data-item]').first().getAttribute('data-item'), 's:0');
        }
        if (mode !== 'cards') {
          await root.locator('[data-item]').first().click();
          await root.locator('.nz-side').waitFor();
          assert(await root.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
          if (destination && width > 500 && mode === 'compact')
            await page.screenshot({ path: destination + '/detail.png' });
          await page.keyboard.press('Escape');
          assert.equal(await root.locator('.nz-side').count(), 0);
        }
      }
      await root.locator('[data-find]').fill('planet');
      assert.equal(await root.locator('[data-item]').count(), 1);
      await root.locator('[data-wide]').uncheck();
      await page.reload();
      await root.locator('.nz-small').waitFor();
      assert.equal(await root.locator('[data-wide]').isChecked(), false);
      assert.deepEqual(errors, []);
      console.log(width, lang, 'OK');
      await page.close();
    }
  } finally {
    await browser.close();
  }
})();
