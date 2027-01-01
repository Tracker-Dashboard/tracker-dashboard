import vm from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { once } from 'node:events';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-observe-'));
const cwd = process.cwd();
process.chdir(tmp);
const { install } = await import('../dist/observe/api.js');
const { history, torrentSample, collect, day, hour } = await import('../dist/observe/sources.js');
const { group, match, parseFeed } = await import('../dist/observe/compare.js');
const { collectorError, endpoint, seal, connect } = await import('../dist/observe/transport.js');
const { migrate, sql, save, purge, report, alerts } = await import('../dist/observe/store.js');
const { getDb, setJsonSetting } = await import('../dist/db.js');
const { announceAccountKey } = await import('../dist/observe/announce.js');
const now = Date.now(),
  cut = now - day * 365;
const pack = (events, catalog = []) => ({ events, catalog, state: {} });
// Render the real applications panel without a browser or a live collector.
{
  const ui = fs.readFileSync(path.join(cwd, 'public/observe.js'), 'utf8');
  // The account panel can open before the first visit to Observability.
  const accountBox = { querySelector: () => null };
  const window = {};
  vm.runInNewContext(ui, {
    window, localStorage: { getItem: () => null }, tdLocale: () => 'fr',
    document: { querySelector: (id) => id === '#obs-account' ? accountBox : { addEventListener() {} } },
    fetch: async () => ({ ok: true, json: async () => ({
      from: 0, rows: [{ at: 1, link: 'tracker', calls: 2 }], clients: [],
    }) }),
  });
  await window.tdObserve.account('tracker');
  assert.match(accountBox.innerHTML, /id="obs-account-link">Indexeurs/);
  const fixture = {
    from: 0,
    to: hour,
    accounts: [],
    catalog: [],
    clients: [],
    rows: [
      { at: 0, app: 'Other', calls: 9, searches: 3, rss: 2, grabs: 4, errors: 0 },
      { at: 0, app: '', calls: 1 },
      { at: 0, app: 'Sonarr', calls: 2 },
      { at: 0, app: 'Ignored', calls: 0 },
    ],
  };
  for (const [locale, other, missing] of [
    ['fr', 'Application non identifiée', 'Source absente'],
    ['en', 'Unidentified application', 'Missing source'],
  ]) {
    const html = vm.runInNewContext(
      ui.slice(0, ui.indexOf('  root.addEventListener(')) + 'data = fixture; return applications(); })()',
      {
        document: { querySelector: () => null },
        localStorage: { getItem: () => null },
        tdLocale: () => locale,
        fixture,
      },
    );
    assert.ok(html.includes('>' + other + '</button>'));
    assert.ok(html.includes('>' + missing + '</button>'));
    assert.match(html, />Sonarr<\/button>/);
    assert.doesNotMatch(html, />Other<|Ignored/);
    assert.ok(html.includes('<td>9</td><td>3</td><td>2</td><td>4</td><td>0</td>'));
  }
}
const q = { type: 'qbit', id: 'q', minutes: 10, name: 'Queue' },
  p = { type: 'prowlarr', id: 'p', minutes: 5, name: 'Search' };
const hash = 'a'.repeat(40),
  secret = 'synthetic-key-12345';
const feed =
  '<rss xmlns:torznab="urn:test"><channel><item><title>Open Film 1080p</title><guid>https://example.invalid/abc</guid><torznab:attr name="infohash" value="' +
  hash +
  '"/><size>4000000</size></item></channel></rss>';
