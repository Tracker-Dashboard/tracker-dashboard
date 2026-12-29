import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright';

const cwd = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-guided-'));
const listen = express.application.listen;
let server, browser, db;
process.chdir(temp);
try {
  db = await import('../dist/db.js');
  const { ENGINE_TEMPLATES, legacyGuidedEngine } = await import('../dist/trackerTemplates.js');
  const { start, sanitizeTrackerConfigInput } = await import('../dist/server.js');
  const { fetchApiStats } = await import('../dist/fetcher.js');

  // Récupérer l'application réelle avant le démarrage des tâches planifiées.
  const stop = new Error('test');
  const calls = [];
  express.application.listen = function () {
    server = http.createServer((req, res) => {
      if (req.url.startsWith('/fixture/') && req.url !== '/fixture/api/user') {
        res.writeHead(403);
        return res.end('Login refused');
      }
      if (req.url !== '/fixture/api/user') return this(req, res);
      calls.push(req.headers.authorization);
      res.end(JSON.stringify({ uploaded: '2 GiB', downloaded: '1 GiB', ratio: '2' }));
    });
    throw stop;
  };
  await assert.rejects(start(), err => err === stop);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = origin + '/fixture';
  const setup = await fetch(origin + '/api/auth/setup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test', password: 'test-only-password' }),
  });
  assert.equal(setup.status, 200);
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const api = (url, body) => fetch(origin + '/api/' + url, {
    headers: { cookie, 'Content-Type': 'application/json' },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });

  // Format historique envoyé par gdBuildConfig et normalisé avant écriture.
  function legacy(engine, id) {
    const { login, fetch, dashboard } = ENGINE_TEMPLATES[engine].preset;
    const { config, error } = sanitizeTrackerConfigInput({
      id, name: id, baseUrl: root, login, fetch, dashboard, enabled: false,
    });
    assert.ok(config, error);
    return config;
  }
  for (const id of Object.keys(ENGINE_TEMPLATES)) {
    assert.equal(legacyGuidedEngine(legacy(id, id)), id);
  }
  const old = legacy('unit3d', 'seedcore');
  old.dashboard.byteUnit = 'decimal';
  db.saveTrackerConfig(old);
  db.saveTrackerConfig({ ...old, id: 'copy', baseId: old.id });
  db.saveTrackerConfig({ ...old, id: 'manual', login: { ...old.login, url: 'custom' } });
  db.saveTrackerConfig({ ...old, id: 'explicit', engine: 'other' });
  db.saveTrackerConfig({ ...old, id: 'customapi', api: { url: '/private', fields: {} } });
  const historical = legacy('unit3d', 'historical');
  for (const [field, label] of [['uploadedBytes', 'uploaded'], ['downloadedBytes', 'downloaded'], ['ratio', 'ratio']]) {
    const pattern = label === 'ratio' ? '[\\d\\s.,]+' : '[\\d\\s.,]+\\s*[KMGTPE]?i?B';
    historical.fetch.fields[field].regex = `ratio-bar__${label}[\\s\\S]*?<i[^>]*>[\\s\\S]*?</i>\\s*(?<value>${pattern})`;
  }
  db.saveTrackerConfig(historical);
  const file = { ...old, id: 'file' };
  fs.mkdirSync('config/trackers', { recursive: true });
  fs.writeFileSync('config/trackers/file.json', JSON.stringify(file));
  db.saveTrackerConfig(file);
  db.saveTrackerCredentials(old.id, 'user', 'fixture');
  db.setTrackerCookie(old.id, 'sid=fixture');
  db.setTrackerTotpSecret(old.id, 'TESTONLY');
  db.setTrackerStatSource(old.id, 'scrape');
  db.saveTrackerSchedule(old.id, true, 12, '2030-01-01T00:00:00Z');
  db.saveStatSnapshots([{ ...old, status: 'ok', fields: { ratio: 3 }, lastUpdated: new Date().toISOString() }]);
  const snapshot = () => [
    db.loadRawTrackerConfigsFromDb().find(t => t.id === old.id),
    db.getTrackerCredentials(old.id), db.getTrackerCookie(old.id), db.getTrackerTotpSecret(old.id),
    db.getTrackerStatSource(old.id), db.getTrackerSchedule(old.id), db.listStatSnapshots(old.id),
  ];
  const before = snapshot();
  const effective = id => db.loadTrackerConfigsFromDb().find(t => t.id === id);
  for (const id of ['seedcore', 'copy', 'historical']) assert.equal(effective(id).api.url, 'api/user');
  for (const id of ['manual', 'explicit', 'file']) assert.equal(effective(id).api, undefined);
  assert.equal(effective('customapi').api.url, '/private');
  assert.equal(effective(old.id).dashboard.byteUnit, 'decimal');
  assert.equal(effective(old.id).enabled, false);
  assert.equal(db.effectiveStatSource(effective(old.id)), 'scrape');
  const credentials = async id => (await (await api('credentials')).json()).credentials.find(c => c.trackerId === id);
  assert.equal((await credentials(old.id)).apiSupported, true);
  const duplicate = { ...old, createOnly: true, engine: 'unit3d', enabled: true };
  assert.equal((await api('trackers', duplicate)).status, 409);
  assert.equal((await api('trackers/test', { config: duplicate, username: 'x', password: 'new' })).status, 409);
  const fresh = { ...duplicate, id: 'fresh', name: 'Fresh' };
  assert.equal((await api('trackers', fresh)).status, 200);
  assert.equal(db.loadRawTrackerConfigsFromDb().find(t => t.id === 'fresh').engine, 'unit3d');
  assert.equal((await credentials('fresh')).apiSupported, true);
  assert.equal((await api('trackers/seedcore/apikey', { key: 'test-key' })).status, 200);
  assert.equal((await credentials(old.id)).hasApiKey, true);
  assert.equal(db.effectiveStatSource(effective(old.id)), 'scrape');
  assert.equal(db.getTrackerApiKey('copy'), '');
  assert.deepEqual(calls, []);
  const result = await fetchApiStats(effective(old.id), db.getTrackerApiKey(old.id));
  assert.equal(result.ok, true);
  assert.equal(result.fields.ratio, 2);
  assert.deepEqual(calls, ['Bearer test-key']);
  assert.deepEqual(snapshot(), before);

  // Un succès API ne doit pas masquer un échec de connexion dans le formulaire.
  db.setJsonSetting('fast_fetch', false);
  db.setTrackerApiKey('fresh', 'fixture-key');
  db.setTrackerStatSource('fresh', 'api');
  const edited = structuredClone(fresh);
  edited.createOnly = false;
  edited.explicitForm = true;
  delete edited.login.preStep;
  delete edited.fetch.fields.ratio;
  edited.fetch.mode = 'http';
  const test = await api('trackers/test', { config: edited, username: 'test', password: 'invalid' });
  const failed = await test.json();
  assert.equal(failed.ok, false);
  assert.match(failed.error, /HTTP 403/);
  assert.equal(calls.at(-1), 'Bearer fixture-key');
  assert.equal(db.getTrackerCredentials('fresh'), null);
  assert.equal((await api('trackers', edited)).status, 200);
  assert.equal(effective('fresh').login.preStep, undefined);
  assert.equal(effective('fresh').fetch.fields.ratio, undefined);
  assert.equal(effective('fresh').api.url, 'api/user');
  const avista = { ...legacy('avistaznetwork', 'avtest'), engine: 'avistaznetwork', explicitForm: true };
  delete avista.login.cookieOnly;
  assert.equal((await api('trackers', avista)).status, 200);
  assert.equal(effective('avtest').login.cookieOnly, undefined);

  const executablePath = [chromium.executablePath(), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
  if (executablePath) {
    browser = await chromium.launch({ executablePath });
    const page = await browser.newPage();
    await page.context().addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin, { waitUntil: 'networkidle', timeout: 10000 });
    await page.evaluate(async root => {
      openGuidedTrackerForm();
      document.getElementById('gd-name').value = 'Wizard';
      document.getElementById('gd-baseurl').value = root;
      gdSelectEngine('unit3d');
      await gdPickEngineContinue();
      gdGoStep(4);
      await gdSave(document.querySelector('#gd-summary + div .btn-save'));
      gdOpenInExpert();
      const edited = ntBuildConfig();
      if (edited.engine !== 'unit3d' || !edited.explicitForm || edited.createOnly) throw new Error('Expert handoff failed');
      await ntSaveTracker(document.querySelector('button[onclick="ntSaveTracker(this)"]'));
      openNewTrackerForm();
      if (ntBuildConfig().engine) throw new Error('Unexpected engine');
    }, root);
    for (const id of ['wizard', 'seedcore']) {
      await page.evaluate(id => openTrackerConfig(id), id);
      await page.locator('#tracker-def-' + id + ' .definition-advanced > summary').click({ timeout: 5000 });
      await page.locator('#credential-apikey-' + id).waitFor({ timeout: 5000 });
    }
    assert.equal(db.loadRawTrackerConfigsFromDb().find(t => t.id === 'wizard').engine, 'unit3d');
    assert.equal(effective('wizard').explicitForm, true);
    assert.equal(db.getTrackerApiKey(old.id), 'test-key');
    assert.deepEqual(snapshot(), before);
    console.log('Chromium OK : assistant et champ API sur les deux fiches.');
  } else {
    console.log('Test Chromium ignoré, navigateur absent.');
  }
  console.log('Assistant OK : anciens modèles, doublons, secrets, planning et historique.');
} finally {
  express.application.listen = listen;
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
  db?.getDb().close();
  process.chdir(cwd);
  fs.rmSync(temp, { recursive: true, force: true });
}
