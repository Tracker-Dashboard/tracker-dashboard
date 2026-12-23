import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-curl-'));
let server, session, sqlite;
try {
  process.chdir(tmp);
  const wrapper = path.join(tmp, 'curl-test');
  fs.writeFileSync(wrapper, '#!/bin/sh\nprintf "%s\\n" "$@" >> argv.txt\nexec curl "$@"\n', { mode: 0o700 });
  process.env.CURL_IMPERSONATE_BIN = wrapper;
  process.env.NO_PROXY = '127.0.0.1';
  const { getDb } = await import('../dist/db.js');
  const { CurlSession, curlImpersonateGet } = await import('../dist/curlImpersonate.js');
  sqlite = getDb();
  const data = JSON.stringify({ password: 'synthetic-secret "test" \\ test' });
  server = http.createServer(async (req, res) => {
    assert.equal(req.url, '/synthetic-secret');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      assert.equal(body, data);
      assert.equal(req.headers.authorization, 'Bearer synthetic-secret');
    } else assert.equal(req.headers.cookie, 'session=synthetic-secret');
    res.end('ok');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/synthetic-secret';
  session = new CurlSession('fixture');
  assert.equal((await session.request(url, {
    method: 'POST', data, headers: { Authorization: 'Bearer synthetic-secret' },
  }))?.status, 200);
  assert.equal((await curlImpersonateGet('fixture', url, { cookie: 'session=synthetic-secret' }))?.status, 200);
  const argv = fs.readFileSync('argv.txt', 'utf8');
  assert.match(argv, /--config/);
  assert.doesNotMatch(argv, /synthetic-secret/);
} finally {
  session?.dispose();
  sqlite?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  process.chdir(root);
  fs.rmSync(tmp, { recursive: true, force: true });
}
