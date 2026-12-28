import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usenet-'));
const cwd = process.cwd();
try {
  process.chdir(tmp);
  const { migrate, sql, save, purge, removeSource } = await import('../dist/observe/store.js');
  const { setJsonSetting, getJsonSetting } = await import('../dist/db.js');
  const { usenet, updateAccount, maskLocal } = await import('../dist/observe/usenet.js');
  migrate();
  const { saveBetaSettingsPayload } = await import('../dist/server.js');
  assert.equal(saveBetaSettingsPayload({}).features.usenetVisible, true);
  assert.equal(saveBetaSettingsPayload({ features: { usenetVisible: false } }).features.usenetVisible, false);
  // Un ancien client peut encore envoyer les réglages sans le nouveau champ.
  assert.equal(saveBetaSettingsPayload({ features: { cardWidthPct: 110 } }).features.usenetVisible, false);
  assert.equal(saveBetaSettingsPayload({ features: { usenetVisible: true } }).features.usenetVisible, true);
  const p = { id: 'p', type: 'prowlarr', enabled: true, name: 'Lab', minutes: 10 },
    sab = { ...p, id: 's', type: 'sab' };
  setJsonSetting('observe.sources', [p, sab]);
  const now = Date.now() - 10000;
  const entry = { id: '1', protocol: 'usenet', name: 'Lab', host: 'lab.invalid', limit: 5, grabLimit: 3 };
  const catalog = [
    entry,
    { ...entry, id: '2', host: 'other.invalid', disabled: true },
    { ...entry, id: '3', protocol: 'torrent' },
  ];
  const events = [
    { results: 3 },
    { results: 0 },
    { results: 1, ok: false },
    {},
    { kind: 'rss', results: 2 },
    { app: 'TDCompare', results: 3 },
    { kind: 'grab', ref: 'id1' },
    { kind: 'grab', title: 'Release' },
    { kind: 'grab', ref: 'id2' },
    { kind: 'grab', idx: '2', ref: 'id2' },
  ].map((x, i) => ({ at: now, idx: '1', kind: 'search', key: String(i), ok: true, ...x }));
  for (let i = 0; i < 2; i++) save(p, { events, catalog, state: {} });
  save(sab, {
    events: [{ ref: 'id1' }, { title: 'Release' }, { ref: 'id2' }, { ref: 'id1', kind: 'failed' }].map(
      (x, i) => ({ at: now + 1, key: String(i), kind: 'done', ...x }),
    ),
    catalog: [],
    state: {},
  });
  const keys = ['p:1', 'p:2'];
  const groups = [keys, keys.slice(0, 1)].map((ids) => ({ entries: ids.map((source) => ({ source })) }));
  sql("INSERT INTO obs_runs VALUES('test',?,'','ok',?)").run(now, JSON.stringify({ keys, groups }));
  fs.mkdirSync('config/usenet');
  fs.writeFileSync(
    'config/usenet/test.json',
    JSON.stringify({
      version: 1,
      host: entry.host,
      name: entry.name,
      monogram: 'LA',
      defaults: { plan: 'Free' },
      snapshot: { at: '2025-03-15T12:00:00Z', fields: [{ label: 'Example', value: '42' }] },
    }),
  );
  fs.writeFileSync(
    'config/usenet/invalid.json',
    JSON.stringify({
      version: 1,
      host: entry.host,
      name: entry.name,
      monogram: 'LA',
      url: 'https://example.invalid',
    }),
  );
  const profileFile = 'config/usenet/test.json';
  const original = fs.readFileSync(profileFile, 'utf8');
  const mapped = {
    ...JSON.parse(original),
    summary: { grabUsed: 'Current', grabs: 'Cap', credits: 'Balance', expiry: 'Batch' },
    snapshot: {
      at: '2025-03-15T12:00:00Z',
      fields: [
        { label: 'Current', value: '0' }, { label: 'Cap', value: '50' },
        { label: 'Balance', value: '37' }, { label: 'Batch · 2100-01-03', value: '25' },
        { label: 'Batch · 2099-12-01', value: '12' }, { label: 'Batch · 2000-01-01', value: '4' },
        { label: 'Batch · 2099-02-31', value: '7' },
      ],
    },
  };
  fs.writeFileSync(profileFile, JSON.stringify(mapped));
  const summary = usenet(7).rows[0].counters;
  assert.equal(summary.grabUsed, 0);
  assert.equal(summary.grabs, 50);
  assert.equal(summary.credits, 37);
  assert.equal(summary.next, '2099-12-01');
  assert.equal(summary.amount, 12);
  assert.equal(summary.queries, undefined);
  fs.writeFileSync(profileFile, JSON.stringify({ ...mapped, summary: { unrecognized: 'Cap' } }));
  assert.equal(usenet(7).invalid, 2);
  fs.writeFileSync(profileFile, JSON.stringify({ ...JSON.parse(original), alias: 'Demo' }));
  assert.equal(maskLocal('Lab - lab.invalid'), 'Demo - Demo');
  const ids = { key: 'lab:1', id: 'lab', link: 'lab:1', source: 'lab', target: 'lab.invalid', keys: ['lab:1'] };
  assert.deepEqual(maskLocal({ ...ids, name: 'Lab', host: 'lab.invalid', alerts: ['Lab · offline'],
    entries: [{ source: 'lab:1', title: 'Lab' }] }),
    { ...ids, name: 'Demo', host: 'Demo', alerts: ['Demo · offline'], entries: [{ source: 'lab:1', title: 'Demo' }] });
  assert.equal(usenet(7).rows[0].name, 'Demo');
  assert.equal(usenet(7).rows[0].websiteHost, undefined);
  fs.writeFileSync(profileFile, original);
  assert.throws(() => usenet(8));
  assert.throws(() => updateAccount('p:3', {}));
  for (const invalid of [{ expires: '2026-02-31' }, { annual: -1 }, { hours: 12 }, { secret: 'test' }])
    assert.throws(() => updateAccount('p:1', invalid));
  updateAccount('p:1', { annual: 36.5 });
  for (const days of [7, 30, 90, 365]) {
    const { rows, invalid } = usenet(days);
    assert.equal(rows.length, 2);
    assert.equal(invalid, 1);
    const [r, other] = rows;
    assert.equal(r.websiteHost, 'lab.invalid');
    assert.equal(r.settings.plan, 'Free');
    assert.equal(r.snapshot.fields[0].value, '42');
    assert.equal(other.snapshot, undefined);
    assert.equal(other.local, false);
    assert.equal(other.measured, null);
    assert.equal(other.confirmed, null);
    assert.deepEqual(
      [r.hits, r.measured, r.positive, r.confirmed, r.probable, r.queryLeft, r.grabLeft],
      [3, 2, 1, 1, 1, 0, 0],
    );
    assert.deepEqual(r.comparison, { samples: 1, unique: 1, shared: 1 });
    assert.equal(r.cost, days / 10);
  }
  updateAccount('p:1', { queries: 12 });
  const before = usenet(7).rows[0].queryLeft;
  save(p, { events: [{...events[0], key: 'cached', cached: true, results: undefined }], catalog, state: {} });
  assert.equal(usenet(7).rows[0].queryLeft, before);
  sql('DROP TABLE obs_search').run();
  migrate();
  assert.equal(usenet(7).rows[0].measured, 2);
  setJsonSetting('observe.options', { raw: 1, summary: 7 });
  purge(now + 2 * 86400000);
  assert.equal(usenet(7).rows[0].positive, 1);
  assert.equal(usenet(7).rows[0].confirmed, null);
  const { collect } = await import('../dist/observe/sources.js');
  const raw = {
    ...entry,
    enable: true,
    fields: [
      { name: 'baseSettings.queryLimit', value: 42 },
      { name: 'baseSettings.grabLimit', value: 4 },
      { name: 'baseSettings.limitsUnit', value: 1 },
      { name: 'vipExpiration', value: '2027-01-02T00:00:00Z' },
    ],
  };
  const sample = await collect(
    p,
    {
      read: async (path) =>
        ({
          '/api/v1/system/status': { version: '1' },
          '/api/v1/indexer': [raw],
          '/api/v1/indexerstatus': [],
          '/api/v1/history': { records: [], totalRecords: 0 },
        })[path],
    },
    {},
    0,
    true,
  );
  assert.deepEqual(
    [
      sample.catalog[0].limit,
      sample.catalog[0].grabLimit,
      sample.catalog[0].hours,
      sample.catalog[0].vipExpiration,
    ],
    [42, 4, 1, '2027-01-02'],
  );
  const { collectAccount, apiValues, webValues, configureAccount, syncAccount, info, siteFor } = await import(
    '../dist/observe/usenetAccounts.js'
  );
  const { accountAction, indexerSettings, createIndexer } = await import('../dist/observe/usenet.js');
  const limits =
    '<rss xmlns:newznab="urn:test"><channel><newznab:apilimits apicurrent="8" apimax="10" grabcurrent="1" grabmax="5"/></channel></rss>';
  assert.deepEqual(apiValues(limits), { queries: 10, queryLeft: 2, grabs: 5, grabLeft: 4 });
  assert.throws(() => apiValues('<error code="100"/>'));
  assert.throws(() => apiValues('<caps><limits max="100"/></caps>'));
  const quota = '<div id="member-menu">2 / 20 NZB · 18 restants</div>';
  assert.deepEqual(webValues('triboo.top', quota), { grabs: 20, grabLeft: 18 });
  assert.throws(() => webValues('triboo.top', quota.replace('18', '17')));
  const signed = '<a href="/logout">Sign out</a>';
  const fields = (pairs) =>
    signed +
    '<dl>' +
    Object.entries(pairs)
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
      .join('') +
    '</dl>';
  const planet = webValues(
    'nzbplanet.net',
    fields({ Role: 'LULT', 'Daily API': '7 / 1,200', 'Daily DL': '0 / ∞', 'Start date': '03/02/2025' }) +
      'Lifetime member',
  );
  assert.deepEqual(planet, {
    plan: 'LULT',
    queries: 1200,
    queryUsed: 7,
    queryLeft: 1193,
    grabUsed: 0,
    unlimited: true,
    starts: '2025-02-03',
    lifetime: true,
  });
  assert.deepEqual(
    webValues(
      'www.usenet-crawler.com',
      fields({ 'Grabs today': '2 / 4', 'Grabs total': '23', Role: '_BFF_' }),
    ),
    { plan: 'BFF', grabs: 4, grabUsed: 2, grabLeft: 2, totalGrabs: 23 },
  );
  assert.deepEqual(webValues('www.tabula-rasa.pw', signed + '<article>Premium 2000 API hits</article>'), {});
  assert.throws(() =>
    webValues('example.invalid', signed + '<form action="/login"><input type="password"></form>'),
  );
  assert.deepEqual(webValues('example.invalid', '<button>Sign off</button>', 'Sign off'), {});
  assert.deepEqual(
    webValues('triboo.top', quota + fields({ 'Membre depuis': '31/12/2025', Statut: 'Actif' })),
    { grabs: 20, grabLeft: 18, registered: '2025-12-31', active: true },
  );
  const orders =
    '<table><tr><th>Payment ID</th><th>Amount</th></tr><tr><td>Jan 2, 2025</td><td>private-id</td><td>Test</td><td>€5.50</td></tr></table>';
  assert.deepEqual(webValues('nzbfinder.ws', fields({ 'API hits': '4 / 8' }) + orders), {
    queries: 8,
    queryUsed: 4,
    queryLeft: 4,
    payments: [{ day: '2025-01-02', currency: '€', amount: 5.5 }],
  });
  const activity = Array.from({ length: 30 }, (_, i) => ({
    day: '2025-01-' + String(i + 1).padStart(2, '0'),
    api: i,
    downloads: 0,
  }));
  assert.deepEqual(
    webValues(
      'althub.co.za',
      fields({ Expires: 'Premium account expired on 2025-02-01' }) +
        `<script>var profileUsage = ${JSON.stringify(activity)}</script>`,
    ),
    { activity, premiumEnded: '2025-02-01' },
  );
  assert.deepEqual(webValues('althub.co.za', signed + '<script>var profileUsage = [invalid()]</script>'), {});
  await accountAction({ action: 'usenetTriboo', enabled: true });
  assert.equal(usenet(7).rows.find((r) => r.standalone).sync.sessionOnly, true);
  await accountAction({ action: 'usenetTriboo', enabled: false });
  assert.equal(usenet(7).rows.length, 2);
  const remote = siteFor(entry.host, { host: entry.host, login: '/login' });
  const login = { username: 'reader', password: 'test-secret' };
  const calls = [];
  const mock = {
    request: async (opts) => {
      calls.push(opts);
      assert.equal(opts.proxy, false);
      assert.equal(opts.httpsAgent.proxy.hostname, 'proxy.invalid');
      assert.equal(opts.maxRedirects, 0);
      if (opts.url.endsWith('/login') && opts.method.toUpperCase() === 'GET')
        return {
          data: '<i class="fa-solid fa-fingerprint"></i><form method="post"><input type="hidden" name="csrf" value="token"><input name="username"><input name="password" type="password"></form>',
          headers: { 'set-cookie': ['seed=one; Path=/'] },
          status: 200,
        };
      if (opts.method.toUpperCase() === 'POST')
        return { headers: { location: '/', 'set-cookie': ['sid=test-session; Path=/'] }, status: 302 };
      return {
        data: '<a href="/logout">Logout</a><dl><dt>Plan</dt><dd>VIP</dd><dt>Expires</dt><dd>2030-01-01</dd></dl>',
        headers: {},
        status: 200,
      };
    },
  };
  const toggle = (id, enabled) => accountAction({ action: 'usenetToggle', id, enabled });
  await assert.rejects(toggle('unknown', true));
  const options = indexerSettings().options;
  assert.equal(options.find((o) => o.id === 'nzbplanet').added, false);
  await assert.rejects(toggle(options.find((o) => o.imported).id, true));
  await toggle('nzbplanet', true);
  const added = usenet(7).rows.find((r) => r.key === 'web:nzbplanet');
  assert.equal(added.sync.host, 'nzbplanet.net');
  assert.equal(added.websiteHost, 'nzbplanet.net');
  assert.equal(added.sync.form, true);
  updateAccount(added.key, { annual: 12 });
  await toggle('nzbplanet', false);
  assert.equal(getJsonSetting('usenet.sync.web:nzbplanet', null), null);
  assert.deepEqual(getJsonSetting('usenet.account.web:nzbplanet', null), {});
  assert.equal(usenet(7).rows.length, 2);
  const { refreshIcons, cachedIcon } = await import('../dist/observe/usenetLogos.js');
  const target = [{ id: 'sample', host: 'sample.invalid' }];
  let attemptsLogo = 0;
  const mockIcon = {
    get: async (url, opts) => {
      attemptsLogo++;
      assert.equal(opts.proxy, false);
      assert.equal(opts.httpsAgent.proxy.hostname, 'proxy.invalid');
      assert.equal(opts.maxRedirects, 0);
      assert.equal(opts.headers.Cookie, undefined);
      assert.equal(new URL(url).origin, 'https://sample.invalid');
      if (url.endsWith('/icon.png'))
        return { status: 200, data: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') };
      return {
        status: 200,
        data: Buffer.from(
          '<link rel="icon" href="https://other.invalid/i"><link rel="icon" href="/icon.png">',
        ),
      };
    },
  };
  assert.equal((await refreshIcons(target, true, mockIcon)).available, 0);
  assert.equal(attemptsLogo, 0);
  const proxy = { enabled: true, type: 'http', host: 'proxy.invalid', port: '8888' };
  const apiSite = siteFor('nzbfinder.ws');
  await assert.rejects(collectAccount(remote, login, mock));
  await assert.rejects(collectAccount(apiSite, { apiKey: 'sample' }, mock));
  setJsonSetting('proxy', { ...proxy, host: '' });
  await assert.rejects(collectAccount(remote, login, mock));
  assert.equal(calls.length, 0);
  setJsonSetting('proxy', proxy);
  {
    const king = siteFor('nzbking.com');
    const credentials = { username: 'reader', password: 'demo' };
    const form = '<form method="post" action="/signin/"><input type="hidden" name="csrfmiddlewaretoken" value="mock-token-123"><input name="user"><input type="password" name="current-password"></form>';
    const profile = 'NZBKing accounts are free. Daily usage is 3 of 200 weighted units. Short-term usage is 1 of 30 weighted units. Daily allowance remaining: 197 weighted units. Short-term allowance remaining: 31 weighted units. Last authenticated activity today.';
    const paths = [];
    const client = {
      async request(opts) {
        assert.equal(opts.httpsAgent.proxy.hostname, 'proxy.invalid');
        assert.equal(opts.maxRedirects, 0);
        const { origin, pathname } = new URL(opts.url);
        assert.equal(origin, 'https://www.nzbking.com');
        paths.push(pathname);
        if (pathname === '/signin.html')
          return { status: 200, headers: { 'set-cookie': ['csrf=demo; Path=/; Secure'] }, data: form };
        if (pathname === '/signin/') {
          assert.equal(opts.headers.Cookie, 'csrf=demo');
          assert.equal(opts.method, 'POST');
          assert.equal(opts.data.get('csrfmiddlewaretoken'), 'mock-token-123');
          assert.equal(opts.data.get('user'), 'reader');
          assert.equal(opts.data.get('current-password'), 'demo');
          return { status: 200, headers: { 'set-cookie': ['__Host-nzbking=valid; Secure; Path=/'] }, data: '{"status":0}' };
        }
        return { status: opts.headers.Cookie?.includes('__Host-nzbking=valid') ? 200 : 401, headers: {}, data: profile };
      },
    };
    const reading = await collectAccount(king, credentials, client);
    assert.deepEqual(reading.web.units.daily, { used: 3, max: 200, left: 197 });
    assert.equal(reading.web.units.short.left, 31);
    assert.equal(credentials.cookie, '__Host-nzbking=valid');
    await collectAccount(king, credentials, client);
    assert.deepEqual(paths.splice(0), ['/signin.html', '/signin/', '/account/', '/account/']);
    credentials.cookie = 'expired';
    await collectAccount(king, credentials, client);
    assert.deepEqual(paths.splice(0), ['/account/', '/signin.html', '/signin/', '/account/']);
    for (const [status, data] of [[200, form.replace('</form>', '<input name="captcha"></form>')], [429, ''], [302, '']]) {
      let count = 0;
      const response = await collectAccount(king, { username: 'reader', password: 'demo' }, {
        request: async () => { count++; return { status, data, headers: { location: 'https://example.invalid' } }; },
      });
      assert.equal(count, 1);
      assert.equal(response.webError, true);
    }
    assert.equal((await collectAccount(king, { cookie: 'bad; other=bad' }, client)).webError, true);
    assert.equal(paths.length, 0);
  }
  assert.equal((await refreshIcons(target, true, mockIcon)).available, 1);
  assert.match(cachedIcon('sample'), /^\/api\/tracker-logo\/usenet-sample/);
  const afterLogo = attemptsLogo;
  assert.equal((await refreshIcons(target, false, mockIcon)).available, 1);
  assert.equal(attemptsLogo, afterLogo);
  let failedRequests = 0;
  const failed = await collectAccount(
    apiSite,
    { apiKey: 'sample' },
    {
      request: async (opts) => {
        failedRequests++;
        assert.equal(opts.httpsAgent.proxy.hostname, 'proxy.invalid');
        throw Error('proxy unavailable');
      },
    },
  );
  assert.equal(failed.apiError, true);
  assert.equal(failedRequests, 1);
  const result = await collectAccount(remote, login, mock);
  assert.deepEqual(result.web, { plan: 'VIP', expires: '2030-01-01' });
  assert.equal(new URLSearchParams(calls[1].data).get('csrf'), 'token');
  assert.match(calls[1].headers.Cookie, /seed=one/);
  assert.match(calls[2].headers.Cookie, /sid=test-session/);
  await collectAccount(remote, login, mock);
  assert.equal(calls.length, 4);
  const { default: axios } = await import('axios');
  const previousAdapter = axios.defaults.adapter;
  try {
    const profile = { name: 'Sample', host: 'sample.invalid', login: '/login', emailLogin: true, api: '/api' };
    for (const invalid of [
      { host: 'api.nzbplanet.net' }, { host: 'nzbplanet.net' }, { host: '127.0.0.1' },
      { host: 'router.local' }, { host: 'bad@host.invalid' }, { host: 'sample.invalid:443' },
      { api: '/api?key=fake' }, { apiOnly: true }, { login: '//other.invalid' }, { login: '/../login' },
      { password: 'forbidden' }, { name: '<script>' }, { id: 'nzbplanet' }, { emailLogin: 'false' },
    ]) assert.throws(() => createIndexer({ ...profile, ...invalid }));
    const { key } = createIndexer(profile);
    assert.throws(() => createIndexer(profile));
    assert.deepEqual(indexerSettings().active.find((o) => o.key === key).capabilities,
      { api: true, form: true, cookie: true, browser: false });
    const row = () => usenet(7).rows.find((o) => o.key === key);
    assert.equal(row().sync.emailLogin, true);
    let posts = 0, apiChecks = 0, expectedApiKey = 'fake-key';
    axios.defaults.adapter = async (opts) => {
      assert.equal(opts.httpsAgent.proxy.hostname, 'proxy.invalid');
      const url = new URL(opts.url);
      assert.equal(url.host, profile.host);
      if (url.pathname === '/api') {
        apiChecks++;
        if (url.searchParams.get('apikey') === 'bad-key') throw Error('rejected');
        assert.equal(url.searchParams.get('apikey'), expectedApiKey);
        assert.equal(opts.headers.Cookie, undefined);
        return { data: limits, status: 200, headers: {} };
      }
      if (url.pathname === '/') {
        const data = opts.headers.Cookie === 'sid=valid' ? '<a href="/logout">Logout</a>' : 'Expired';
        return { data, status: 200, headers: {} };
      }
      if (opts.method === 'get') return {
        data: '<form method="post"><input type="hidden" name="csrf" value="token"><input name="email"><input name="password" type="password"></form>',
        status: 200, headers: {},
      };
      assert.equal(opts.method, 'post');
      const body = new URLSearchParams(opts.data);
      assert.equal(body.get('csrf'), 'token');
      assert.equal(body.get('email'), 'reader@example.invalid');
      if (body.get('password') !== 'test-secret') return { data: 'Invalid', status: 200, headers: {} };
      posts++;
      return { data: '<a href="/logout">Logout</a><dl><dt>Plan</dt><dd>VIP</dd></dl>',
        status: 200, headers: { 'set-cookie': ['sid=test-session; Path=/'] } };
    };
    const test = (login) => accountAction({ action: 'usenetTest', key, host: profile.host, login });
    const commit = (ticket, more = {}) => accountAction({
      action: 'usenetSave', key, host: profile.host, auto: true, token: ticket.token, ...more,
    });
    const stored = () => getJsonSetting('usenet.sync.' + key, null);
    const credentials = { username: 'reader@example.invalid', password: 'test-secret', apiKey: '' };
    const first = await test({ apiKey: 'fake-key' });
    assert.equal(stored(), null);
    assert.deepEqual(Object.keys(first).sort(), ['expiresIn', 'token']);
    assert.equal(row().sync.configured, false);
    await assert.rejects(commit(first, { host: 'different.invalid' }));
    await assert.rejects(commit(first, { login: { apiKey: 'bad-key' } }));
    await assert.rejects(commit({ token: 'wrong' }));
    await commit(first);
    await assert.rejects(commit(first));
    assert.equal(row().sync.apiKeySaved, true);
    assert.equal(row().sync.api.queryLeft, 2);
    assert.equal(apiChecks, 1);
    const initial = stored();
    await assert.rejects(test({}));
    await assert.rejects(test({ username: 'reader@example.invalid' }));
    await assert.rejects(test({ ...credentials, cookie: 'sid=other' }));
    await assert.rejects(test({ cookie: 'sid=expired' }));
    assert.deepEqual(stored(), initial);
    const web = await test({ ...credentials, apiKey: '   ' });
    assert.deepEqual(stored(), initial);
    assert.equal(posts, 1);
    await commit(web);
    assert.equal(posts, 1);
    assert.equal(apiChecks, 1);
    assert.equal(row().sync.web.plan, 'VIP');
    assert.equal(row().sync.api.queryLeft, 2);
    assert.equal(row().sync.auto, true);
    const combined = stored();
    await assert.rejects(test({ apiKey: 'bad-key' }));
    await assert.rejects(test({ ...credentials, password: 'wrong' }));
    assert.deepEqual(stored(), combined);
    // Expired session falls back to the saved password, and the old API key still works.
    await accountAction({ action: 'usenetSync', key });
    assert.equal(posts, 2);
    assert.equal(apiChecks, 3);
    assert.equal(row().sync.api.queryLeft, 2);
    assert.equal(row().sync.web.plan, 'VIP');
    const before = stored();
    const expired = await test(credentials);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + expired.expiresIn + 1;
      await assert.rejects(commit(expired));
    } finally {
      Date.now = realNow;
    }
    assert.deepEqual(stored(), before);
    const stale = await test(credentials);
    expectedApiKey = 'replacement-key';
    const latest = await test({ apiKey: expectedApiKey });
    await assert.rejects(commit(stale));
    await commit(latest);
    assert.equal(row().sync.web.plan, 'VIP');
    assert.equal(posts, 4);
    const cookie = await test({ cookie: 'sid=valid' });
    await commit(cookie);
    const withCookie = stored();
    await assert.rejects(test({ ...credentials, password: 'wrong' }));
    assert.deepEqual(stored(), withCookie);
    await accountAction({ action: 'usenetSync', key });
    assert.equal(row().sync.api.queryLeft, 2);
    assert.deepEqual(row().sync.web, {});
    assert.equal(posts, 4);
    const changed = await test(credentials);
    await accountAction({ action: 'usenetSchedule', key, auto: false });
    await assert.rejects(commit(changed));
    assert.equal(row().sync.auto, false);
    assert.doesNotMatch(JSON.stringify([row(), indexerSettings(), getJsonSetting('usenet.personal', [])]),
      /test-secret|test-session|fake-key|replacement-key|sid=valid/);
    const forgotten = await test(credentials);
    await accountAction({ action: 'usenetForget', key });
    await assert.rejects(commit(forgotten));
    assert.equal(row().sync.apiKeySaved, false);
    await toggle(key.slice(4), false);
    assert.equal(row(), undefined);
    assert.equal(getJsonSetting('usenet.sync.' + key, null), null);
    assert.deepEqual(getJsonSetting('usenet.personal', []), []);
    axios.defaults.adapter = mock.request;
    delete login.cookie;
    // A reimport must not inherit login details, even if the uploaded file carries the old UUID.
    const { importProfile, scheduledAccounts } = await import('../dist/observe/usenet.js');
    // Imported API profiles use one request, including on invalid responses and session expiry.
    {
      const fields = [
        { label: 'Count', path: 'quota.count' },
        { label: 'Max', path: 'quota.max' },
        { label: 'Available', path: 'quota.max', minus: 'quota.count' },
      ];
      const json = { route: '/v2/stats', cookie: 'sid', fields };
      const spec = { version: 1, name: 'Counters', host: 'counters.invalid', monogram: 'CT',
        json, summary: { grabUsed: 'Count', grabs: 'Max' } };
      const install = (changes) => importProfile(JSON.stringify({ ...spec, ...changes }));
      for (const bad of [
        { account: '/profile' }, { login: '/login' }, { marker: 'Exit' }, { layout: {} },
        ...['//other.invalid', '/url?secret=x', '/a/../b', '/logout', '/a#b', '/%2fother'].map((route) =>
          ({ json: { ...json, route } })),
        ...[{ cookie: 'sid=secret' }, { token: 'no' }, { fields: [] }, { fields: [...fields, fields[0]] },
          ...[{ path: 'a.__proto__' }, { minus: 'a.constructor' }, { path: 'a[0]' }, { value: 'no' }]
            .map((change) => ({ fields: [{ ...fields[0], ...change }] })),
        ].map((change) => ({ json: { ...json, ...change } })),
      ]) assert.equal(install(bad).error, 'invalid');
      const added = install({});
      assert.equal(added.ok, true);
      const key = 'web:' + added.id;
      await toggle(added.id, true);
      const row = () => usenet(7).rows.find((x) => x.key === key);
      const host = row().sync.target;
      assert.deepEqual(indexerSettings().active.find((o) => o.key === key).capabilities,
        { api: false, cookie: true, json: true, form: false, browser: false });
      const test = (login) => accountAction({ action: 'usenetTest', key, host, login });
      const good = { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' },
        data: JSON.stringify({ quota: { count: 3, max: 8 }, other: 'not-stored' }) };
      let reply = good;
      const requests = [];
      axios.defaults.adapter = async (opts) => {
        requests.push(opts);
        return reply;
      };
      for (const bad of [{ apiKey: 'key' }, { cookie: 'bad; second=x' }, { username: 'name', password: 'pass' }])
        await assert.rejects(test(bad));
      setJsonSetting('proxy', { ...proxy, enabled: false });
      await assert.rejects(test({ cookie: 'private-value' }));
      setJsonSetting('proxy', proxy);
      assert.equal(requests.length, 0);
      const ticket = await test({ cookie: 'private-value' });
      assert.equal(row().sync.configured, false);
      await accountAction({ action: 'usenetSave', key, host, token: ticket.token, auto: true });
      assert.equal(requests.length, 1);
      const req = requests[0];
      assert.equal(req.method, 'get');
      assert.equal(req.url, 'https://counters.invalid/v2/stats');
      assert.equal(req.maxRedirects, 0);
      assert.equal(req.proxy, false);
      assert.equal(req.httpsAgent.proxy.hostname, 'proxy.invalid');
      assert.equal(req.headers.Cookie, 'sid=private-value');
      assert.equal(req.headers.Accept, 'application/json');
      assert.deepEqual(row().sync.readings.map((r) => r.value), ['3', '8', '5']);
      assert.equal(row().counters.grabUsed, 3);
      assert.equal(row().counters.grabs, 8);
      assert.doesNotMatch(JSON.stringify([row(), getJsonSetting('usenet.sync.' + key, null)]),
        /private-value|not-stored|quota\.count|v2\/stats/);
      await test({ cookie: 'sid=private-value' });
      assert.equal(requests.at(-1).headers.Cookie, 'sid=sid=private-value');
      const last = row().sync;
      for (const invalid of [
        { status: 302, headers: { location: '/login', 'content-type': 'application/json' } },
        { status: 401 }, { headers: { 'content-type': 'text/html' } }, { data: '<html>' }, { data: '{}' },
        ...[null, false, '3', -1, 0.1, 1e10].map((count) => ({ data: JSON.stringify({ quota: { count, max: 8 } }) })),
      ]) {
        reply = { ...good, ...invalid };
        const before = requests.length;
        await assert.rejects(test({ cookie: 'private-value' }));
        assert.equal(requests.length, before + 1);
        assert.equal(requests.at(-1).headers.Cookie, 'sid=private-value');
      }
      reply = { ...good, status: 403 };
      await accountAction({ action: 'usenetSync', key });
      assert.equal(row().sync.auto, false);
      assert.equal(row().sync.webError, true);
      assert.equal(row().sync.at, last.at);
      assert.deepEqual(row().sync.readings, last.readings);
      const path = 'config/usenet/' + added.id + '.json';
      const stored = JSON.parse(fs.readFileSync(path, 'utf8'));
      const original = JSON.stringify(stored);
      stored.json.route = '/other';
      fs.writeFileSync(path, JSON.stringify(stored));
      assert.equal(row().sync.configured, false);
      delete stored.json;
      fs.writeFileSync(path, JSON.stringify(stored));
      assert.equal(row().sync.configured, false);
      fs.writeFileSync(path, original);
      assert.equal(row().sync.configured, true);
      await accountAction({ action: 'usenetForget', key });
      fs.writeFileSync(path, original);
      assert.equal(row().sync.configured, false);
      await toggle(added.id, false);
      fs.unlinkSync(path);
      axios.defaults.adapter = mock.request;
    }
    // Access checks accept a Newznab response even when the account exposes no counters.
    {
      const spec = { version: 1, name: 'Search', host: 'search.invalid', monogram: 'S', newznab: '/api', quotas: false };
      const install = (change) => importProfile(JSON.stringify({ ...spec, ...change }));
      for (const bad of [
        { login: '/login' }, { account: '/profile' }, { marker: 'Exit' }, { json: {} }, { layout: {} },
        { summary: {} }, { quotas: true }, { quotas: undefined }, { apiKey: 'secret' },
        ...['', '//other.invalid', '/api?key=fake', '/api#fragment', '/../api', '/api//path', '/logout', {}]
          .map((newznab) => ({ newznab })),
      ]) assert.equal(install(bad).error, 'invalid');
      const added = install({});
      assert.equal(added.ok, true);
      await toggle(added.id, true);
      const key = 'web:' + added.id;
      const row = () => usenet(7).rows.find((x) => x.key === key);
      const host = row().sync.target;
      assert.deepEqual(indexerSettings().active.find((o) => o.key === key).capabilities,
        { api: true, cookie: false, form: false, browser: false });
      const test = (login) => accountAction({ action: 'usenetTest', key, host, login });
      const login = { apiKey: 'test-key+only' };
      const data = '<?xml version="1.0"?><rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/">' +
        '<channel><title>not-stored</title><newznab:response offset="0" total="0"/></channel></rss>';
      const good = { status: 200, headers: { 'content-type': 'application/xml; charset=UTF-8' }, data };
      const requests = [];
      let reply = good;
      axios.defaults.adapter = async (opts) => {
        requests.push(opts);
        return reply;
      };
      for (const bad of [{ cookie: 'sid=x' }, { username: 'name', password: 'pass' }, { ...login, cookie: 'x' }])
        await assert.rejects(test(bad));
      setJsonSetting('proxy', { ...proxy, enabled: false });
      await assert.rejects(test(login));
      setJsonSetting('proxy', proxy);
      assert.equal(requests.length, 0);
      assert.throws(() => apiValues(data));
      const { token } = await test(login);
      assert.equal(row().sync.configured, false);
      await accountAction({ action: 'usenetSave', key, host, token, auto: true });
      assert.equal(requests.length, 1);
      const req = requests[0];
      assert.equal(req.method, 'get');
      assert.equal(req.url, 'https://search.invalid/api?t=search&limit=1&apikey=test-key%2Bonly');
      assert.equal(req.maxRedirects, 0);
      assert.equal(req.proxy, false);
      assert.equal(req.httpsAgent.proxy.hostname, 'proxy.invalid');
      assert.equal(req.headers.Cookie, undefined);
      assert.equal(row().sync.apiKeySaved, true);
      assert.equal(row().sync.accessOnly, true);
      assert.deepEqual(row().sync.api, { verified: true });
      assert.equal(row().sync.web, undefined);
      assert.equal(row().quotas, false);
      assert.doesNotMatch(JSON.stringify([row(), getJsonSetting('usenet.sync.' + key, null)]), /test-key|not-stored/);
      const last = row().sync;
      reply = { ...good, data: data.replace('xmlns:newznab=', 'xmlns:n=').replace('newznab:response', 'n:response')
        .replace('</rss>', '</rss ><!-- end -->') };
      await test(login);
      for (const invalid of [
        { data: data.replace('newznab.com', 'other.invalid') },
        { data: data.replace('<title>', '</orphan><title>') },
        { data: data.replace('<rss ', '<!DOCTYPE rss><rss ') },
        { data: data.replace('</channel>', '<newznab:response offset="0" total="0"/></channel>') },
        { data: data.replace('newznab:response', 'unbound:response') },
        { status: 302, headers: { location: '/login', 'content-type': 'application/xml' } },
        { status: 401 }, { headers: { 'content-type': 'text/html' } }, { data: '<error code="100"/>' },
        { data: '<rss version="2.0"><channel/></rss>' }, { data: '<caps/>' },
        { data: data.replace('total="0"', 'total="bad"') }, { data: data.replace('<title>', '<error/><title>') },
        { data: data.slice(0, -6) },
      ]) {
        reply = { ...good, ...invalid };
        const before = requests.length;
        await assert.rejects(test(login));
        assert.equal(requests.length, before + 1);
      }
      assert.equal(row().sync.auto, true);
      await accountAction({ action: 'usenetSync', key });
      assert.equal(row().sync.auto, false);
      assert.equal(row().sync.apiError, true);
      assert.equal(row().sync.at, last.at);
      const file = 'config/usenet/' + added.id + '.json';
      const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
      stored.newznab = '/v2/api';
      fs.writeFileSync(file, JSON.stringify(stored));
      assert.equal(row().sync.configured, false);
      await toggle(added.id, false);
      fs.unlinkSync(file);
      axios.defaults.adapter = mock.request;
    }
    const local = { version: 1, name: 'Web', host: 'local-site.invalid', alias: 'Private', monogram: 'PR' };
    const installed = importProfile(JSON.stringify(local));
    assert.equal(installed.ok, true);
    const file = 'config/usenet/' + installed.id + '.json';
    const localKey = 'web:' + installed.id;
    await toggle(installed.id, true);
    const visible = () => maskLocal(usenet(7)).rows.find((x) => x.key === localKey);
    assert.equal(visible().name, 'Private');
    const target = visible().sync.target;
    const authorize = (host) => accountAction({ action: 'usenetConfigure', key: localKey,
      host, auto: true, login: { cookie: 'sid=session' } });
    const testLocal = () => accountAction({ action: 'usenetTest', key: localKey,
      host: target, login: { cookie: 'sid=session' } });
    const saveLocal = (host, token) => accountAction({ action: 'usenetSave', key: localKey,
      host, auto: true, token });
    await saveLocal(target, (await testLocal()).token);
    assert.equal(visible().sync.auto, true);
    await accountAction({ action: 'usenetSync', key: localKey });
    assert.equal(visible().sync.configured, true);
    const stateKey = 'usenet.sync.' + localKey;
    const saved = getJsonSetting(stateKey, null);
    setJsonSetting(stateKey, { ...saved, at: 1 });
    const pending = await testLocal();
    const copy = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(copy.installationId, saved.installationId);
    fs.unlinkSync(file);
    assert.equal(importProfile(JSON.stringify({ ...copy, account: '/other' })).ok, true);
    assert.notEqual(visible().sync.target, target);
    await assert.rejects(saveLocal(target, pending.token));
    await assert.rejects(saveLocal(visible().sync.target, pending.token));
    assert.equal(visible().sync.configured, false);
    const beforeSchedule = calls.length;
    await scheduledAccounts();
    await assert.rejects(accountAction({ action: 'usenetSync', key: localKey }));
    await assert.rejects(accountAction({ action: 'usenetSchedule', key: localKey, auto: true }));
    await assert.rejects(authorize(target));
    assert.equal(calls.length, beforeSchedule);
    assert.equal(getJsonSetting(stateKey, null).secret, saved.secret);
    await authorize(visible().sync.target);
    assert.equal(visible().sync.configured, true);
    await toggle(installed.id, false);
    fs.unlinkSync(file);
    await configureAccount('p:1', remote, login, true);
    const previous = getJsonSetting('usenet.sync.p:1', null);
    assert.equal(previous.web.plan, 'VIP');
    assert.equal(await syncAccount('p:1', remote, true), false);
    await assert.rejects(configureAccount('p:1', remote, login, true, () => false));
    assert.deepEqual(getJsonSetting('usenet.sync.p:1', null), previous);
    axios.defaults.adapter = async () => { throw Error('unavailable'); };
    await assert.rejects(configureAccount('p:1', remote, { cookie: 'sid=bad' }, false));
    assert.deepEqual(getJsonSetting('usenet.sync.p:1', null), previous);
    await syncAccount('p:1', remote);
    const failed = info('p:1', remote);
    assert.equal(failed.auto, false);
    assert.equal(failed.at, previous.at);
    assert.ok(failed.failedAt >= previous.at);
    assert.deepEqual(failed.web, previous.web);
    assert.equal(failed.webError, true);
    axios.defaults.adapter = mock.request;
    await syncAccount('p:1', remote);
    assert.equal(info('p:1', remote).failedAt, undefined);
    assert.equal(info('p:1', remote).auto, false);
  } finally {
    axios.defaults.adapter = previousAdapter;
  }
  assert.doesNotMatch(
    JSON.stringify(info('p:1', remote)) +
      JSON.stringify(usenet(7)) +
      JSON.stringify(getJsonSetting('usenet.sync.p:1', {})),
    /test-secret|test-session/,
  );
  let attempts = 0;
  const blocked = await collectAccount(
    remote,
    { username: 'reader', password: 'test-secret' },
    {
      request: async () => {
        attempts++;
        return {
          status: 200,
          headers: {},
          data: '<form method="post" action="https://other.invalid/login"><input name="username"><input name="password" type="password"></form>',
        };
      },
    },
  );
  assert.equal(blocked.webError, true);
  assert.equal(attempts, 1);
  for (const field of ['fingerprint', 'captcha', 'otp', 'two_factor_code', 'totp_token']) {
    let calls = 0;
    const challenge = await collectAccount(
      remote,
      { username: 'reader', password: 'test-secret' },
      {
        request: async () => {
          calls++;
          return {
            status: 200,
            headers: {},
            data: `<form method="post"><input name="username"><input name="password" type="password"><input name="${field}"></form>`,
          };
        },
      },
    );
    assert.equal(challenge.webError, true);
    assert.equal(calls, 1);
  }
  assert.equal(
    (
      await collectAccount(
        siteFor('nzbfinder.ws'),
        { apiKey: 'sample' },
        {
          request: async (opts) => {
            assert.match(opts.headers['User-Agent'], /^Tracker-Dashboard\//);
            assert.match(opts.headers.Accept, /application\/xml/);
            return { data: limits, headers: {}, status: 200 };
          },
        },
      )
    ).api.queryLeft,
    2,
  );
  const tabula = siteFor('tabula-rasa.pw');
  await assert.rejects(configureAccount('demo', tabula, { cookie: 'sample' }, true));
  const oldLogin = { apiKey: 'sample', cookie: 'previous=test' };
  let apiCalls = 0;
  const tabulaQuota = await collectAccount(tabula, oldLogin, {
    request: async (opts) => {
      apiCalls++;
      assert.equal(opts.headers.Cookie, undefined);
      assert.equal(new URL(opts.url).pathname, '/api/v1/api');
      return { data: limits, headers: {}, status: 200 };
    },
  });
  assert.equal(apiCalls, 1);
  assert.equal(tabulaQuota.api.queryLeft, 2);
  assert.equal(oldLogin.cookie, undefined);
  const { readings, validateLayout } = await import('../dist/observe/rendered.js');
  const layout = {
    route: '/profile',
    ready: '.total',
    cookie: 'session',
    fields: [
      { selector: '.total', label: 'Available', index: 1, minus: 0 },
      { selector: '.dates', label: 'Expiry', kind: 'batches', total: 0, optional: true },
    ],
  };
  validateLayout(layout);
  assert.throws(() => validateLayout({ ...layout, route: '//other' }));
  assert.throws(() => validateLayout({ ...layout, ready: '<script>' }));
  assert.throws(() => readings(layout, [['2 / 10'], []]));
  assert.throws(() => readings(layout, [['2 / 10'], ['9 - 5 mai 2027']]));
  assert.deepEqual(
    readings(layout, [['2 / 10'], ['8 - 5 mai 2027']]).map((x) => x.value),
    ['8', '8'],
  );
  const dated = {
    ...layout,
    fields: [
      { selector: '.event', label: 'Event', kind: 'date', optional: true },
      { selector: '.duration', label: 'Duration' },
      { ...layout.fields[1], total: undefined, span: 1 },
    ],
  };
  validateLayout(dated);
  const rows = [['4'], ['2 - 9 mai 2028', '3 - 1er mai 2028', '1 - 4 mai 2028']];
  const withoutEvent = readings(dated, [[], ...rows]);
  const withEvent = readings(dated, [['3 mai à 09:30'], ...rows]);
  assert.equal(withEvent[0].value, '05-03 09:30');
  assert.deepEqual(withEvent.slice(1), withoutEvent);
  assert.deepEqual(withoutEvent.filter(r => r.warning), [
    { label: 'Duration', value: '4', warning: true, spanDays: 8 },
  ]);
  assert.deepEqual(withoutEvent.slice(1).map(r => r.value), ['3', '1', '2']);
  assert.ok(!readings(dated, [[], ['8'], rows[1]]).some(r => r.warning));
  const crawlerSite = siteFor('usenet-crawler.com');
  assert.equal(info('demo', crawlerSite).emailLogin, true);
  const previousCalls = calls.length;
  assert.equal(
    (await collectAccount(crawlerSite, { username: 'nickname', password: 'fake' }, mock)).webError,
    true,
  );
  assert.equal(calls.length, previousCalls);
  const emailResult = await collectAccount(
    crawlerSite,
    { username: 'reader@example.invalid', password: 'fake' },
    mock,
  );
  assert.equal(emailResult.web.plan, 'VIP');
  assert.equal(new URLSearchParams(calls[previousCalls + 1].data).get('username'), 'reader@example.invalid');
  const sidebar =
    signed +
    '<div class="sb-profile-card"><div class="sb-user-info"><span class="sb-role-badge sb-role-lult">LULT</span></div></div><a href="/profile">Profile</a>';
  assert.deepEqual(webValues('nzbplanet.net', sidebar), { plan: 'LULT', lifetime: true });
  assert.deepEqual(webValues('nzbplanet.net', signed + '<p>Get LULT</p>'), {});
  for (const retry of [true, false]) {
    let gets = 0;
    const profile = await collectAccount(
      siteFor('api.nzbplanet.net'),
      { cookie: 'sid=fake' },
      {
        request: async (opts) => {
          assert.equal(opts.method, 'GET');
          assert.equal(opts.httpsAgent.proxy.hostname, 'proxy.invalid');
          if (gets > 0) assert.equal(opts.headers.Referer, 'https://nzbplanet.net/');
          if (++gets === 2)
            throw Object.assign(new Error('temporary'), {
              isAxiosError: true,
              response: { status: 503, headers: retry ? {} : { 'retry-after': '120' }, data: 'maintenance' },
            });
          return { data: gets === 1 ? sidebar : fields({ 'Grabs total': '51' }), headers: {}, status: 200 };
        },
      },
    );
    assert.equal(gets, retry ? 3 : 2);
    assert.equal(profile.web.lifetime, true);
    assert.equal(profile.web.totalGrabs, retry ? 51 : undefined);
    assert.equal(!!profile.partial, !retry);
    assert.equal(profile.profileStatus, retry ? undefined : 503);
    assert.equal(profile.profileIssue, retry ? undefined : 'unavailable');
  }
  for (const [code, reason] of [
    [503, 'verification'],
    [429, 'throttle'],
    [503, 'unavailable'],
  ]) {
    let calls = 0;
    const result = await collectAccount(
      crawlerSite,
      { cookie: 'sid=fake' },
      {
        request: async (opts) => {
          assert.equal(opts.method, 'GET');
          if (++calls === 1)
            return { status: 200, data: signed + '<a href="/profile">Profile</a>', headers: {} };
          assert.equal(opts.headers.Referer, 'https://www.usenet-crawler.com/');
          throw Object.assign(new Error('temporary'), {
            isAxiosError: true,
            response: {
              status: code,
              headers: reason === 'verification' ? { 'cf-mitigated': 'challenge' } : {},
              data: 'private-body',
            },
          });
        },
      },
    );
    assert.equal(calls, reason === 'unavailable' ? 3 : 2);
    assert.deepEqual(result.web, {});
    assert.equal(result.profileIssue, reason);
    assert.equal(result.profileStatus, code);
    assert.doesNotMatch(JSON.stringify(result), /private-body|sid=fake/);
  }
  removeSource(p, true);
  assert.equal(getJsonSetting('usenet.sync.p:1', null), null);
  assert.equal(getJsonSetting('usenet.account.p:1', null), null);
  assert.equal(sql('SELECT count(*) n FROM obs_search').get().n, 0);
  console.log('Usenet OK');
} finally {
  process.chdir(cwd);
  fs.rmSync(tmp, { recursive: true, force: true });
}
