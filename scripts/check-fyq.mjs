import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright';

const root = process.cwd();
const tracker = JSON.parse(fs.readFileSync('config/trackers/fyq.json', 'utf8'));
assert.equal(tracker.enabled, false);
assert.equal(new URL(tracker.api.url, tracker.baseUrl).href, 'https://fyq-tracker.net/api/user');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fyq-'));
const listen = express.application.listen;
let db, site, server, browser;
const startLocal = async s => {
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + s.address().port;
};
try {
  process.chdir(temp);
  let profileStatus = 200;
  const calls = [];
  const profile = {
    uploaded: 4096, downloaded: 0, ratio: null, seedbonus: '123.45',
    group: 'Membre', seeding: 0, leeching: 2, hit_and_runs: 0, username: 'private',
  };
  const props = {
    auth: { user: { id: 21, uploaded_bytes: 2048, downloaded_bytes: 1024, ratio: 2,
      points_balance: 126, role: { name: 'Membre' } } },
    unreadMessages: 3, totals: { peers: 123 },
  };
  site = http.createServer((req, res) => {
    calls.push(req.url);
    if (req.url === '/api/user') {
      assert.equal(req.method, 'GET');
      assert.equal(req.headers.authorization, 'Bearer fixture-only');
      assert.equal(req.headers.cookie, undefined);
      res.writeHead(profileStatus, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(profileStatus === 200 ? profile : { message: 'denied' }));
    }
    assert.equal(req.headers.authorization, undefined);
    if (req.url === '/') return res.end('FYQ');
    assert.equal(req.url, '/dashboard');
    assert.match(req.headers.cookie ?? '', /session=demo/);
    res.end('<script type="application/json" data-page="app">' + JSON.stringify({ props }) + '</script>');
  });
  tracker.baseUrl = await startLocal(site);
  fs.mkdirSync('default-trackers');
  fs.writeFileSync('default-trackers/fyq.json', JSON.stringify(tracker));
  db = await import('../dist/db.js');
  const { start } = await import('../dist/server.js');
  const stop = new Error('test');
  express.application.listen = function () { server = http.createServer(this); throw stop; };
  await assert.rejects(start(), error => error === stop);
  const base = await startLocal(server);
  db.setJsonSetting('fast_fetch', false);
  let cookie = '';
  async function api(route, data) {
    const response = await fetch(base + '/api/' + route, {
      headers: { cookie, 'Content-Type': 'application/json' },
      ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
    });
    assert.equal(response.status, 200, route);
    if (!cookie) cookie = response.headers.get('set-cookie').split(';')[0];
    const text = await response.text();
    assert.ok(!text.includes('fixture-only'));
    return JSON.parse(text);
  }
  await api('auth/setup', { username: 'fixture', password: 'fixture-password' });
  const def = (await api('tracker-definitions')).definitions.find(d => d.id === 'fyq');
  assert.equal(def.enabled, false);
  assert.equal(def.apiWithoutCookie, true);
  assert.equal(def.requiresCookie, false);
  assert.equal(def.requiresBrowser, false);
  const executablePath = [chromium.executablePath(), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
  if (executablePath) {
    browser = await chromium.launch({ executablePath });
    const page = await browser.newPage({ locale: 'fr-FR' });
    await page.context().addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: base }]);
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.evaluate(() => openTrackerConfig('fyq'));
    const card = page.locator('#tracker-def-fyq');
    const key = card.locator('#credential-apikey-fyq');
    await key.waitFor({ timeout: 5000 });
    assert.equal(await key.getAttribute('type'), 'password');
    assert.equal(await card.locator('#credential-user-fyq, #credential-pass-fyq').count(), 0);
    assert.doesNotMatch(await card.innerText(), /Cookie requis|Cookie uniquement/);
    const advanced = card.locator('.definition-advanced');
    await advanced.locator(':scope > summary').click();
    const source = card.locator('#credential-statsource-fyq');
    const session = card.locator('#credential-cookie-fyq');
    await key.fill('fixture-only');
    await session.fill('session=unsaved');
    await source.selectOption('api');
    await page.waitForFunction(() => {
      const field = document.getElementById('credential-statsource-fyq');
      return field?.value === 'api' && !field.disabled;
    }, null, { timeout: 5000 });
    assert.equal(await key.inputValue(), 'fixture-only');
    assert.equal(await session.inputValue(), 'session=unsaved');
    assert.equal(await session.isVisible(), true);
    assert.equal(db.getTrackerApiKey('fyq'), '');
    assert.equal(db.getTrackerCookie('fyq'), '');
    await card.locator('button[onclick^="saveTrackerApiKey"]').click();
    await card.locator('.credential-ok').waitFor({ timeout: 6000 });
    assert.equal(await key.inputValue(), '');
    await card.locator('.definition-advanced > summary').click();
    // Rouvrir la fiche avant le retour du serveur remplace son sélecteur.
    const saveAndReopen = value => page.evaluate(async value => {
      const field = document.getElementById('credential-statsource-fyq');
      field.value = value;
      const saving = saveTrackerStatSource('fyq', field);
      openTrackerConfig('fyq');
      const replacement = document.getElementById(field.id);
      const locked = replacement.disabled;
      await saving;
      return locked;
    }, value);
    assert.equal(await saveAndReopen('scrape'), true);
    assert.equal(await source.inputValue(), 'scrape');
    assert.equal(await source.isEnabled(), true);
    assert.equal(await card.locator('.credential-missing').count(), 1);
    await page.route('**/api/trackers/fyq/stat-source', route =>
      route.fulfill({ status: 500, json: { ok: false } }), { times: 1 });
    assert.equal(await saveAndReopen('api'), true);
    assert.equal(await source.inputValue(), 'scrape');
    assert.equal(await source.isEnabled(), true);
    assert.equal(await card.locator('.credential-missing').count(), 1);
    await card.locator('.definition-advanced > summary').click();
    await source.selectOption('auto');
    await card.locator('.credential-ok').waitFor({ timeout: 5000 });
    await browser.close();
  } else {
    await api('trackers/fyq/apikey', { key: 'fixture-only' });
  }
  assert.equal((await api('trackers/fyq/stat-source', { source: 'scrape' })).accessConfigured, false);
  assert.equal((await api('trackers/fyq/stat-source', { source: 'auto' })).accessConfigured, true);
  await api('trackers/fyq/enabled', { enabled: true });
  const refresh = async () => (await api('refresh/fyq', {})).stat;
  const first = await refresh();
  assert.equal(first.status, 'ok', first.error);
  assert.equal(first.apiStatus, 'ok');
  assert.equal(first.loginError, undefined);
  assert.equal(first.lastLoginAt, undefined);
  assert.deepEqual(first.fields, { uploadedBytes: 4096, downloadedBytes: 0, seedBonus: 123.45,
    memberClass: 'Membre', seeding: 0, leeching: 2, hitAndRuns: 0 });
  assert.deepEqual(calls, ['/api/user']);
  assert.deepEqual((await api('stats')).stats[0].fields, first.fields);
  assert.equal((await api('credentials')).credentials.find(c => c.trackerId === 'fyq').hasApiKey, true);
  assert.equal(db.hasPasswordlessAccess({ ...tracker, api: { ...tracker.api, allowWithoutCookie: false } }), false);
  assert.equal(db.hasPasswordlessAccess({ ...tracker, id: 'fyq-2', baseId: 'fyq' }), false);
  profileStatus = 401;
  const denied = await refresh();
  assert.equal(denied.status, 'error');
  assert.match(denied.error, /401/);
  assert.equal(denied.apiStatus, 'error');
  db.setApiPreferred(false);
  assert.equal(db.hasPasswordlessAccess(tracker), false);
  db.setTrackerCookie('fyq', 'session=demo');
  calls.length = 0;
  const web = await refresh();
  assert.deepEqual(calls, ['/dashboard']);
  assert.deepEqual(web.fields, { uploadedBytes: 2048, downloadedBytes: 1024,
    ratio: 2, memberClass: 'Membre', unreadMessages: 3, seedBonus: 126 });
  db.setTrackerStatSource('fyq', 'api');
  const fallback = await refresh();
  assert.equal(fallback.apiStatus, 'error');
  assert.deepEqual(fallback.fields, web.fields);
  profileStatus = 200;
  Object.assign(profile, { ratio: 4, downloaded: 1024, seeding: null, leeching: null });
  const both = await refresh();
  assert.equal(both.fields.ratio, 4);
  assert.equal(both.fields.seeding, undefined);
  assert.equal(both.fields.leeching, undefined);
  assert.equal(both.fields.unreadMessages, 3);
  props.auth.user = null;
  const expired = await refresh();
  assert.equal(expired.apiStatus, 'ok');
  assert.ok(expired.loginError);
  assert.equal(expired.fields.unreadMessages, undefined);
  assert.equal(fs.existsSync('config/debug'), false);
  console.log('FYQ OK - catalogue, clé seule, cookie, sources, échecs et confidentialité.');
} finally {
  express.application.listen = listen;
  await browser?.close();
  for (const s of [server, site]) { s?.closeAllConnections(); s?.close(); }
  db?.getDb().close();
  process.chdir(root);
  fs.rmSync(temp, { recursive: true, force: true });
}
