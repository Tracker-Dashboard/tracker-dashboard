import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const tracker = JSON.parse(fs.readFileSync('config/trackers/pepetorrent.json', 'utf8'));
assert.equal(tracker.enabled, false);
assert.equal(tracker.ratioless, true);
const html = fs.readFileSync('public/index.html', 'utf8');
const grid = vm.runInNewContext(html.slice(html.indexOf('  function portalGrid('), html.indexOf('  function renderCard(')) + '\nportalGrid', {
  hasStatValue: v => v !== null && v !== undefined && v !== '',
  formatPoints: String,
  statCell: (label, value) => label + '=' + (Array.isArray(value) ? value.join(' ') : value) + ';',
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-portal-'));
let server, sqlite;
try {
  process.chdir(tmp);
  const db = await import('../dist/db.js');
  const { fetchTracker, fetchApiStats } = await import('../dist/fetcher.js');
  sqlite = db.getDb();
  db.setJsonSetting('fast_fetch', false);
  let bulk = false;
  let expired = false;
  let logins = 0;
  let apiCalls = 0;
  const member = { points: 0, rank: null };
  server = http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/me') {
      assert.equal(req.method, 'GET');
      assert.equal(req.headers.authorization, 'Bearer fixture');
      assert.equal(req.headers.cookie, undefined);
      apiCalls++;
      return res.end(JSON.stringify({ points: 15, rank: 2, bulk, quotas: bulk ? null : {
        requests: { remaining: 0, limit: 6000 }, downloads: { remaining: 42, limit: 5000 },
      } }));
    }
    assert.equal(req.headers.authorization, undefined);
    if (req.url === '/api/web/login') {
      assert.equal(req.method, 'POST');
      let body = '';
      for await (const chunk of req) body += chunk;
      assert.deepEqual(JSON.parse(body), { login: 'demo', password: 'synthetic' });
      logins++;
      expired = false;
      res.setHeader('Set-Cookie', 'session=demo; Path=/; HttpOnly');
      return res.end(JSON.stringify({ member }));
    }
    assert.equal(req.url, '/api/web/session');
    assert.match(req.headers.cookie ?? '', /session=demo/);
    res.end(JSON.stringify({ member: expired ? null : member }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  tracker.baseUrl = 'http://127.0.0.1:' + server.address().port;
  const creds = { username: 'demo', password: 'synthetic' };
  const web = await fetchTracker(tracker, creds);
  assert.equal(web.status, 'ok', web.error);
  assert.equal(web.fields.points, 0);
  assert.match(grid(web.fields), /Classement=-;/);
  assert.equal(apiCalls, 0);
  db.setTrackerApiKey(tracker.id, 'fixture');
  db.setTrackerStatSource(tracker.id, 'api');
  expired = true;
  const both = await fetchTracker(tracker, creds);
  assert.equal(logins, 2);
  assert.equal(both.loginError, undefined);
  assert.equal(both.apiStatus, 'ok');
  assert.equal(both.fields.points, 15);
  assert.equal(both.fields.portalRank, 2);
  assert.match(grid(both.fields), /0 \/ 6000.*42 \/ 5000/);
  bulk = true;
  const unlimited = await fetchApiStats(tracker, 'fixture');
  assert.equal(unlimited.ok, true);
  assert.match(grid(unlimited.fields), /∞.*∞/);
  console.log('PepeTorrent OK : connexion, session, API et quotas.');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  sqlite?.close();
  process.chdir(root);
  fs.rmSync(tmp, { recursive: true, force: true });
}
