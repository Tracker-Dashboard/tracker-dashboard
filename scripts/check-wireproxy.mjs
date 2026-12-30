import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import axios from 'axios';
import express from 'express';
import { chromium } from 'playwright';
import { parseWireGuard, WireGuardError } from '../dist/wireguard.js';
import { closeWireproxies } from '../dist/wireproxy.js';

const key = () => randomBytes(32).toString('base64');
const privateKey = key(), psk = key();
const profile = [
  '[Interface]', 'PrivateKey = ' + privateKey, 'Address = 10.1.1.2/32, fd00::2/128',
  'DNS = 10.1.1.1, fd00::1', 'MTU = 1370 # comment', '[Peer]', 'PublicKey = ' + key(),
  'PresharedKey = ' + psk, 'Endpoint = vpn.example.org:51820', 'AllowedIPs = 0.0.0.0/0, ::/0',
  'PersistentKeepalive = 25',
].join('\r\n');
const parsed = parseWireGuard(profile);
assert.ok(!parsed.canonical.includes('#') && parsed.canonical.includes('PresharedKey = ' + psk));
assert.equal(parsed.id, parseWireGuard(parsed.canonical).id);
for (const invalid of [
  ...['[Peer]', '[http]', '[Socks5]', 'PostUp = id', 'PreDown = x', 'Include = file', 'WGConfig = file',
    'AllowedIPs = 0.0.0.0/0', 'ListenPort = 1234', 'Unknown = x'].map(s => profile + '\n' + s),
  ...['$KEY', '/private/key', 'broken', Buffer.alloc(32).toString('base64')].map(s => profile.replace(privateKey, s)),
  ...['localhost', '127.0.0.1', '10.0.0.1', '[::1]', '[fc00::1]', '[::ffff:7f00:1]', '169.254.169.254',
    'x@vpn.example.org', 'bad/a', '0x7f000001'].map(host => profile.replace('vpn.example.org', host)),
  profile.replace('51820', '0'), profile.replace('51820', '65536'), profile.replace('1370', '8'),
  profile.replace('= 25', '= -1'), profile.replace('/32', '/33'), profile.replace('DNS', 'Table'),
  profile.replace('10.1.1.1, fd00::1', 'x.invalid'), profile.replace('10.1.1.2/32', '0.0.0.0/32'),
  profile.replace('10.1.1.2/32', '::ffff:7f00:1/128'), profile.replace('0.0.0.0/0', '10.0.0.0/8'),
  profile.replace('AllowedIPs', 'Other'), profile.replace('::/0', '::/129'), profile + '#'.repeat(16384),
]) assert.throws(() => parseWireGuard(invalid), e => e instanceof WireGuardError && !e.message.includes(privateKey));

if (process.platform !== 'linux') {
  console.log('WireGuard parser OK · Linux runtime tests skipped');
  process.exit(0);
}

