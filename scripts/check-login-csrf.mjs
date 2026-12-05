import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const definitions = ['yggreborn', 'zxx'].map(id => JSON.parse(fs.readFileSync(`config/trackers/${id}.json`, 'utf8')));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-dashboard-csrf-'));
let server;
let database;
try {
  process.chdir(temp);
  const db = await import('../dist/db.js');
  const { fetchTracker } = await import('../dist/fetcher.js');
  database = db.getDb();
  db.setJsonSetting('fast_fetch', false);
  let posts = 0;
  server = http.createServer(async (req, res) => {
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const fields = new URLSearchParams(body);
      const field = req.url.startsWith('/connexion') ? 'csrfmiddlewaretoken' : 'csrf_token';
      assert.equal(fields.get(field), 'synthetic-token');
      assert.match(req.headers.cookie ?? '', /fixture-session=synthetic/);
      assert.equal(fields.get('password'), 'synthetic-password');
      posts++;
      res.writeHead(302, { Location: '/fixture-stats' });
      return res.end();
    }
    if (req.url === '/fixture-stats') return res.end('Fixture uploaded: 12 GB');
    const field = req.url.startsWith('/connexion') ? 'csrfmiddlewaretoken' : 'csrf_token';
    res.setHeader('Set-Cookie', 'fixture-session=synthetic; Path=/; HttpOnly');
    res.end(`<form method="post"><input type="hidden" name="${field}" value="synthetic-token"></form>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  for (const definition of definitions) {
    const tracker = { ...definition, baseUrl: `http://127.0.0.1:${server.address().port}`, fetch: {
      url: '/fixture-stats', responseType: 'html', fields: {
        uploadedBytes: { regex: 'Fixture uploaded: (?<value>[^<]+)', transform: 'bytes' },
      },
    } };
    const stat = await fetchTracker(tracker, { username: 'synthetic-member', password: 'synthetic-password' });
    assert.equal(stat.status, 'ok', stat.error);
    assert.equal(stat.fields.uploadedBytes, 12_000_000_000);
  }
  assert.equal(posts, 2);
  console.log('YGGReborn/ZXX: hidden CSRF fields and session cookies reach the login POST.');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  database?.close();
  process.chdir(root);
  fs.rmSync(temp, { recursive: true, force: true });
}
