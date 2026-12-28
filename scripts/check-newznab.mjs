import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import axios from 'axios';

const cwd = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-bridge-'));
const adapter = axios.defaults.adapter;
let server;
try {
  process.chdir(dir);
  const { migrate } = await import('../dist/observe/store.js');
  const { setJsonSetting, getJsonSetting } = await import('../dist/db.js');
  const { seal } = await import('../dist/observe/transport.js');
  const { bridgeAction, installNewznab, validateNZB } = await import('../dist/observe/newznab.js');
  const { forgetAccount } = await import('../dist/observe/usenetAccounts.js');
  const { config, nextSearch } = await import('../dist/observe/newznabStore.js');
  migrate();
  const key = 'web:nzbking', provider = 'nzbking', id = 'a'.repeat(24);
  const state = {
    site: 'www.nzbking.com', auto: true, web: { plan: 'Free' },
    secret: seal(JSON.stringify({ cookie: '__Host-nzbking=demo' })),
  };
  setJsonSetting('usenet.added', [provider]);
  setJsonSetting('usenet.sync.' + key, state);
  setJsonSetting('proxy', { enabled: true, type: 'http', host: 'proxy.invalid', port: '8888' });
  let calls = 0, grabs = 0;
  const nzb = '<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"><file><segments><segment>part</segment></segments></file></nzb>';
  for (const invalid of ['<html/>', '<nzb/>', '<nzb><segment>fake</segment></nzb>', '<!ENTITY x "x">' + nzb, nzb + '<x/>'])
    assert.throws(() => validateNZB(Buffer.from(invalid)));
  axios.defaults.adapter = async opts => {
    const url = new URL(opts.url);
    assert.equal(url.origin, 'https://www.nzbking.com');
    assert.equal(opts.proxy, false);
    assert.equal(opts.httpsAgent.proxy.hostname, 'proxy.invalid');
    assert.equal(opts.maxRedirects, 0);
    if (url.pathname === '/rss/search/') {
      calls++;
      assert.equal(url.searchParams.get('key'), 'feed_example');
      assert.equal(opts.headers.Cookie, undefined);
      return { status: 200, headers: {}, data: Buffer.from(`<rss><channel>
        <item><title>"Ubuntu &amp; Linux.iso.par2" yEnc</title><link>https://www.nzbking.com/nzb:${id}/</link>
        <pubDate>Sat, 28 Nov 2026 21:11:56 GMT</pubDate></item>
        <item><title>Ubuntu</title><link>https://other.invalid/nzb:${id}/</link></item></channel></rss>`) };
    }
    assert.equal(opts.headers.Cookie, '__Host-nzbking=demo');
    if (url.pathname === '/account/') return { status: 200, headers: {}, data:
      'Last authenticated activity today. Daily usage is 1 of 200 weighted units. Short-term usage is 1 of 30 weighted units. Daily allowance remaining: 199 weighted units. Short-term allowance remaining: 29 weighted units.' };
    assert.equal(url.pathname, '/nzb:' + id + '/');
    grabs++;
    await new Promise(resolve => setTimeout(resolve, 30));
    return { status: 200, headers: {}, data: Buffer.from(nzb) };
  };
  let configured = true;
  const app = express();
  installNewznab(app, () => configured);
  server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const action = (operation, extra) => bridgeAction({ key, provider, operation, origin, ...extra });
  assert.equal(action('status').enabled, false);
  assert.throws(() => action('save', { feed: 'feed_example', origin: 'https://u:p@site.invalid' }));
  const c = action('save', { feed: 'feed_example' });
  assert.notEqual(c.prowlarr, c.remix);
  assert(!JSON.stringify(config(provider)).includes('feed_example'));
  assert.equal(action('status').prowlarr, undefined);
  assert.equal(action('show').remix, c.remix);
  assert.throws(() => action('show', { key: 'web:other' }));
  const api = (q, token = c.prowlarr) => fetch(c.url + '/api?apikey=' + token + '&' + q);
  assert.equal((await api('t=caps', 'wrong')).status, 401);
  assert.equal((await api('t=caps')).status, 200);
  assert.equal(calls, 0);
  const rss = await (await api('t=search&q=ubuntu')).text();
  assert.match(rss, /Ubuntu &amp; Linux.iso/);
  assert(![c.prowlarr, c.remix, 'feed_example', '__Host-', 'other.invalid'].some(t => rss.includes(t)));
  const link = rss.match(/<enclosure url="([^"]+)"/)[1];
  assert(link.startsWith(c.url + '/nzb/'));
  assert.equal((await api('t=search&q=Ubuntu', c.remix)).status, 200);
  assert.equal((await api('t=search&q=test&limit=1')).status, 200);
  assert.equal((await api('t=search&q=another')).status, 429);
  assert.equal(calls, 1);
  assert.equal((await fetch(link.replace(id, 'b'.repeat(24)))).status, 403);
  assert.equal((await api('t=get&id=' + 'b'.repeat(24))).status, 404);
  assert.equal(grabs, 0);
  const bodies = await Promise.all([fetch(link), api('t=get&id=' + id, c.remix)].map(async r => (await r).text()));
  assert.deepEqual(bodies, [nzb, nzb]);
  assert.equal(await (await fetch(link)).text(), nzb);
  assert.equal(grabs, 1);
  configured = false;
  assert.equal((await fetch(link)).status, 401);
  configured = true;
  setJsonSetting('usenet.sync.' + key, { ...getJsonSetting('usenet.sync.' + key, null), auto: false });
  assert.equal((await fetch(link)).status, 503);
  setJsonSetting('usenet.sync.' + key, state);
  action('rotate');
  assert.equal((await fetch(link)).status, 403);
  assert.equal((await api('t=caps')).status, 401);
  action('disable');
  assert.equal((await fetch(link)).status, 404);
  action('save', { feed: 'feed_example' });
  assert(nextSearch(provider) > Date.now());
  forgetAccount(key);
  assert.equal(config(provider), null);
  console.log('Newznab OK');
} finally {
  axios.defaults.adapter = adapter;
  server?.close();
  process.chdir(cwd);
  fs.rmSync(dir, { recursive: true, force: true });
}