let server;
try {
  migrate();
  migrate();
  for (const url of [
    'http://192.168.1.25:9696', 'http://10.0.0.15:9696', 'http://prowlarr:9696',
    'http://localhost:9696', 'http://127.0.0.1:9696', 'https://prowlarr.example.org/prefix',
    'http://203.0.113.5:2375', 'http://[::1]:7474', 'https://[2001:db8::1]:6443',
  ]) assert.equal(endpoint(url + '/'), url);
  for (const u of [
    'file:///tmp',
    'http://name:password@local',
    'http://example.org?token=1',
    'https://host/path#fragment',
    'invalid',
  ])
    assert.throws(() => endpoint(u));
  for (const [code, expected] of [
    ['ENOTFOUND', 'dns'], ['ECONNREFUSED', 'refused'], ['ETIMEDOUT', 'timeout'],
    ['ENETUNREACH', 'unreachable'], ['CERT_HAS_EXPIRED', 'tls'], ['ECONNRESET', 'disconnected'],
    ['UNEXPECTED', 'collect_failed'],
  ]) {
    const err = Object.assign(new Error(secret), { code });
    assert.equal(collectorError(err), expected);
    assert.equal(collectorError(new AggregateError([err], secret)), expected);
  }
  assert.equal(collectorError(new SyntaxError(secret)), 'bad_response');
  const a = parseFeed(feed, 'a')[0],
    b = parseFeed(feed, 'b')[0];
  assert.equal(match(a, b, 0.8, 0.01), 1);
  assert.equal(match(a, { ...b, hash: 'different' }, 0.8, 0.01), 0);
  assert.throws(() => parseFeed('<error code="100"/>', 'a'));
  const film = (title) => ({ title: 'Nature and landscapes of our world S01E01 2026 ' + title, size: 10000 });
  for (const [x, y] of [
    ['1080p', '720p'],
    ['FR', 'ENG'],
    ['Extended', 'Theatrical'],
    ['WEB', 'BluRay'],
    ['VFF', 'VFQ'],
    ['DVD 1', 'DVD 2'],
  ])
    assert.equal(match(film(x), film(y), 0.6, 0.02), 0);
  assert.equal(match(film('FR'), { ...film('FR'), size: 15000 }, 0.7, 0.02), 0);
  assert.ok(match(film('FR'), film('FR'), 0.85, 0.01) < 1);
  assert.equal(group([a, b, { ...b, source: 'c' }]).length, 1);
  assert.equal(group([a, b, b]).length, 2);
  for (const token of ['abcd1234', 'abcd12345', 'abcd12345678901']) {
    const { key, label } = announceAccountKey('https://tracker.example.org/announce?passkey=' + token);
    assert.equal(label, 'tracker.example.org · #' + key.slice(0, 6));
  }
  const ann = 'https://tracker.example.org/announce?passkey=' + secret;
  const sample = (n, trackers, old = {}, time = now) =>
    torrentSample(
      {
        full_update: true,
        torrents: {
          [hash]: {
            added_on: Math.floor((now - day) / 1000),
            name: 'Example',
            state: 'uploading',
            progress: 1,
            completion_on: Math.floor((now - 10000) / 1000),
            downloaded: n,
            uploaded: n * 2,
          },
        },
        trackers,
      },
      old,
      cut,
      time,
    );
  const trackers = { [ann]: [hash], 'https://alt.example.org/announce': [hash] };
  const first = sample(100, trackers);
  assert.ok(!JSON.stringify(first).includes(secret));
  assert.equal(first.events.filter((e) => e.kind === 'transfer').length, 0);
  const second = sample(115, trackers, first.state, now + 1);
  assert.equal(second.events.find((e) => e.kind === 'transfer').down, 15);
  assert.equal(sample(2, trackers, second.state).events.filter((e) => e.kind === 'transfer').length, 0);
  assert.equal(
    Object.keys(torrentSample({ full_update: true, torrents: {} }, second.state, cut).state.meters).length,
    0,
  );
  setJsonSetting('beta_settings', {
    accountAnnounceMappings: [{ key: announceAccountKey(ann).key, trackerId: 'demo' }],
  });
  assert.equal(sample(3, { [ann]: [hash] }).live[0].idx, 'account:demo');
  setJsonSetting('observe.sources', [p, q]);
  save(q, first);
  save(q, second);
  save(q, second);
  assert.equal(sql('SELECT sum(down) n FROM obs_hours').get().n, 15);
  const record = {
    id: 1,
    date: new Date(now - 30000).toISOString(),
    eventType: 'releaseGrabbed',
    successful: true,
    indexerId: 3,
    downloadId: hash,
    data: { grabTitle: 'Example', url: ann, source: 'Radarr' },
  };
  assert.equal(history({ ...record, data: { source: 'CustomApp', userAgent: 'Other/1' } }).app, 'CustomApp');
  assert.equal(history({ ...record, data: { userAgent: 'Example/3.2' } }).app, 'Example');
  assert.equal(history({ ...record, data: {} }).app, '');
  const grab = history(record);
  assert.ok(!JSON.stringify(grab).includes(secret));
  save(p, pack([grab, history({ ...record, id: 2, data: { source: 'TDCompare' } })]));
  migrate();
  save(p, pack([grab]));
  const result = () => report(now - 2 * day, now + hour, 0, '');
  assert.equal(result().events.find((e) => e.kind === 'done').exact, 'p:3');
  assert.equal(result().origins[0].confidence, 'id');
  assert.equal(result().clients.find((c) => c.id === 'q').live[0].link, '?');
  assert.equal(sql('SELECT sum(grabs) n FROM obs_hours').get().n, 1);
  save({ id: 's', type: 'sab', minutes: 5 }, pack([{ kind: 'start', at: now, key: 'x', title: 'Example' }]));
  assert.equal(
    result().events.find((e) => e.key === 'x' || (e.title === 'Example' && e.source === 's')).probable,
    'p:3',
  );
  const missing = history({
    ...record,
    eventType: 'indexerQuery',
    data: { elapsedTime: '', queryResults: '' },
  });
  assert.equal(missing.results, undefined);
  assert.equal(missing.ms, undefined);
  assert.equal(history({ ...record, eventType: 'futureEvent' }), null);
  const sab = await collect(
    { type: 'sab' },
    {
      sab: async (mode) =>
        ({
          version: { version: '5.2' },
          queue: { queue: { kbpersec: 2, slots: [{ nzo_id: 'SABnzbd_1' }] } },
          history: {
            history: {
              noofslots: 2,
              slots: ['Completed', 'Failed'].map((status, i) => ({
                nzo_id: 'SABnzbd_' + i,
                url: 'https://lab.invalid/download?apikey=dummy',
                completed: now / 1000,
                status,
                downloaded: 100,
              })),
            },
          },
          server_stats: { servers: { provider: { total: 50 } } },
        })[mode],
    },
    {},
    cut,
  );
  assert.deepEqual(
    sab.events.map((e) => e.kind),
    ['start', 'done', 'failed'],
  );
  assert.equal(sab.events[1].host.length, 12);
  assert.doesNotMatch(JSON.stringify(sab), /lab\.invalid|dummy/);
  assert.equal(sab.speed, 2048);
  assert.equal(sab.providers[0].total, 50);
  await assert.rejects(collect(q, { read: async () => '<html>login</html>' }, {}, cut));
  await assert.rejects(
    collect(
      p,
      {
        read: async () => {
          throw Error('offline');
        },
      },
      {},
      cut,
    ),
  );
  const requests = [];
  const c = {
    read: async (route) => {
      requests.push(route);
      return route.endsWith('status')
        ? route.includes('system')
          ? { version: '3' }
          : []
        : route.endsWith('indexer')
          ? [{ id: 3, name: 'Test', enable: true }]
          : route.endsWith('history')
            ? { records: [record], totalRecords: 1 }
            : { indexers: [], userAgents: [], hosts: [] };
    },
  };
  await collect(p, c, {}, cut);
  assert.ok(!requests.some((r) => r.includes('search')));
  const bulk = Array.from({ length: 25000 }, (_, i) => ({
    ...missing,
    key: 'row' + i,
    at: now - day * 3 + i,
  }));
  save(p, pack(bulk));
  save(p, pack(bulk));
  assert.equal(sql('SELECT sum(calls) n FROM obs_hours').get().n, 25001);
  setJsonSetting('observe.options', { raw: 2, summary: 8, alerts: true });
  purge(now);
  save(p, pack(bulk));
  assert.equal(sql('SELECT sum(calls) n FROM obs_hours').get().n, 25001);
  assert.equal(sql('SELECT count(*) n FROM obs_events WHERE details IS NULL').get().n, 25000);
  assert.ok(Array.isArray(alerts()));
  purge(now + 10 * day);
  assert.equal(sql('SELECT count(*) n FROM obs_hours').get().n, 0);
  // Run every collector through the real HTTP transport on loopback.
  const app = express();
  app.use(express.json());
  const { receiveResults } = await import('../dist/observe/hook.js');
  app.post('/api/observe/cross-seed/:id', receiveResults);
  install(app, async () => {});
  const apiKey = 'synthetic-key_53';
  let bearerReads = 0, unexpected = 0;
  app.post('/rpc', express.text({ type: 'text/xml' }), (req, res) => {
    const reply = (values) => res.type('xml').send('<array><data>' +
      values.map(v => '<value><string>' + v + '</string></value>').join('') + '</data></array>');
    if (req.body.includes('<methodName>t.multicall</methodName>')) return reply([ann]);
    if (!req.body.includes('<methodName>d.multicall2</methodName>')) return reply([]);
    if (!req.body.includes('d.custom=addtime') || req.body.includes('d.creation_date')) return res.sendStatus(400);
    return reply(['1700000000', '', '1600000000', '1800000000'].flatMap((added, i) =>
      ['hash' + i, 'Mock', 1, 100, 100, 100, 1000, 1, ['cross-seed', '', '', 'cross-seed-link'][i], added, 1710000000]));
  });
  app.use('/key/api/v2', (req, res) => {
    if (req.method !== 'GET' || req.headers.cookie || req.originalUrl.includes(apiKey) || req.path.startsWith('/auth/')) {
      unexpected++;
      return res.sendStatus(400);
    }
    if (req.headers.authorization !== 'Bearer ' + apiKey) return res.status(403).send(apiKey);
    bearerReads++;
    const torrent = { tracker: ann, name: 'Mock', hash, state: 'stalledUP' };
    if (req.path === '/app/version') return res.send('v5.3.1');
    if (req.path === '/torrents/info') return res.json([torrent]);
    if (req.path === '/sync/maindata') return res.json({ full_update: true, torrents: { [hash]: torrent } });
    return res.sendStatus(404);
  });
  let logins = 0, rejectedCookies = 0, valid = '', refuse = false, blocked = 0;
  app.post('/blocked/api/v2/auth/login', (_req, res) => {
    blocked++;
    res.status(403).send(secret);
  });
  app.post('/shared/api/v2/auth/login', express.urlencoded({ extended: false }), (req, res) => {
    logins++;
    if (req.body.password !== secret) return res.send('Fails.');
    valid = 'QBT_SID_8081=synthetic' + logins;
    res.set('Set-Cookie', valid + '; HttpOnly; Path=/').status(204).end();
  });
  app.use('/shared/api/v2', (req, res) => {
    if (refuse || !valid || req.headers.cookie !== valid) {
      rejectedCookies++;
      return res.status(403).send(secret);
    }
    const torrent = { tracker: ann, name: 'Mock', state: 'stalledUP', hash };
    if (req.path === '/app/version') return res.send('v5.3.1');
    if (req.path === '/torrents/info') return res.json([torrent]);
    if (req.path === '/sync/maindata') return res.json({ full_update: true, torrents: { [hash]: torrent } });
    return res.sendStatus(404);
  });
  // autobrr v1.94.0. Exercise the same private HTTP transport as the other collectors.
  const irc = {
    id: 2, name: 'Lab <IRC>', enabled: true, connected: true, healthy: true,
    nick: secret, invite_command: secret, server: secret, auth: { password: secret },
    connected_since: new Date(now - hour).toISOString(),
    channels: [
      { name: '#news', enabled: true, monitoring: true, password: secret,
        monitoring_since: new Date(now - hour).toISOString(), last_announce: '0001-01-01T00:00:00Z' },
      { name: '#paused', enabled: false, monitoring: false, connection_errors: [secret] },
    ],
  };
  const totals = { total_count: 21, filtered_count: 19, filter_rejected_count: 2,
    push_approved_count: 7, push_rejected_count: 4, push_error_count: 1 };
  let restricted = false, authError = false;
  const reads = [];
  app.use('/announces/api', (req, res) => {
    reads.push(req.path);
    if (req.method !== 'GET' || req.headers['x-api-token'] !== secret || req.headers['x-api-key'] ||
        req.headers.cookie || req.originalUrl.includes('?') || authError) return res.status(401).send(secret);
    if (req.path === '/irc') return res.json([irc]);
    if (restricted) return res.status(403).send(secret);
    if (req.path === '/release/stats') return res.json(totals);
    if (req.path === '/feeds') return res.json([{
      name: 'Lab RSS', enabled: true, type: 'RSS', api_key: secret, cookie: secret, url: ann,
      last_run: new Date(now).toISOString(), next_run: new Date(now + hour).toISOString(),
    }]);
    return res.sendStatus(404);
  });
  let searches = 0;
  app.use((req, res) => {
    if (req.method === 'GET') {
      if (req.path === '/api/dedup/stats')
        return res.json({
          groups: 7,
          groups_shared_files: 5,
          groups_distinct_files: 1,
          groups_unmeasured: 1,
          method: 'hardlink',
          private: secret,
        });
      if (req.path === '/api/queue') return res.json({ pending: 4, paused: false, items: [secret] });
      if (req.path === '/api/scan') return res.json({ xs_version: '7' });
      if (req.path === '/api/indexers') return res.json({ items: [{ name: 'A', url: secret }] });
      if (req.path === '/api/ping' && !req.headers.cookie) return res.send('OK');
      if (req.headers.cookie === 'cross-seed-session=' + secret) {
        if (req.path === '/api/trpc/stats.getOverview')
          return res.json({ result: { data: { totalMatches: 16, queryCount: 120, private: secret } } });
        if (req.path === '/api/trpc/jobs.getJobStatuses')
          return res.json({ result: { data: [{ name: 'search', isActive: true }] } });
        if (req.path === '/api/trpc/stats.getIndexerStats')
          return res.json({ result: { data: [{ name: 'Test', enabled: true, status: 'OK' }] } });
      }
      if (
        req.path === '/sub/api/cross-seed/search/runs/12/results' &&
        req.headers['x-api-key'] === secret &&
        req.query.limit === '200'
      )
        return res.json({
          results: [
            { indexerName: 'Test', class: 'added', recheck: 'seeding', title: secret, torrentHash: hash },
          ],
          total: 3,
        });
    }
    if (req.path.startsWith('/sub/api/cross-seed/')) {
      if (req.method !== 'GET' || req.headers['x-api-key'] !== secret || req.query.limit !== '100')
        return res.sendStatus(403);
      const common = {
        id: 12,
        startedAt: new Date(now).toISOString(),
        status: 'success',
        crossSeedsAdded: 3,
        message: secret,
      };
      if (req.path === '/sub/api/cross-seed/runs')
        return res.json({
          runs: [
            {
              ...common,
              dryRun: true,
              totalFeedItems: 20,
              candidatesFound: 8,
              candidatesFailed: 0,
              candidatesSkipped: 5,
            },
          ],
          hasOlder: true,
        });
      if (req.path === '/sub/api/cross-seed/search/runs' && req.query.instanceId === '2')
        return res.json({
          runs: [
            {
              ...common,
              instanceId: 2,
              processed: 10,
              torrentsWithCrossSeeds: 4,
              torrentsFailed: 1,
              torrentsSkipped: 5,
            },
          ],
        });
      return res.sendStatus(404);
    }
    if (req.path === '/modern/api/v2/auth/login')
      return res.cookie('QBT_SID_8081', 'synthetic').status(204).end();
    if (req.path === '/modern/api/v2/app/version')
      return req.headers.cookie === 'QBT_SID_8081=synthetic' ? res.send('v5.3.1') : res.sendStatus(401);
    if (req.path === '/modern/api/v2/sync/maindata') return res.status(204).end();
    if (req.path === '/unrelated/api/v2/auth/login') return res.cookie('other', 'value').status(204).end();
    if (req.path === '/missing/api/v2/auth/login') return res.status(204).end();
    if (req.path === '/api/v2/auth/login') return res.cookie('SID', 'synthetic').send('Ok.');
    if (req.path === '/api/v2/app/version')
      return req.headers.cookie === 'SID=synthetic' ? res.send('v5.3') : res.sendStatus(401);
    if (req.path === '/api/v2/sync/maindata')
      return res.json({
        full_update: true,
        torrents: {
          [hash]: { name: 'Direct', tracker: ann, category: 'Films.cross-seed', state: 'stalledUP' },
          ['b'.repeat(40)]: { name: 'Other', tracker: ann },
        },
      });
    if (req.path === '/api/engines/direct/torrents') return res.json([{ info_hash: hash }]);
    if (req.path === '/api/engines/empty/torrents') return res.json([]);
    if (req.path === '/api/engines/stale/torrents') return res.json([{ info_hash: 'c'.repeat(40) }]);
    if (req.path === '/redirect') return res.redirect('/forbidden');
    if (req.path.endsWith('/api') && req.headers['x-api-key'] === secret) {
      searches++;
      return res.type('xml').send(feed);
    }
    return res.sendStatus(403);
  });
  server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const local = await connect({ ...p, url: base.replace('127.0.0.1', 'localhost') });
  assert.equal((await local.read('/api/queue')).pending, 4);
  await assert.rejects(local.read('/redirect'), /HTTP 302/);
  const ipv6 = app.listen(0, '::1');
  try {
    await once(ipv6, 'listening');
    const client = await connect({ ...p, url: 'http://[::1]:' + ipv6.address().port });
    assert.equal((await client.read('/api/queue')).pending, 4);
  } catch (error) {
    if (!['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code)) throw error;
  } finally {
    ipv6.close();
  }
  const api = async (action, b = {}) =>
    (
      await fetch(base + '/api/observe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-TD-Observe': '1' },
        body: JSON.stringify({ action, ...b }),
      })
    ).json();
  setJsonSetting('presentationMode', { enabled: true });
  assert.deepEqual(await api('usenet', { days: 7 }), { presentation: true });
  assert.deepEqual(await api('usenetSettings'), { presentation: true });
  assert.deepEqual(await api('usenetIcons'), { ok: false });
  assert.deepEqual(await api('usenetTest'), { ok: false });
  assert.deepEqual(await api('usenetSave'), { ok: false });
  const profile = { version: 1, name: 'Sample', host: 'sample.invalid', monogram: 'SA' };
  const upload = (p) => api('usenetImport', { profile: JSON.stringify(p), filename: '../ignored.json' });
  assert.deepEqual(await upload(profile), { ok: false });
  const personal = { profile: { name: 'Custom', host: 'newznab.invalid', apiOnly: true, api: '/api' } };
  assert.deepEqual(await api('usenetCreate', personal), { ok: false });
  setJsonSetting('presentationMode', { enabled: false });
  const { key: indexerKey } = await api('usenetCreate', personal);
  assert.match(indexerKey, /^web:custom-/);
  const indexer = (await api('usenet', { days: 7 })).rows.find((row) => row.key === indexerKey);
  assert.equal(indexer.sync.apiOnly, true);
  assert.equal(indexer.sync.apiSupported, true);
  assert.deepEqual(await upload({ ...profile, host: personal.profile.host }), { error: 'duplicate' });
  assert.deepEqual(await api('usenetToggle', { id: indexerKey.slice(4), enabled: false }), { ok: true });
  assert.ok(Array.isArray((await api('usenet', { days: 7 })).rows));
  for (const extra of [
    { host: 'https://example.invalid' }, { host: '127.0.0.1' }, { host: 'host.local' }, { login: '/../file' },
    { password: 'forbidden' }, { defaults: { cookie: 'forbidden' } },
    { layout: { route: '/me', cookie: 'session', ready: 'p', fields: [{ label: 'Count', selector: 'p', value: 'forbidden' }] } },
  ]) assert.deepEqual(await upload({ ...profile, ...extra }), { error: 'invalid' });
  assert.deepEqual(await api('usenetImport', { profile: '{' }), { error: 'invalid' });
  assert.deepEqual(await api('usenetImport', { profile: JSON.stringify(profile) + ' '.repeat(32768) }), { error: 'invalid' });
  const snapshot = { at: '2026-01-01T12:00:00Z', fields: [{ label: 'Private', value: '42' }] };
  assert.deepEqual(await upload({ ...profile, snapshot }), { error: 'snapshot' });
  assert.deepEqual(await upload({ ...profile, host: 'nzbfinder.ws' }), { error: 'duplicate' });
  const dir = 'config/usenet';
  assert.deepEqual(fs.readdirSync(dir), []);
  // A failed write must never expose an empty or partially written profile.
  const syncFile = fs.fsyncSync;
  try {
    fs.fsyncSync = () => { throw Error('simulated disk failure'); };
    assert.deepEqual(await upload(profile), { error: 'storage' });
  } finally {
    fs.fsyncSync = syncFile;
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  const link = fs.linkSync;
  let collision;
  try {
    fs.linkSync = (tmp, target) => {
      collision = target;
      fs.writeFileSync(target, '{', { flag: 'wx' });
      link(tmp, target);
    };
    assert.deepEqual(await upload(profile), { error: 'duplicate' });
  } finally {
    fs.linkSync = link;
  }
  assert.deepEqual(await upload(profile), { error: 'duplicate' });
  assert.equal(fs.readFileSync(collision, 'utf8'), '{');
  fs.unlinkSync(collision);
  assert.deepEqual(fs.readdirSync(dir), []);
  const boundary = { ...profile, host: 'limit.invalid', logo: 'iVBORw0KGgo' };
  boundary.logo += 'A'.repeat(32768 - Buffer.byteLength(JSON.stringify(boundary)));
  const max = await upload(boundary);
  assert.equal(max.ok, true);
  assert.ok((await api('usenetSettings')).options.some((p) => p.id === max.id));
  fs.unlinkSync(dir + '/' + max.id + '.json');
  const imported = await upload(profile);
  assert.match(imported.id, /^local-[a-f0-9]{24}$/);
  assert.equal(imported.ok, true);
  assert.deepEqual(await upload({ ...profile, host: 'SAMPLE.invalid', name: 'Replacement' }), { error: 'duplicate' });
  const file = dir + '/' + imported.id + '.json';
  const { installationId, ...stored } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(installationId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(stored, profile);
  assert.equal(fs.existsSync('config/ignored.json'), false);
  assert.ok((await api('usenetSettings')).options.some((p) => p.id === imported.id && !p.added));
  assert.deepEqual(await api('usenetToggle', { id: imported.id, enabled: true }), { ok: true });
  assert.ok((await api('usenetSettings')).active.some((p) => p.name === profile.name));
  await api('usenetToggle', { id: imported.id, enabled: false });
  for (let i = 1; i < 100; i++) fs.writeFileSync(dir + '/' + i + '.json', '{}');
  assert.deepEqual(await upload({ ...profile, host: 'extra.invalid' }), { error: 'limit' });
  for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
  const url = base;
  {
    const source = { name: 'Lab autobrr', url: url + '/announces/api/', type: 'autobrr', minutes: 5 };
    assert.equal((await api('source', source)).ok, false);
    assert.equal((await api('source', { ...source, secret: ' ' })).ok, false);
    const { id } = await api('source', { ...source, secret });
    assert.ok(id);
    const snap = () => result().clients.find((c) => c.id === id);
    const poll = () => api('poll', { id });
    assert.equal(snap().url, url + '/announces');
    assert.equal((await api('test', { id })).count, 1);
    assert.deepEqual(reads, ['/irc', '/release/stats', '/feeds']);
    assert.equal(snap().autobrr, undefined);
    assert.equal((await poll()).ok, false);
    await api('source', { ...source, id, enabled: true });
    assert.equal((await poll()).partial, false);
    const snapshot = snap().autobrr;
    assert.equal(snapshot.stats.approved, 7);
    assert.equal(snapshot.feeds[0].next, now + hour);
    assert.equal(snapshot.networks[0].channels[0].last, undefined);
    assert.equal(snapshot.networks[0].channels[0].since, now - hour);
    assert.ok(!JSON.stringify(snap()).includes(secret));
    assert.ok(!sql('SELECT value FROM settings WHERE key=?').get('observe.sources').value.includes(secret));
    assert.equal(alerts().some((x) => x.endsWith(' · irc')), false);
    assert.equal(result().irc.length, 0);
    irc.channels[0].monitoring = false;
    irc.channels[0].connection_errors = [secret];
    for (let i = 0; i < 2; i++) assert.ok((await poll()).ok);
    assert.equal(result().irc.length, 1);
    assert.equal(result().irc[0].channel, '#news');
    assert.equal(result().irc[0].state, 'error');
    assert.ok(!JSON.stringify(snap()).includes(secret));
    assert.ok(alerts().includes('Lab autobrr · irc'));
    authError = true;
    assert.deepEqual(await poll(), { ok: false, error: 'HTTP 401' });
    authError = false;
    totals.total_count = -1;
    assert.deepEqual(await poll(), { ok: false, error: 'bad_response' });
    assert.equal(snap().error, 'bad_response');
    assert.equal(snap().autobrr.stats.total, 21);
    totals.total_count = 21;
    irc.connected = false;
    irc.channels[0].connection_errors = [];
    assert.ok((await poll()).ok);
    assert.equal(result().irc.length, 2);
    assert.equal(result().irc[0].channel, '');
    assert.equal(result().irc[0].state, 'offline');
    restricted = true;
    irc.connected = true;
    irc.channels[0].monitoring = true;
    assert.equal((await poll()).partial, true);
    assert.equal(snap().autobrr.stats, undefined);
    assert.equal(snap().autobrr.feeds, undefined);
    assert.equal(result().irc.length, 3);
    assert.equal(alerts().includes('Lab autobrr · irc'), false);
    irc.enabled = false;
    irc.connected = false;
    irc.channels[0].monitoring = false;
    assert.ok((await poll()).ok);
    assert.equal(result().irc.length, 3);
    assert.equal(alerts().includes('Lab autobrr · irc'), false);
    irc.enabled = irc.connected = irc.channels[0].monitoring = true;
    assert.ok((await poll()).ok);
    assert.equal(result().irc.length, 3);
    assert.equal(sql('SELECT count(*) n FROM obs_hours WHERE source=?').get(id).n, 0);
    const ui = fs.readFileSync(path.join(cwd, 'public/observe.js'), 'utf8');
    const app = history({ ...record, data: { userAgent: 'autobrr/v1.94.0 (linux/amd64)' } }).app;
    // Both directions of aliasing must leave request attribution intact.
    for (const [name, alias] of [['autobrr', 'Private Indexer'], ['Other', 'autobrr']])
      fs.writeFileSync(dir + '/' + name + '.json', JSON.stringify({
        ...profile, host: name.toLowerCase() + '.invalid', name, alias,
      }));
    const bucket = Math.floor(now / hour) * hour;
    const addCalls = sql("INSERT INTO obs_hours(bucket,source,idx,app,calls,searches,rss,grabs,errors) VALUES(?,'p','3',?,?,3,4,1,0)");
    addCalls.run(bucket, app, 8);
    addCalls.run(bucket, 'Other', 999);
    addCalls.run(bucket - day, app, 998);
    const fixture = await api('report', { from: bucket - 23 * hour, to: bucket + hour });
    assert.equal(fixture.rows.find((r) => r.calls === 8).app, 'Private Indexer');
    assert.equal(fixture.rows.find((r) => r.calls === 999).app, 'autobrr');
    for (const name of ['autobrr', 'Other']) fs.unlinkSync(dir + '/' + name + '.json');
    sql("DELETE FROM obs_hours WHERE source='p' AND idx='3'").run();
    for (const locale of ['en', 'fr']) {
      const describe = vm.runInNewContext(
        ui.slice(0, ui.indexOf('  root.addEventListener(')) + 'return collectorError; })()',
        { document: { querySelector: () => null }, localStorage: { getItem: () => null }, tdLocale: () => locale },
      );
      assert.match(describe('refused'), locale === 'fr' ? /Connexion refusée/ : /Connection refused/);
      assert.match(describe('HTTP 302'), locale === 'fr' ? /URL finale/ : /final service URL/);
      assert.match(describe('API'), locale === 'fr' ? /Collecter/ : /Collect/);
      const html = vm.runInNewContext(
        ui.slice(0, ui.indexOf('  root.addEventListener(')) + 'data = fixture; return autobrrPanel(); })()',
        { document: { querySelector: () => null }, localStorage: { getItem: () => null }, tdLocale: () => locale, fixture },
      );
      assert.ok(html.includes('Lab &lt;IRC&gt;'));
      assert.ok(html.includes(locale === 'fr' ? 'Surveillé' : 'Monitored'));
      assert.ok(html.includes('<td>8</td><td>3</td><td>4</td><td>1</td><td>0</td>'));
      assert.doesNotMatch(html, /<td>99[89]<|<IRC>/);
    }
    // Names may look identical after redaction, even with opposite monitoring states.
    irc.channels.push({ name: '#' + 'x'.repeat(35), enabled: true, monitoring: true },
      { name: '#' + 'y'.repeat(35), enabled: true, monitoring: false });
    assert.ok((await poll()).ok);
    const redacted = snap().autobrr.networks[0].channels.slice(-2);
    assert.equal(redacted[0].name, redacted[1].name);
    assert.ok(redacted.every((ch) => !('key' in ch)));
    irc.channels.reverse();
    assert.ok((await poll()).ok);
    assert.equal(result().irc.length, 3);
    irc.channels[0].monitoring = true;
    assert.ok((await poll()).ok);
    assert.equal(result().irc.length, 4);
    assert.equal(result().irc[0].previous, 'idle');
    assert.equal(result().irc[0].state, 'monitoring');
    irc.channels.reverse();
    irc.channels.length = 2;
    assert.ok((await api('remove', { id, confirm: true, erase: true })).ok);
    assert.equal(result().irc.length, 0);
    const archived = await api('source', { ...source, enabled: true, secret });
    assert.ok((await api('poll', { id: archived.id })).ok);
    irc.channels[0].monitoring = false;
    assert.ok((await api('poll', { id: archived.id })).ok);
    assert.ok((await api('remove', { id: archived.id, confirm: true, erase: false })).ok);
    assert.equal(result().irc[0].source, archived.id);
    assert.ok(!JSON.stringify(result().irc).includes(secret));
    sql('UPDATE obs_irc SET at=? WHERE source=?').run(now - 3 * day, archived.id);
    purge(now);
    assert.equal(sql('SELECT count(*) n FROM obs_irc').get().n, 0);
  }
  const service = {
    type: 'qui',
    name: 'Lab',
    url: url + '/sub/cross-seed',
    secret,
    minutes: 15,
    enabled: true,
    instanceIds: '2, 2',
  };
  assert.equal((await api('source', { ...service, instanceIds: '1, -3' })).ok, false);
  const addedQui = await api('source', service);
  assert.ok(addedQui.id);
  for (const action of ['test', 'poll', 'poll']) {
    const result = await api(action, { id: addedQui.id });
    assert.equal(result.count, 2);
  }
  const snap = report(now - day, now + hour, 0, '').clients.find((c) => c.id === addedQui.id);
  assert.deepEqual(snap.instanceIds, [2]);
  assert.equal(snap.qui.runs.length, 2);
  assert.equal(snap.qui.runs.find((r) => r.instance === 2).added, 3);
  assert.equal(snap.qui.runs.find((r) => !r.instance).added, 0);
  assert.ok(snap.qui.truncated);
  const detail = snap.qui.runs.find((r) => r.instance === 2).details;
  assert.ok(detail.partial);
  assert.equal(detail.items[0].check, 'seeding');
  assert.equal(snap.qui.runs.find((r) => !r.instance).details, undefined);
  const xs = await api('source', {
    type: 'cross-seed',
    name: 'Lab XS',
    url,
    secret,
    minutes: 15,
    enabled: true,
  });
  const enhanced = await api('source', {
    type: 'enhanced',
    name: 'Lab Enhanced',
    url,
    minutes: 15,
    enabled: true,
  });
  for (const id of [xs.id, enhanced.id]) assert.ok((await api('poll', { id })).ok);
  const token = (await api('hook', { id: xs.id })).token;
  assert.equal(token.length, 64);
  const extra = {
    event: 'RESULTS',
    result: 'INJECTED',
    infoHashes: [hash, 'b'.repeat(40)],
    trackers: ['A', 'B'],
    decisions: ['MATCH', 'MATCH_PARTIAL'],
    name: secret,
  };
  const send = async (t, e = extra) =>
    (
      await fetch(base + '/api/observe/cross-seed/' + xs.id, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
        body: JSON.stringify({ extra: e }),
      })
    ).status;
  assert.equal(await send('0'.repeat(64)), 401);
  assert.equal(await send(token, { ...extra, infoHashes: [hash] }), 400);
  assert.equal(await send(token), 204);
  assert.equal(await send(token), 204);
  assert.equal(await send(token, { ...extra, result: 'SAVED' }), 204);
  assert.equal(await send(token, { ...extra, result: 'FAILURE' }), 204);
  const summary = await api('report', { from: now - day, to: now + hour });
  assert.equal(summary.cross.length, 6);
  assert.equal(summary.clients.find((x) => x.id === xs.id).xs.matches, 16);
  assert.equal(summary.clients.find((x) => x.id === xs.id).xs.jobs[0].running, true);
  assert.equal(summary.clients.find((x) => x.id === xs.id).xs.indexers[0].enabled, true);
  assert.equal(summary.clients.find((x) => x.id === xs.id).xs.partial, false);
  assert.equal(summary.clients.find((x) => x.id === enhanced.id).enhanced.pending, 4);
  for (const sensitive of [hash, secret, token]) assert.ok(!JSON.stringify(summary).includes(sensitive));
  await api('hook', { id: xs.id, revoke: true });
  assert.equal(await send(token), 401);
  const { classifier } = await import('../dist/observe/cross.js');
  const instances = ['qui', 'cross-seed'].map((provider) => ({
    id: provider,
    provider,
    markers: ['shared'],
    enabled: true,
    clientIds: ['client'],
  }));
  setJsonSetting('beta_settings', {
    qbitClients: [{ id: 'client', baseUrl: url }],
    crossSeedInstances: instances,
  });
  assert.equal(classifier({ ...q, url })('shared', ''), 'unknown');
  setJsonSetting('beta_settings', {
    qbitClients: [{ id: 'client', baseUrl: url }],
    crossSeedInstances: instances.slice(0, 1),
  });
  assert.equal(classifier({ ...q, url })('', 'shared'), 'qui');
  const chunk = pack([
    { kind: 'transfer', key: 'cx-test', origin: 'qui', idx: 'test', at: now, up: 10, down: 4 },
  ]);
  save(q, chunk);
  save(q, chunk);
  assert.equal(report(now - day, now + hour, 0, '').traffic[0].up, 10);
  setJsonSetting('beta_settings', {});

  assert.ok(!JSON.stringify(snap).includes(secret));
  await assert.rejects(collect(service, { read: async () => ({ runs: [{}] }) }, {}, cut));
  const qs = { ...q, url, user: 'demo', secret: seal(secret) };
  // Drive both real adapters through one simulated WebUI, including a concurrent expiry.
  const { fetchQbitClient, fetchRutorrentClient, qbitSeedingByTrackerId, sanitizeBetaSettings, saveBetaSettingsPayload } = await import('../dist/server.js');
  setJsonSetting('beta_settings', {
    crossSeedInstances: ['cross-seed', 'qui'].map(provider => ({
      id: provider, provider, clientIds: ['rt'], enabled: true, markers: [],
    })),
  });
  const [rt] = await fetchRutorrentClient({ id: 'rt', type: 'rutorrent', baseUrl: url + '/rpc', label: 'RT' });
  setJsonSetting('beta_settings', {});
  assert.equal(rt.torrents.length, 4);
  assert.equal(rt.torrents[0].isCrossSeed, true);
  assert.deepEqual(rt.torrents[0].crossSeedInstanceIds, []);
  assert.deepEqual(rt.torrents[3].crossSeedInstanceIds, ['cross-seed']);
  assert.equal(rt.torrents[1].addedAt, null);
  const trackerSummary = () => qbitSeedingByTrackerId(
    [{ id: 'demo', baseUrl: 'https://tracker.example.org' }], [rt]).get('demo');
  assert.equal(trackerSummary().lastAddedAt, new Date(1600000000000).toISOString());
  assert.equal(trackerSummary().count, 4);
  rt.torrents[2].addedAt = null;
  assert.equal(trackerSummary().lastAddedAt, null);
  const rawKey = { id: 'keyclient', type: 'qbittorrent', baseUrl: url + '/key/api/v2/', label: 'API',
    authMode: 'apiKey', password: apiKey, enabled: true };
  const saveClient = (client) => saveBetaSettingsPayload({ qbitClients: [client] });
  const saved = saveClient(rawKey);
  assert.ok(!JSON.stringify(saved).includes(apiKey));
  const masked = sanitizeBetaSettings(saved).qbitClients[0];
  assert.equal(masked.password, '••••••••');
  assert.equal(masked.encryptedApiKey, undefined);
  assert.throws(() => saveClient({ ...masked, baseUrl: url }), /secret/);
  assert.throws(() => saveClient({ ...masked, authMode: 'webui' }), /secret/);
  assert.throws(() => saveClient({ ...rawKey, password: 'Bearer ' + apiKey }), /Bearer/);
  await fetchQbitClient(saveClient(masked).qbitClients[0]);
  assert.equal(bearerReads, 2);
  const keyImport = await api('import', { id: rawKey.id });
  assert.ok(keyImport.id, JSON.stringify(keyImport));
  const keySource = report(now - day, now + hour, 0, '').clients.find((c) => c.id === keyImport.id);
  assert.equal(keySource.authMode, 'apiKey');
  assert.equal(keySource.enabled, false);
  assert.ok(!JSON.stringify(keySource).includes(apiKey));
  assert.ok((await api('test', { id: keyImport.id })).ok);
  const edit = { id: keyImport.id, name: 'API', type: 'qbit', url: url + '/key', minutes: 10, enabled: true };
  assert.ok(!(await api('source', { ...edit, authMode: 'webui' })).ok);
  assert.ok((await api('source', { ...edit, authMode: 'apiKey' })).ok);
  assert.ok((await api('poll', { id: keyImport.id })).ok);
  await assert.rejects(fetchQbitClient(saveClient({ ...rawKey, password: 'wrong' }).qbitClients[0]),
    (err) => /403.*clé API/.test(err.message) && !err.message.includes(apiKey));
  assert.equal(unexpected, 0);
  assert.ok((await api('remove', { id: keyImport.id, confirm: true, erase: true })).ok);
  saveClient({ ...rawKey, authMode: 'webui', username: 'demo', password: secret, baseUrl: url });
  const webImport = await api('import', { id: rawKey.id });
  assert.ok(webImport.id);
  const webTest = await api('test', { id: webImport.id });
  assert.ok(webTest.ok, JSON.stringify(webTest));
  assert.ok((await api('remove', { id: webImport.id, confirm: true, erase: true })).ok);
  setJsonSetting('beta_settings', {});
  const sharedUrl = url + '/shared';
  const beta = { baseUrl: sharedUrl + '/', username: 'demo', password: secret, label: 'Mock' };
  const sharedSource = { ...qs, url: sharedUrl };
  const observe = async () => collect(sharedSource, await connect(sharedSource), {}, cut);
  const together = () => Promise.all([fetchQbitClient(beta), observe(), observe()]);
  await together();
  assert.equal(logins, 1);
  await together();
  assert.equal(logins, 1);
  valid = '';
  await together();
  assert.equal(logins, 2);
  assert.equal(rejectedCookies >= 1, true);
  await assert.rejects(connect({ ...sharedSource, secret: seal('wrong') }), /identifiants WebUI/);
  await assert.rejects(fetchQbitClient({ ...beta, password: 'wrong' }), /réessayer dans/);
  assert.equal(logins, 3);
  await together();
  assert.equal(logins, 3);
  refuse = true;
  await assert.rejects(observe(), /app\/version HTTP 403.*renouvellement/);
  assert.equal(logins, 4);
  await assert.rejects(fetchQbitClient(beta), /réessayer dans/);
  assert.equal(logins, 4);
  const banned = await api('source', {
    type: 'qbit', url: url + '/blocked', name: 'Blocked', user: 'test', secret, minutes: 5, enabled: true,
  });
  const denied = await api('poll', { id: banned.id });
  assert.match(denied.error, /connexion HTTP 403/);
  assert.ok(!denied.error.includes(secret));
  assert.equal((await api('test', { id: banned.id })).error.includes('réessayer'), true);
  assert.equal(blocked, 1);
  // Renew only a previously working session. Never replay a server error or an anonymous request.
  const { qbitSession, forgetQbit } = await import('../dist/qbitSession.js');
  let sessions = 0;
  const legacy = async () => ({ status: 200, cookies: ['SID=test' + ++sessions], data: 'Ok.' });
  const reader = await qbitSession(url, 'legacy', secret, legacy);
  const info = '/api/v2/torrents/info';
  const ok = async () => ({ status: 200, data: [] });
  await reader(info, ok);
  await assert.rejects(reader(info, async () => ({ status: 500, data: secret })), /torrents\/info HTTP 500/);
  assert.equal(sessions, 1);
  await reader(info, async cookie => cookie === 'SID=test1' ? { status: 401, data: '' } : ok());
  assert.equal(sessions, 2);
  forgetQbit(url, 'legacy', secret);
  await assert.rejects(reader(info, ok), /session invalidée/);
  const anonymous = await qbitSession(url, '', '', legacy);
  await assert.rejects(anonymous(info, async () => ({ status: 403, data: '' })), /aucun identifiant/);
  assert.equal(sessions, 2);
  const clock = Date.now;
  try {
    let time = clock();
    Date.now = () => time;
    const failed = () => qbitSession(url, 'failed', secret, async () => ({ status: 401, data: secret }));
    await assert.rejects(failed(), /identifiants/);
    await assert.rejects(failed(), /30 s/);
    time += 31000;
    await assert.rejects(failed(), /identifiants/);
    await assert.rejects(failed(), /60 s/);
  } finally {
    Date.now = clock;
  }
  const modern = await connect({ ...qs, url: url + '/modern' });
  assert.equal(await modern.read('/api/v2/app/version', {}, undefined, true), 'v5.3.1');
  await assert.rejects(modern.read('/api/v2/sync/maindata'), /HTTP 204/);
  await assert.rejects(connect({ ...qs, url: url + '/missing' }));
  await assert.rejects(connect({ ...qs, url: url + '/unrelated' }));
  const qc = await connect(qs);
  assert.equal((await collect(q, qc, {}, cut)).live.length, 2);
  const engineSample = async (id) => {
    const source = { ...qs, url: url + '/api/engines/' + id };
    return collect(source, await connect(source), {}, cut);
  };
  const direct = await engineSample('direct');
  assert.equal(direct.live.length, 1);
  assert.equal(direct.live[0].origin, 'unknown');
  assert.equal(direct.dedup.shared, 5);
  assert.ok(direct.live[0].idx);
  assert.ok(!JSON.stringify(direct).includes(secret));
  assert.equal((await engineSample('empty')).live.length, 0);
  await assert.rejects(engineSample('unknown'), /HTTP 403/);
  await assert.rejects(engineSample('stale'), /invalid/);
  await assert.rejects(qc.read('/redirect'), /HTTP 302/);
  const added = await api('source', {
    type: 'prowlarr',
    name: 'test',
    secret,
    url,
    minutes: 5,
    enabled: true,
  });
  assert.ok(added.id);
  const other = await api('source', {
    type: 'prowlarr',
    name: 'second',
    secret,
    url: url + '/secondary',
    minutes: 5,
    enabled: true,
  });
  assert.notEqual(other.id, added.id);
  const reportBody = { from: now - day, to: now + hour };
  assert.ok(!JSON.stringify(await api('report', reportBody)).includes(secret));
  assert.equal((await api('poll', { id: other.id })).error, 'HTTP 403');
  assert.equal(
    (await api('source', { type: 'prowlarr', id: added.id, url: url + '/changed', minutes: 10 })).ok,
    false,
  );
  save(
    { ...p, id: added.id },
    pack(
      [],
      ['1', '2'].map((id) => ({ id, name: 'test' + id, protocol: 'torrent' })),
    ),
  );
  const body = { query: 'Film', keys: ['1', '2'].map((id) => added.id + ':' + id) };
  const run = await api('compare', body);
  assert.ok(run.id);
  for (
    let i = 0;
    i < 50 && sql('SELECT status FROM obs_runs WHERE id=?').get(run.id).status === 'running';
    i++
  )
    await new Promise((r) => setTimeout(r, 20));
  assert.equal((await api('compare', body)).cached, true);
  assert.equal(searches, 2);
  assert.equal((await api('compare', { ...body, query: 'Another' })).error, 'cooldown');
  // Removal always requires confirmation and an explicit history choice.
  const removal = { id: xs.id, confirm: true, erase: false };
  assert.equal((await api('remove', { ...removal, confirm: false })).ok, false);
  assert.equal((await api('remove', { ...removal, erase: 'false' })).ok, false);
  const freshHook = await api('hook', { id: xs.id });
  assert.equal(await send(freshHook.token), 204);
  assert.ok((await api('remove', removal)).ok);
  assert.equal(await send(freshHook.token), 401);
  assert.equal((await api('test', { id: xs.id })).ok, false);
  const kept = await api('report', reportBody);
  assert.equal(kept.clients.some((c) => c.id === xs.id), false);
  assert.equal(kept.cross.length, 6);
  assert.equal(kept.archived.find((c) => c.id === xs.id).name, 'Lab XS');
  assert.ok(!JSON.stringify(kept.archived).includes(url));
  for (const part of ['hook', 'status', 'cursor'])
    assert.equal(sql('SELECT value FROM settings WHERE key=?').get('observe.' + part + '.' + xs.id), undefined);
  const erase = { id: added.id, confirm: true, erase: true };
  const shared = { keys: [added.id + ':1', other.id + ':2'], times: {}, groups: [] };
  sql("INSERT INTO obs_runs VALUES('both',?,'shared','ok',?)").run(now, JSON.stringify(shared));
  for (const id of [added.id, other.id]) {
    sql("INSERT INTO obs_events(source,uid,at) VALUES(?,'example',?)").run(id, now);
    sql("INSERT INTO obs_hours(bucket,source,idx,app) VALUES(?,?,'1','test')").run(now, id);
  }
  assert.ok((await api('remove', erase)).ok);
  assert.equal((await api('remove', erase)).ok, false);
  assert.equal(sql('SELECT id FROM obs_runs WHERE id=?').get(run.id), undefined);
  assert.deepEqual(JSON.parse(sql("SELECT data FROM obs_runs WHERE id='both'").get().data).keys, [other.id + ':2']);
  for (const statement of [
    sql('SELECT count(*) n FROM obs_events WHERE source=?'),
    sql('SELECT count(*) n FROM obs_hours WHERE source=?'),
  ]) {
    assert.equal(statement.get(added.id).n, 0);
    assert.equal(statement.get(other.id).n, 1);
  }
  console.log(
    'Observability OK · 25k events, retention, migrations, multi-client APIs, correlation, auth, cache, limits, metadata',
  );
} finally {
  server?.close();
  getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)');
  process.chdir(cwd);
  fs.rmSync(tmp, { recursive: true, force: true });
}