const cwd = process.cwd();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-wireguard-'));
const servers = [];
async function listen(server, port = 0) {
  servers.push(server);
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}
async function until(condition, message = 'timeout') {
  for (let i = 0; i < 150; i++) {
    if (await condition()) return;
    await delay(25);
  }
  assert.fail(message);
}
const read = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const starts = () => read('starts').trim().split('\n').filter(Boolean).map(line => line.split(' ').map(Number));
const stopped = pid => !fs.existsSync('/proc/' + pid);
const mode = value => fs.writeFileSync('mode', value);
const binary = path.join(dir, 'fake.mjs');
const config = profile.replace('vpn.example.org', '[2606:4700:4700::1111]');
const wg = { enabled: true, type: 'wireguard', wireguardConfig: config };
const previousListen = express.application.listen;
let db, runtime, browser;
process.chdir(dir);
try {
  fs.writeFileSync(binary, '#!' + process.execPath + '\n' + fs.readFileSync(
    path.join(cwd, 'scripts/fixtures/wireproxy.mjs'), 'utf8'), { mode: 0o700 });
  const reserved = net.createServer();
  const runtimePort = await listen(reserved);
  await new Promise(resolve => reserved.close(resolve));
  process.env.BROWSER_RUNTIME_URL = 'http://127.0.0.1:' + runtimePort;
  process.env.BROWSER_RUNTIME_TOKEN = randomBytes(32).toString('hex');
  process.env.WIREPROXY_BIN = 'relative/path';
  process.env.TMPDIR = dir;
  let direct = 0, forwarded = 0, logins = 0;
  const target = await listen(net.createServer(socket => { direct++; socket.destroy(); }));
  const baseUrl = 'http://127.0.0.1:' + target;
  const fixture = (req, res) => {
    forwarded++;
    assert.equal(req.headers['proxy-authorization'], undefined);
    if (req.method === 'GET' && req.url.endsWith('/login')) return res.end('<form class="auth-form__form"></form>');
    if (req.url === '/login' && req.method === 'POST') logins++;
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: baseUrl + '/done' });
      return res.end();
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ip: '2001:db8::42', ratio: 42 }));
  };
  // Le test d'IP utilise son véritable chemin TLS sans sortir du poste.
  execFileSync('openssl', ['req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '1', '-subj', '/CN=api.ipify.org',
    '-addext', 'subjectAltName=DNS:api.ipify.org,DNS:api6.ipify.org,DNS:tracker.invalid'], { stdio: 'ignore' });
  tls.setDefaultCACertificates([read('cert.pem')]);
  const plain = await listen(http.createServer(fixture));
  const secure = await listen(https.createServer({ cert: read('cert.pem'), key: read('key.pem') }, fixture));
  fs.writeFileSync('ports', JSON.stringify({ plain, secure }));
  axios.interceptors.request.use(request => {
    if (request.url.includes('ipify.org')) {
      assert.equal(request.proxy, false);
      assert.ok(request.httpsAgent);
    }
    return request;
  });
  db = await import('../dist/db.js');
  const proxy = await import('../dist/proxy.js');
  const { fetchTracker, pingTracker, fetchApiStats } = await import('../dist/fetcher.js');
  const { fetchTrackerLogo } = await import('../dist/logos.js');
  const backend = await import('../dist/browserBackend.js');
  const { start } = await import('../dist/server.js');
  let app;
  const stop = Error('fixture');
  express.application.listen = function () { app = this; throw stop; };
  await assert.rejects(start(), error => error === stop);
  express.application.listen = previousListen;
  const origin = 'http://127.0.0.1:' + await listen(http.createServer(app));
  const setup = await fetch(origin + '/api/auth/setup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test', password: 'fixture-only' }),
  });
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const api = async (route, body) => {
    const response = await fetch(origin + '/api/' + route, {
      method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    assert.ok(![privateKey, psk, '[Interface]', 'encryptedWireguard'].some(secret => text.includes(secret)));
    return JSON.parse(text);
  };
  const save = payload => api('settings/proxy', payload);
  const overrides = list => api('settings/proxy-overrides', { overrides: list });
  const test = payload => api('proxy/test', { type: 'wireguard', ...payload });
  const detect = (url = baseUrl) => api('tracker-engines/detect', { baseUrl: url });
  const tracker = {
    id: 'demo', name: 'Demo', enabled: true, baseUrl,
    login: { url: '/login', method: 'POST', cookieOnly: true, body: {}, failurePatterns: [] },
    fetch: { mode: 'http', url: '/redirect', responseType: 'json', fields: { ratio: { path: 'ratio', transform: 'number' } } },
  };
  db.saveTrackerConfig(tracker);
  db.setTrackerCookie(tracker.id, 'sid=fixture');
  assert.equal((await fetch(origin + '/api/settings/proxy')).status, 401);
  for (const type of ['http', 'https', 'socks4', 'socks5']) {
    assert.ok(proxy.buildProxyConfig({ type, enabled: true, host: 'proxy.invalid', port: '80' }).httpsAgent);
  }
  assert.equal(proxy.toSshConfig({ type: 'ssh', host: 'ssh.invalid', port: '22' }).port, 22);
  for (const type of ['http', 'https', 'socks4', 'socks5', 'ssh']) {
    assert.ok((await save({ type, enabled: true, host: 'proxy.invalid', port: '1080' })).ok);
    assert.equal((await api('settings/proxy')).enabled, true, type);
    assert.ok((await save({ port: '1081' })).ok);
    assert.equal((await api('settings/proxy')).enabled, false, type);
  }
  assert.equal((await save(wg)).ok, true);
  assert.ok((await api('settings/proxy')).hasWireguard);
  const saved = proxy.loadProxySettings().encryptedWireguard;
  assert.ok(saved && !JSON.stringify(proxy.loadProxySettings()).includes(privateKey));
  assert.equal(fs.statSync('config/observe.key').mode & 0o777, 0o600);
  assert.ok((await save({ type: 'wireguard' })).ok);
  assert.equal((await api('settings/proxy')).enabled, true);
  assert.ok((await save({ enabled: true })).ok);
  assert.equal((await save({ ...wg, wireguardConfig: config + '\nPostUp = something' })).ok, false);
  assert.equal(proxy.loadProxySettings().encryptedWireguard, saved);
  assert.throws(() => proxy.getProxyConfig('demo'), WireGuardError);
  await assert.rejects(proxy.ensureProxyReady('demo'), /WIREPROXY_BIN/);
  fs.mkdirSync('public/logos', { recursive: true });
  fs.writeFileSync('public/logos/demo.svg', '<svg/>');
  assert.ok(await fetchTrackerLogo(tracker, true));
  assert.equal(await fetchTrackerLogo({ ...tracker, id: 'without-logo' }, true), false);
  const manual = await api('refresh/demo', {});
  assert.equal(manual.stat.status, 'error');
  assert.match(manual.stat.error, /WIREPROXY_BIN/);
  const preview = await api('trackers/test', { config: tracker, cookie: 'sid=fixture' });
  assert.equal(preview.ok, false);
  assert.match(preview.error, /WIREPROXY_BIN/);
  assert.equal((await api('beta/trackers/demo/proxy-check')).ok, false);
  assert.equal((await detect()).ok, false);
  await assert.rejects(backend.fetchWithBrowser(tracker, {}), WireGuardError);
  await assert.rejects(backend.fetchRawHtmlWithBrowser(baseUrl, 'demo'), WireGuardError);
  assert.equal(direct, 0);

  process.env.WIREPROXY_BIN = binary;
  const change = () => ({ ...wg, wireguardConfig: config.replace(privateKey, key()) });
  mode('exit');
  assert.equal((await test(change())).ok, false);
  assert.equal(starts().length, 2);
  mode('collision');
  let stolen = 0;
  const collision = test(change());
  await until(() => starts().length === 3);
  const unrelated = net.createServer(socket => socket.on('data', data => { stolen += data.length; }));
  await listen(unrelated, starts().at(-1)[1]);
  assert.equal((await collision).ok, false);
  assert.equal(stolen, 0);
  unrelated.close();
  mode('healthy');
  const mark = starts().length;
  await Promise.all(Array.from({ length: 10 }, () => proxy.ensureProxyReady('demo')));
  assert.equal(starts().length, mark + 1);
  const pid = starts().at(-1)[0];
  const options = proxy.getProxyConfig('demo');
  assert.equal(options.proxy, false);
  assert.deepEqual(await test(), { ok: true, ip: '2001:db8::42' });
  assert.equal(starts().length, mark + 1);
  assert.equal((await test({ wireguardConfig: config.replace('1370', '1400') })).ok, false);
  assert.equal((await axios.get('https://tracker.invalid/', options)).data.ratio, 42);
  await axios.get('http://[fd00::42]/', options);
  assert.ok(read('connections').includes('[fd00::42]:80'));
  assert.ok((await pingTracker(tracker)).reachable);
  assert.equal((await fetchTracker(tracker, { username: '', password: '' })).fields.ratio, 42);
  const login = { ...tracker.login, cookieOnly: false, body: { username: '{{username}}' } };
  const signedIn = await fetchTracker({ ...tracker, login }, { username: 'test', password: 'synthetic' });
  assert.equal(signedIn.fields.ratio, 42);
  assert.equal(logins, 1);
  const apiTracker = { ...tracker, api: { url: '/stats', fields: { ratio: { path: 'ratio', transform: 'number' } } } };
  assert.ok((await fetchApiStats(apiTracker, 'synthetic')).ok);
  assert.ok((await api('beta/trackers/demo/proxy-check')).ok);
  const other = { ...change(), id: 'other', label: 'other', trackers: ['demo'] };
  assert.ok((await overrides([other])).ok);
  await proxy.ensureProxyReady('demo');
  assert.notEqual(proxy.getProxyConfig('demo').httpAgent, options.httpAgent);
  const otherPid = starts().at(-1)[0];
  const masked = (await api('settings/proxy-overrides')).overrides[0];
  assert.ok(masked.hasWireguard);
  assert.ok((await overrides([{ ...masked, label: 'renamed' }])).ok);
  assert.ok((await test({ overrideId: 'other' })).ok);
  assert.equal(starts().at(-1)[0], otherPid);
  assert.ok((await overrides([{ ...other, wireguardConfig: config }])).ok);
  await until(() => stopped(otherPid));
  assert.ok((await save({ enabled: false })).ok);
  assert.ok((await save({})).ok);
  assert.equal((await api('settings/proxy')).enabled, false);
  assert.equal(proxy.getProxyConfig('demo').httpAgent, options.httpAgent);
  assert.deepEqual(proxy.getProxyConfig('global'), {});
  assert.equal((await detect()).engine, 'unit3d'); // seule la surcharge est active
  assert.ok((await save({ enabled: true })).ok);
  const bypass = { id: 'direct', type: 'direct', enabled: true, trackers: ['demo'] };
  assert.ok((await overrides([bypass])).ok);
  assert.equal(proxy.resolveProxyForTracker('demo').type, 'direct');
  assert.deepEqual(proxy.getProxyConfig('demo'), {});
  assert.equal((await detect(baseUrl + '/new')).engine, 'unit3d'); // site inconnu, proxy global

  // Même URL, routes différentes : aucun contact, quel que soit l'ordre des comptes.
  const duplicate = { ...tracker, id: 'duplicate', name: 'Z', baseUrl: baseUrl + '/' };
  db.saveTrackerConfig(duplicate);
  const beforeDetection = [direct, forwarded, starts().length];
  assert.ok((await detect()).manualOnly);
  db.saveTrackerConfig({ ...duplicate, name: 'A' });
  assert.ok((await detect(baseUrl.toUpperCase())).manualOnly);
  assert.ok((await overrides([other])).ok);
  assert.ok((await detect()).manualOnly); // deux profils WireGuard distincts
  assert.deepEqual([direct, forwarded, starts().length], beforeDetection);
  assert.ok((await overrides([{ ...other, wireguardConfig: config }])).ok);
  assert.equal((await detect()).engine, 'unit3d'); // même profil chiffré deux fois
  db.deleteTrackerConfig(duplicate.id);
  assert.ok((await overrides([])).ok);

  const v6 = change().wireguardConfig.replace('10.1.1.2/32, ', '').replace('10.1.1.1, ', '').replace('0.0.0.0/0, ', '');
  assert.ok((await test({ wireguardConfig: v6 })).ok);
  assert.ok(read('connections').includes('api6.ipify.org:443'));
  mode('broken');
  const unsaved = change();
  assert.equal((await test(unsaved)).ok, false);
  await until(() => stopped(starts().at(-1)[0]));
  assert.equal(proxy.loadProxySettings().encryptedWireguard, saved);
  assert.ok((await test()).ok);
  const hanging = axios.get('http://hang.invalid/', { ...options, timeout: 5000 }).then(() => false, () => true);
  await until(() => read('connections').includes('hang.invalid:80'));
  process.kill(pid, 'SIGKILL');
  assert.ok(await hanging);
  await until(() => stopped(pid));
  await assert.rejects(axios.get(baseUrl, options));
  await assert.rejects(proxy.ensureProxyReady('demo'), WireGuardError);
  await delay(550);
  await proxy.ensureProxyReady('demo');
  const brokenPid = starts().at(-1)[0];
  assert.equal((await pingTracker(tracker)).reachable, false);
  assert.equal((await fetchTracker(tracker, { username: '', password: '' })).status, 'error');
  assert.equal((await api('beta/trackers/demo/proxy-check')).ok, false);
  const { fetchWithSolver } = await import('../dist/flareSolverr.js');
  for (const provider of ['trawl', 'flaresolverr']) {
    await assert.rejects(fetchWithSolver(provider, tracker, {}, { baseUrl }), /WireGuard/);
  }
  const { curlImpersonateGet, CurlSession } = await import('../dist/curlImpersonate.js');
  process.env.CURL_IMPERSONATE_BIN = process.execPath;
  await assert.rejects(curlImpersonateGet('demo', baseUrl), /WireGuard/);
  await assert.rejects(new CurlSession('demo').request(baseUrl), /WireGuard/);

  const executablePath = [chromium.executablePath(), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
  // Le contexte est réservé pendant le lancement, y compris si Chromium échoue.
  const { fetchWithBrowser } = await import('../dist/browserFetcher.js');
  const launch = chromium.launchPersistentContext;
  const blocked = Promise.withResolvers();
  let launches = 0;
  chromium.launchPersistentContext = async () => {
    if (++launches === 1) await blocked.promise;
    throw Error('fixture launch failure');
  };
  try {
    const visit = () => fetchWithBrowser({ ...tracker, baseUrl: 'https://tracker.invalid' }, {}, {
      engine: 'chromium', proxy: { server: baseUrl, wireproxy: true, password: 'fixture' },
    });
    const opening = assert.rejects(visit(), /fixture launch failure/);
    await assert.rejects(visit(), /occupé/);
    assert.equal(launches, 1);
    blocked.resolve();
    await opening;
    await assert.rejects(visit(), /fixture launch failure/);
    assert.equal(launches, 2);
  } finally {
    blocked.resolve();
    chromium.launchPersistentContext = launch;
  }
  if (executablePath) {
    runtime = spawn(process.execPath, ['--experimental-sqlite', path.join(cwd, 'dist/browserRuntime.js')], {
      env: { ...process.env, BROWSER_RUNTIME_PORT: String(runtimePort), BROWSER_RUNTIME_HOST: '127.0.0.1',
        CHROMIUM_PATH: executablePath }, stdio: 'ignore',
    });
    await until(() => fetch(process.env.BROWSER_RUNTIME_URL + '/health').then(r => r.ok, () => false), 'browser runtime');
    // La cible loopback est volontaire. Le bypass implicite de Chromium serait une fuite.
    const secureUrl = 'https://127.0.0.1:' + target;
    const before = read('connections').length;
    await assert.rejects(backend.fetchWithBrowser({ ...tracker, baseUrl: secureUrl }, {}));
    await assert.rejects(backend.fetchRawHtmlWithBrowser(secureUrl, tracker.id));
    assert.ok(read('connections').slice(before).includes('127.0.0.1:' + target), 'authenticated Chromium CONNECT');
    const bad = await fetch(process.env.BROWSER_RUNTIME_URL + '/wireproxy/fetch-raw', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Browser-Runtime-Token': process.env.BROWSER_RUNTIME_TOKEN },
      body: JSON.stringify({ url: secureUrl, proxy: { ...backend.browserProxy(proxy.loadProxySettings()), username: '0'.repeat(32) } }),
    });
    assert.equal(bad.status, 503);
    console.log('WireGuard · Chromium, runtime and failed CONNECT OK');
  }
  assert.equal(direct, 0);
  assert.ok(forwarded > 6);
  mode('healthy');
  process.kill(brokenPid, 'SIGKILL');
  await until(() => stopped(brokenPid));
  await until(() => proxy.ensureProxyReady('demo').then(() => true, () => false), 'restart after backoff');
  assert.ok((await test()).ok);
  const recovered = starts().at(-1)[0];
  assert.ok((await save(change())).ok);
  await until(() => stopped(recovered));
  await proxy.ensureProxyReady('demo');
  assert.ok((await test()).ok);
  const replacement = starts().at(-1)[0];
  await proxy.withTrackerProxy('demo', async () => {
    assert.ok((await save({ enabled: false })).ok);
    assert.throws(() => proxy.getProxyConfig('demo'), WireGuardError);
  });
  await until(() => stopped(replacement));
  assert.ok((await overrides([other])).ok);
  await proxy.ensureProxyReady('demo');
  const standalone = starts().at(-1)[0];
  assert.ok((await overrides([])).ok);
  await until(() => stopped(standalone));

  // Supprimer un tracker ne modifie que ses affectations WireGuard.
  const pair = ['wg-one', 'wg-two'];
  for (const id of pair) db.saveTrackerConfig({ ...tracker, id });
  const legacy = ['http', 'https', 'socks4', 'socks5', 'ssh', 'direct'].map(type =>
    ({ id: type, type, enabled: false, trackers: pair }));
  assert.ok((await overrides([{ ...other, trackers: pair }, ...legacy])).ok);
  const previous = proxy.loadProxyOverrides().slice(1);
  await proxy.ensureProxyReady(pair[0]);
  const sharedPid = starts().at(-1)[0];
  for (const [index, id] of pair.entries()) {
    const response = await fetch(origin + '/api/trackers/' + id, { method: 'DELETE', headers: { cookie } });
    assert.ok((await response.json()).ok);
    const [shared, ...unchanged] = proxy.loadProxyOverrides();
    assert.deepEqual(shared.trackers, pair.slice(index + 1));
    assert.deepEqual(unchanged, previous);
    if (shared.trackers.length) assert.ok(proxy.getProxyConfig(pair[1]).httpsAgent);
  }
  await until(() => stopped(sharedPid));
  assert.ok((await overrides([])).ok);

  // La perte de la clé ne doit ni autoriser un accès direct, ni empêcher
  // la réparation des profils un par un ou le nettoyage d'un compte.
  const lost = 'wg-lost';
  db.saveTrackerConfig({ ...tracker, id: lost });
  db.setTrackerCookie(lost, 'sid=fixture');
  db.setTrackerTotpSecret(lost, 'fixture');
  db.setTrackerApiKey(lost, 'fixture');
  db.setTrackerApiUser(lost, 'fixture');
  assert.ok((await save(wg)).ok);
  const assigned = { ...other, trackers: [lost, tracker.id] };
  assert.ok((await overrides([assigned])).ok);
  // En cas d'échec d'écriture, l'ensemble de la suppression est annulé.
  assert.throws(() => db.deleteTrackerConfig(lost, () => {
    db.setTrackerCookie(lost, '');
    throw Error('rollback');
  }), /rollback/);
  assert.ok(db.loadRawTrackerConfigsFromDb().some(t => t.id === lost));
  assert.equal(db.getTrackerCookie(lost), 'sid=fixture');
  const rotateKey = () => fs.writeFileSync('config/observe.key', randomBytes(32));
  rotateKey();
  assert.ok((await save(wg)).ok);
  await assert.rejects(proxy.ensureProxyReady(tracker.id), /illisible/);
  assert.throws(() => proxy.getProxyConfig(tracker.id), /illisible/);
  assert.equal((await overrides([{ ...assigned, wireguardConfig: config.replace('1370', '1400') }])).ok, false);
  assert.ok((await overrides([assigned])).ok);
  rotateKey();
  assert.ok((await overrides([assigned])).ok);
  await assert.rejects(proxy.ensureProxyReady(), /illisible/);
  assert.ok((await save(wg)).ok);
  rotateKey();
  const deleted = await fetch(origin + '/api/trackers/' + lost, { method: 'DELETE', headers: { cookie } });
  assert.equal(deleted.status, 200);
  for (const get of [db.getTrackerCookie, db.getTrackerTotpSecret, db.getTrackerApiKey, db.getTrackerApiUser]) {
    assert.equal(get(lost), '');
  }
  assert.deepEqual(proxy.loadProxyOverrides()[0].trackers, [tracker.id]);
  await assert.rejects(proxy.ensureProxyReady(tracker.id), /illisible/);
  assert.ok((await overrides([])).ok);
  assert.ok((await save({ ...wg, enabled: false })).ok);
  assert.equal(direct, 0);

  if (executablePath) {
    browser = await chromium.launch({ executablePath });
    const page = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1360, height: 900 } });
    page.setDefaultTimeout(7500);
    await page.context().addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin + '/#/proxies', { waitUntil: 'networkidle' });
    const panel = page.locator('#wg-global');
    await panel.waitFor();
    assert.match(await panel.locator('.wg-status').textContent(), /enregistré/);
    const delayed = await panel.evaluate(async editor => {
      const file = editor.querySelector('input[type=file]');
      const reset = editor.querySelector('.wg-reset');
      const result = document.getElementById('proxy-test-result');
      const response = Promise.withResolvers();
      const reading = Promise.withResolvers();
      const original = window.fetch;
      try {
        window.fetch = () => response.promise;
        const request = testProxy();
        Object.defineProperty(file, 'files', {
          value: [{ size: 12, text: () => reading.promise }], configurable: true,
        });
        file.onchange();
        reset.click();
        reading.resolve('cancelled');
        response.resolve(Response.json({ ok: true, ip: '192.0.2.42' }));
        await request;
        return { cancelled: !wireGuardInput(editor), result: result.textContent };
      } finally {
        delete file.files;
        window.fetch = original;
      }
    });
    assert.deepEqual(delayed, { cancelled: true, result: '' });
    await panel.locator('input[type=file]').setInputFiles({
      name: 'client.conf', mimeType: 'text/plain', buffer: Buffer.from(config),
    });
    await panel.locator('.wg-reset').waitFor();
    await page.locator('#proxy-enabled + .toggle-track').click();
    await page.locator('[onclick="testProxy()"]').click();
    await page.locator('#proxy-test-result').filter({ hasText: '2001:db8::42' }).waitFor();
    await page.locator('[onclick="saveSettings()"]').click();
    await panel.locator('.wg-reset').waitFor({ state: 'hidden' });
    await page.locator('[onclick="addProxyOverride()"]').click();
    const card = page.locator('.proxy-override-card').last();
    await card.locator('select').selectOption('wireguard');
    await card.locator('[data-field=label]').fill('VPN dédié');
    await card.locator('[data-tid=demo]').check();
    await card.locator('[data-field=enabled] + .toggle-track').click();
    await card.locator('.wg-editor input[type=password]').evaluate((input, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }));
    }, config);
    await card.locator('.wg-reset').waitFor();
    // Une réponse tardive ne peut pas écraser un profil saisi entre-temps.
    // Seule la section en cours d'enregistrement est verrouillée.
    for (const global of [true, false]) {
      const locks = await page.evaluate(async global => {
        const original = window.fetch;
        const response = Promise.withResolvers();
        const disabled = () => ['#wg-global', '#proxy-overrides-list'].map(selector =>
          document.querySelector(selector + ' input[type=file]').matches(':disabled'));
        try {
          window.fetch = () => response.promise;
          const saving = global ? saveSettings() : saveProxyOverrides();
          const during = disabled();
          response.resolve(Response.json({ ok: false, error: 'fixture' }));
          await saving;
          return [during, disabled()];
        } finally { window.fetch = original; }
      }, global);
      assert.deepEqual(locks, [[global, !global], [false, false]]);
    }
    await card.locator('.wg-test').click();
    await card.locator('.wg-result').filter({ hasText: '2001:db8::42' }).waitFor();
    assert.ok(!(await page.content()).includes(privateKey));
    await page.locator('[onclick="saveProxyOverrides()"]').click();
    await card.locator('.wg-status').filter({ hasText: 'enregistré' }).waitFor();
    assert.ok((await api('settings/proxy-overrides')).overrides[0].hasWireguard);
    assert.ok(await card.evaluate(el => {
      const input = el.querySelector('.wg-editor input[type=password]');
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'x'.repeat(16385));
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }));
      addProxyOverride();
      try { collectOverridesFromDom(true); }
      catch (error) { return error.message.includes('16 Kio'); }
      return false;
    }));
    await page.evaluate(() => loadProxyOverrides());
    await page.setViewportSize({ width: 390, height: 840 });
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    db.saveTrackerConfig(duplicate);
    assert.ok((await overrides([bypass])).ok);
    const beforeWizard = [direct, forwarded];
    await page.evaluate(() => openGuidedTrackerForm());
    await page.locator('#gd-baseurl').fill(baseUrl);
    await page.locator('[onclick="gdDetect(this)"]').click();
    await page.locator('#gd-engine-intro').filter({ hasText: 'manuellement' }).waitFor();
    await page.locator('#gd-engine-list [data-engine=unit3d]').click();
    await page.locator('[onclick="gdPickEngineContinue()"]').click();
    await page.locator('#gd-name').waitFor();
    assert.deepEqual([direct, forwarded], beforeWizard);
    await browser.close();
    browser = undefined;
  }
  assert.equal(fs.readdirSync(dir).filter(name => name.startsWith('td-wireproxy-')).length, 0);
  console.log('WireGuard · import, settings, tunnel lifecycle and fail-closed routing OK');
} finally {
  express.application.listen = previousListen;
  closeWireproxies();
  runtime?.kill();
  await browser?.close();
  for (const server of servers) { server.close(); server.closeAllConnections?.(); }
  db?.getDb().close();
  process.chdir(cwd);
  fs.rmSync(dir, { recursive: true, force: true });
}
