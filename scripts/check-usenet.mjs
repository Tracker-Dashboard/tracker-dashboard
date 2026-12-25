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
  const { usenet, updateAccount } = await import('../dist/observe/usenet.js');
  migrate();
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
    assert.equal(r.settings.plan, 'Free');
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
  sql('DROP TABLE obs_search').run();
  migrate();
  assert.equal(usenet(7).rows[0].measured, 2);
  setJsonSetting('observe.options', { raw: 1, summary: 7 });
  purge(now + 2 * 86400000);
  assert.equal(usenet(7).rows[0].positive, 1);
  assert.equal(usenet(7).rows[0].confirmed, null);
  removeSource(p, true);
  assert.equal(getJsonSetting('usenet.account.p:1', null), null);
  assert.equal(sql('SELECT count(*) n FROM obs_search').get().n, 0);
  console.log('Usenet OK');
} finally {
  process.chdir(cwd);
  fs.rmSync(tmp, { recursive: true, force: true });
}
