import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright';

const cwd = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-engines-'));
const listen = express.application.listen;
let app, db, browser, deadline;
const calls = [];
const mode = { browser: 'ok', flaresolverr: 'ok', trawl: 'ok' };
const html = '<span>Ratio 42</span>';
const server = http.createServer(async (req, res) => {
  const [, engine, endpoint] = req.url.split('/');
  if (engine === 'fixture') {
    if (endpoint === 'json') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ ratio: 43 }));
    }
    return res.end(html);
  }
  if (!Object.hasOwn(mode, engine)) return app(req, res);
  const state = mode[engine];
  const send = data => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(data));
  };
  if (req.method === 'GET') {
    if (state === 'html') return res.end('<html>Documentation</html>');
    if (state === 'redirect') {
      res.writeHead(301, { location: '/fixture' });
      return res.end();
    }
    if (endpoint === 'version') return send({ ok: true, runtime: 'tracker-dashboard-browser', apiVersion: state === 'old' ? 0 : 1 });
    if (endpoint === 'health') return send({ status: 'ok', pool: {} });
    return send({ msg: 'FlareSolverr is ready!', version: 'test' });
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const payload = JSON.parse(raw);
  if (payload.cmd === 'sessions.list') {
    assert.deepEqual(Object.keys(payload), ['cmd']);
    return send(state === 'invalid' ? { status: 'ok' } : { status: 'ok', sessions: ['private-session'] });
  }
  if (engine === 'browser' && endpoint !== 'fetch') return send({ ok: true });
  const url = origin + (state === 'login' ? '/login' : '/fixture?token=test-secret');
  if (engine === 'browser') {
    calls.push({ engine });
    if (state === 'native') {
      const { fetchWithBrowser } = await import('../dist/browserFetcher.js');
      try {
        return send({ ok: true, ...await fetchWithBrowser(payload.tracker, payload.credentials, payload.overrides) });
      } catch (error) {
        return send({ ok: false, error: error.message });
      }
    }
    if (state === 'slow') await new Promise(resolve => setTimeout(resolve, 100));
    if (state === 'typed') return send({ ok: false, challenge: true, error: 'Interruption' });
    if (state === 'ordinary') return send({ ok: false, challenge: false, error: 'Cloudflare challenge' });
    if (state === 'empty') return send({ ok: true, url: 'https://challenge.example/?token=test-secret', html: 'unknown' });
    if (state === 'challenge') return send({ ok: false, error: 'Cloudflare challenge' });
    return send({ ok: true, url, html });
  }
  calls.push({ engine, ...payload });
  if (state === 'broken') return send({ status: 'error', message: 'HTTP 503 sid=test-secret' });
  if (payload.cmd === 'sessions.create') return send({ status: 'ok', session: payload.session || 'local-session' });
  if (payload.cmd === 'sessions.destroy') return send({ status: 'ok' });
  if (state === 'slow') {
    res.write('{"status":');
    await new Promise(resolve => setTimeout(resolve, 300));
    return res.end('"ok"}');
  }
  if (state === 'malformed') return res.end('{');
  deadline?.abort();
  return send({ status: 'ok', solution: { status: 200, url, response: state === 'empty' ? 'unknown' : html } });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
process.env.BROWSER_RUNTIME_URL = origin + '/browser';
process.env.FLARESOLVERR_TIMEOUT_MS = '90000';
process.env.FLARESOLVERR_URL = origin + '/flaresolverr';
process.env.TRAWL_URL = origin + '/trawl';
process.chdir(temp);
try {
  db = await import('../dist/db.js');
  const { start } = await import('../dist/server.js');
  const { measureEngine, getCollectionEngine } = await import('../dist/collectionEngines.js');
  const stop = new Error('test');
  express.application.listen = function () { app = this; throw stop; };
  await assert.rejects(start(), error => error === stop);
  const tracker = {
    id: 'demo', name: 'Demo', enabled: true, baseUrl: origin + '/fixture/',
    login: { url: 'login', method: 'POST', cookieOnly: true, body: {}, failurePatterns: [] },
    fetch: { mode: 'browser', url: 'account', responseType: 'html', fields: {
      ratio: { regex: 'Ratio (?<value>\\d+)', transform: 'number' },
    } },
  };
  db.saveTrackerConfig(tracker);
  db.setTrackerCookie(tracker.id, 'sid=test-secret');
  db.setJsonSetting('fast_fetch', false);
  assert.equal((await fetch(origin + '/api/collection-metrics')).status, 401);
  const setup = await fetch(origin + '/api/auth/setup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test', password: 'test-only-password' }),
  });
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const api = (url, body, method = body ? 'POST' : 'GET') => fetch(origin + '/api/' + url, {
    headers: { cookie, 'Content-Type': 'application/json' }, method,
    body: body && JSON.stringify(body),
  });
  const get = async url => (await api(url)).json();
  const select = (engine, id = 'demo') => api('trackers/' + id + '/collection-engine', { engine });
  const refresh = async () => {
    calls.length = 0;
    return (await (await api('refresh/demo', {})).json()).stat;
  };
  const metrics = async (id = '') => (await get('collection-metrics' + (id ? '?trackerId=' + id : ''))).metrics;
  const pathTaken = () => calls.filter(c => !c.cmd || c.cmd === 'sessions.create').map(c => c.engine);
  const status = async name => (await get(name + '/status')).status;
  for (const service of ['flaresolverr', 'trawl', 'browser-runtime']) {
    const engine = service === 'browser-runtime' ? 'browser' : service;
    const healthy = await status(service);
    assert.equal(healthy.available, true);
    assert.equal(healthy.compatible, true);
    assert.ok(!JSON.stringify(healthy).includes('private-session'));
    for (const response of ['html', 'redirect', engine === 'browser' ? 'old' : 'invalid']) {
      mode[engine] = response;
      assert.equal((await status(service)).available, false, service + ' ' + response);
    }
    mode[engine] = 'ok';
  }
  assert.equal(calls.length, 0);
  assert.equal((await get('credentials')).credentials.find(c => c.trackerId === 'demo').collectionEngine, 'auto');
  assert.equal((await select('unknown')).status, 400);
  assert.equal((await select('browser', 'unknown')).status, 404);
  assert.equal((await api('collection-metrics?trackerId=missing')).status, 404);
  assert.equal((await refresh()).fields.ratio, 42);
  assert.deepEqual(pathTaken(), ['browser']);

  // Le premier service échoue avant de renvoyer du HTML. Le second fournit les statistiques.
  mode.browser = 'challenge';
  mode.flaresolverr = 'broken';
  assert.equal((await refresh()).fields.ratio, 42);
  assert.deepEqual(pathTaken(), ['browser', 'flaresolverr', 'trawl']);
  const trawl = calls.filter(c => c.engine === 'trawl');
  assert.deepEqual(trawl.map(c => c.cmd), ['sessions.create', 'request.get', 'sessions.destroy']);
  assert.ok(trawl[0].session && trawl.every(c => c.session === trawl[0].session));
  assert.equal(trawl[1].cookies[0].value, 'test-secret');

  assert.equal((await select('browser')).status, 200);
  assert.equal((await refresh()).status, 'error');
  assert.deepEqual(pathTaken(), ['browser']);
  mode.browser = 'ok';
  assert.equal((await select('trawl')).status, 200);
  assert.equal((await refresh()).fields.ratio, 42);
  assert.deepEqual(pathTaken(), ['trawl']);
  await select('flaresolverr');
  const failed = await refresh();
  assert.equal(failed.status, 'error');
  assert.doesNotMatch(JSON.stringify(failed), /test-secret/);
  assert.deepEqual(pathTaken(), ['flaresolverr']);
  mode.flaresolverr = 'login';
  assert.equal((await refresh()).status, 'error');
  assert.deepEqual(pathTaken(), ['flaresolverr']);
  assert.equal(calls.at(-1).cmd, 'sessions.destroy');
  mode.flaresolverr = 'ok';
  assert.equal((await refresh()).fields.ratio, 42);
  assert.deepEqual(pathTaken(), ['flaresolverr']);

  // L'aperçu d'une définition ignore le choix enregistré et ne pollue pas les mesures.
  const beforePreview = await metrics('demo');
  const { fetchTracker } = await import('../dist/fetcher.js');
  calls.length = 0;
  assert.equal((await fetchTracker(tracker, { username: '', password: '' }, { preview: true })).status, 'ok');
  assert.deepEqual(pathTaken(), ['browser']);
  assert.deepEqual(await metrics('demo'), beforePreview);

  const duplicate = (await (await api('trackers/demo/duplicate', {})).json()).tracker.id;
  assert.equal(getCollectionEngine(duplicate), 'auto');
  assert.ok((await metrics(duplicate)).every(row => !row.attempts));
  assert.equal(getCollectionEngine('demo'), 'flaresolverr');
  const rows = await metrics('demo');
  assert.deepEqual(rows.map(({ attempts, successes, failures }) => [attempts, successes, failures]), [
    [3, 1, { challenge: 2 }], [4, 1, { http: 2, auth: 1 }], [2, 2, {}],
  ]);
  assert.ok(rows.every(row => Number.isInteger(row.averageMs) && row.averageMs >= 0));
  assert.deepEqual(await metrics(), rows);
  assert.ok(!JSON.stringify(rows).includes('test-secret'));
  const controller = new AbortController();
  await assert.rejects(measureEngine(duplicate, 'browser', { signal: controller.signal }, async () => {
    controller.abort();
    return 'late';
  }));
  assert.deepEqual((await metrics(duplicate))[0].failures, { timeout: 1 });
  assert.equal((await metrics())[0].attempts, 4);
  await select('trawl', duplicate);
  let finish;
  const late = measureEngine(duplicate, 'trawl', {}, () => new Promise(resolve => { finish = resolve; }));
  assert.equal((await api('trackers/' + duplicate, undefined, 'DELETE')).status, 200);
  assert.equal(getCollectionEngine(duplicate), 'auto');
  const replacement = (await (await api('trackers/demo/duplicate', {})).json()).tracker.id;
  assert.equal(replacement, duplicate);
  finish('late');
  await late;
  assert.ok((await metrics(replacement)).every(row => !row.attempts));
  assert.deepEqual(await metrics(), rows);
  assert.equal((await api('trackers/' + replacement, undefined, 'DELETE')).status, 200);

  await select('auto');
  mode.browser = 'empty';
  const emptyPage = await refresh();
  assert.equal(emptyPage.status, 'error');
  assert.doesNotMatch(JSON.stringify(emptyPage), /test-secret/);
  assert.deepEqual(pathTaken(), ['browser']);
  assert.equal((await metrics('demo'))[0].failures.extraction, 1);
  mode.browser = 'typed';
  assert.equal((await refresh()).status, 'ok');
  assert.deepEqual(pathTaken(), ['browser', 'flaresolverr']);
  mode.browser = 'ordinary';
  assert.equal((await refresh()).status, 'error');
  assert.deepEqual(pathTaken(), ['browser']);

  // Deux retours sur le formulaire déclenchent le repli en mode automatique.
  mode.browser = 'login';
  assert.equal((await refresh()).status, 'ok');
  assert.deepEqual(pathTaken(), ['browser', 'browser', 'flaresolverr']);
  await select('browser');
  assert.equal((await refresh()).status, 'error');
  assert.deepEqual(pathTaken(), ['browser', 'browser']);

  // Le délai du runtime peut expirer avant celui du rafraîchissement.
  mode.browser = 'slow';
  const timer = globalThis.setTimeout;
  try {
    globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === 120_000 ? 10 : ms, ...args);
    assert.equal((await refresh()).status, 'error');
    assert.equal((await metrics('demo'))[0].failures.timeout, 1);
  } finally {
    globalThis.setTimeout = timer;
  }
  mode.browser = 'ok';
  await select('auto');
  db.saveTrackerConfig({ ...tracker, fetch: { ...tracker.fetch, antiBotFallback: 'flaresolverr' } });
  assert.equal((await refresh()).status, 'ok');
  assert.deepEqual(pathTaken(), ['flaresolverr']);
  mode.flaresolverr = 'login';
  assert.equal((await refresh()).status, 'ok');
  assert.deepEqual(pathTaken(), ['flaresolverr', 'browser']);
  mode.flaresolverr = 'ok';

  await select('flaresolverr');
  mode.flaresolverr = 'empty';
  const noStats = await refresh();
  assert.equal(noStats.status, 'error');
  assert.doesNotMatch(JSON.stringify(noStats), /test-secret/);
  mode.flaresolverr = 'ok';

  // Une réponse hors délai ne doit plus modifier la configuration du compte.
  const clean = { ...tracker, dashboard: {} };
  db.saveTrackerConfig(clean);
  deadline = new AbortController();
  await assert.rejects(fetchTracker(clean, { username: '', password: '' }, { signal: deadline.signal }), { name: 'AbortError' });
  assert.equal(db.loadTrackerConfigsFromDb().find(t => t.id === 'demo').dashboard?.byteUnit, undefined);
  assert.equal((await metrics('demo'))[1].failures.timeout, 1);
  deadline = undefined;
  await select('auto');

  // Une expiration pendant la lecture du corps ne signifie pas que le JSON est invalide.
  for (const [index, engine] of ['flaresolverr', 'trawl'].entries()) {
    await select(engine);
    const before = (await metrics('demo'))[index + 1].failures.timeout || 0;
    mode[engine] = 'slow';
    try {
      globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === 100_000 ? 100 : ms, ...args);
      assert.equal((await refresh()).status, 'error');
      assert.equal((await metrics('demo'))[index + 1].failures.timeout, before + 1);
    } finally {
      globalThis.setTimeout = timer;
    }
    assert.equal(calls.at(-1).cmd, 'sessions.destroy');
    mode[engine] = 'malformed';
    assert.equal((await refresh()).status, 'error');
    assert.equal((await metrics('demo'))[index + 1].failures.protocol, 1);
    mode[engine] = 'ok';
  }
  await select('auto');

  // Les définitions HTTP continuent d'utiliser leur chemin habituel en automatique.
  db.saveTrackerConfig({ ...tracker, fetch: { ...tracker.fetch, mode: 'http' } });
  const totals = await metrics();
  assert.equal((await refresh()).fields.ratio, 42);
  assert.deepEqual(pathTaken(), []);
  assert.deepEqual(await metrics(), totals);
  assert.equal((await (await select('browser')).json()).requiresBrowser, true);
  assert.equal((await refresh()).fields.ratio, 42);
  assert.deepEqual(pathTaken(), ['browser']);
  const reopened = await import('../dist/db.js?reopened');
  assert.equal(reopened.getJsonSetting('collection_engine.demo', null), 'browser');
  assert.ok(reopened.getDb().prepare('SELECT count(*) AS n FROM collection_metrics').get().n > 0);
  reopened.getDb().close();
  await select('auto');

  const executablePath = [chromium.executablePath(), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
  if (executablePath) {
    // Envoyer une définition HTTP/JSON au véritable backend Chromium local.
    const launch = chromium.launchPersistentContext;
    try {
      chromium.launchPersistentContext = (dir, options) => launch.call(chromium, dir, { ...options, executablePath });
      mode.browser = 'native';
      db.saveTrackerConfig({ ...tracker, fetch: {
        mode: 'http', url: 'json', responseType: 'json', fields: { ratio: { path: 'ratio', transform: 'number' } },
      } });
      await select('browser');
      const json = await refresh();
      assert.equal(json.fields.ratio, 43, json.error);
      assert.deepEqual(pathTaken(), ['browser']);
    } finally {
      chromium.launchPersistentContext = launch;
      mode.browser = 'ok';
      db.saveTrackerConfig(tracker);
      await select('auto');
    }
    browser = await chromium.launch({ executablePath });
    for (const [locale, width] of [['fr-FR', 1280], ['en-GB', 390]]) {
      const page = await browser.newPage({ locale, viewport: { width, height: 900 } });
      page.setDefaultTimeout(5000);
      await page.context().addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
      await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      await page.goto(origin, { waitUntil: 'networkidle' });
      await page.evaluate(() => openTrackerConfig('demo'));
      await page.locator('#tracker-def-demo .definition-advanced > summary').click();
      const choice = page.locator('#collection-engine-demo');
      assert.equal(await choice.inputValue(), width === 1280 ? 'auto' : 'trawl');
      await page.route('**/collection-engine', route => route.fulfill({ status: 500, json: { ok: false } }), { times: 1 });
      await choice.selectOption('browser');
      await page.waitForFunction(() => !document.getElementById('collection-engine-demo').disabled);
      assert.equal(await choice.inputValue(), width === 1280 ? 'auto' : 'trawl');
      const saved = page.waitForResponse(r => r.url().endsWith('/collection-engine'));
      await choice.selectOption(width === 1280 ? 'trawl' : 'auto');
      assert.ok((await saved).ok());
      const panel = page.locator('.engine-metrics[data-id="demo"]');
      await panel.locator('summary').click();
      await panel.locator('progress').first().waitFor();
      assert.equal(await panel.locator('article').count(), 3);
      assert.match(await panel.innerText(), width === 1280 ? /Durée moyenne/ : /Average duration/);
      await page.evaluate(() => showView('proxies'));
      await page.locator('#all-engine-metrics summary').click();
      await page.locator('#all-engine-metrics progress').first().waitFor();
      mode.flaresolverr = 'redirect';
      await page.evaluate(() => loadFlareSolverrStatus());
      assert.match(await page.locator('#flaresolverr-badge').innerText(), /incompatible/);
      mode.flaresolverr = 'ok';
      await page.close();
    }
    console.log('Collection engine checks OK (Chromium FR/EN)');
  } else {
    console.warn('Chromium absent, tests JSON natif et interface FR/EN ignorés.');
    console.log('Collection engine checks OK (API uniquement)');
  }
} finally {
  express.application.listen = listen;
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  db?.getDb().close();
  process.chdir(cwd);
  fs.rmSync(temp, { recursive: true, force: true });
}
