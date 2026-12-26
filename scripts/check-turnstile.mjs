import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { observeTurnstile } from '../dist/turnstileDiagnostics.js';

const page = new EventEmitter();
const script = 'https://challenges.cloudflare.com/turnstile/v0/api.js?key=PRIVATE';
const frame = 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/PRIVATE';
const request = (url, type, errorText = 'PRIVATE') => ({
  url: () => url, resourceType: () => type, failure: () => ({ errorText }),
});
const http = status => page.emit('response', { request: () => request(script, 'script'), status: () => status });
const warn = text => page.emit('console', { type: () => 'warning', text: () => text });
const error = code => `[Cloudflare Turnstile] Error: ${code}. PRIVATE`;
const observer = observeTurnstile(page);
http(401);
http(200);
page.emit('requestfailed', request(script, 'script', 'net::ERR_ABORTED'));
page.emit('requestfailed', request(script.replace('.com/', '.com.invalid/'), 'script'));
page.emit('requestfailed', request(frame, 'fetch'));
warn('Other error: 110200');
warn(error('123456'));
warn(error('6001234'));
assert.match(observer.message(), /Cause inconnue/);
http(503);
assert.match(observer.message(), /HTTP 503/);
page.emit('requestfailed', request(frame, 'document'));
assert.match(observer.message(), /cadre/);
page.emit('requestfailed', request(script, 'script'));
assert.match(observer.message(), /script/);
assert.doesNotMatch(observer.message(), /PRIVATE/);
page.emit('pageerror', new Error(error('200500')));
http(502);
assert.match(observer.message(), /200500.*cadre/);
for (const [code, detail] of [
  ['110100', 'Clé'], ['110110', 'Clé'], ['110200', 'Domaine'], ['110600', 'validation'],
  ['110620', 'interaction'], ['200100', 'cache'], ['300012', 'refusée'], ['600010', 'refusée'],
]) {
  warn(error(code));
  assert.match(observer.message(), new RegExp(code + '.*' + detail));
  assert.doesNotMatch(observer.message(), /PRIVATE/);
}
observer.stop();
assert.deepEqual(page.eventNames(), []);
const next = observeTurnstile(page);
assert.match(next.message(), /Cause inconnue/);
next.stop();
console.log('Turnstile OK : codes, réseau, confidentialité et isolation des formulaires.');

const executablePath = [chromium.executablePath(), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
if (!executablePath) {
  console.log('Turnstile : test navigateur ignoré, Chromium absent.');
} else {
  const original = process.cwd();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-turnstile-'));
  const launch = chromium.launchPersistentContext;
  let submissions = 0;
  chromium.launchPersistentContext = async function (dir, options) {
    const context = await launch.call(this, dir, { ...options, executablePath, serviceWorkers: 'block' });
    let signedIn = false;
    await context.route('**/*', route => {
      const req = route.request();
      if (req.method() === 'POST') {
        submissions++;
        signedIn = true;
      }
      if (signedIn) return route.fulfill({ contentType: 'text/html', body: 'Account statistics' });
      if (req.url() === script) return route.abort('failed');
      if (!req.url().startsWith('https://fixture.invalid/')) return route.abort();
      const mode = new URL(req.url()).pathname;
      const widget = mode === '/plain' ? '' : `
        <div class="cf-turnstile" hidden>
          <input type="hidden" name="cf-turnstile-response" value="${mode === '/ready' ? 'fixture' : ''}">
        </div>
        <script src="${script}"></script>
        ${mode === '/code' ? `<script>console.warn("${error('110200')}")</script>` : ''}`;
      return route.fulfill({ contentType: 'text/html', body: `
        <form method="post" action="/account"><input type="password" name="password">
        ${widget}<button type="submit">OK</button></form>` });
    });
    return context;
  };
  process.chdir(temp);
  try {
    const { fetchWithBrowser } = await import('../dist/browserFetcher.js');
    const visit = id => fetchWithBrowser({
      id, baseUrl: 'https://fixture.invalid', fetch: { url: '/' },
      login: { url: '/' + id, body: { password: '{{password}}' }, failurePatterns: ['type="password"'] },
    }, { username: 'test', password: 'PRIVATE' }, { engine: 'chromium', proxy: null });
    for (const [id, expected] of [['code', /110200.*Domaine/], ['network', /chargement du script/]]) {
      await assert.rejects(visit(id), err => {
        assert.match(err.message, expected);
        assert.doesNotMatch(err.message, /PRIVATE|dump|https:/);
        return true;
      });
    }
    assert.equal(submissions, 0);
    assert.equal(fs.existsSync('config/debug'), false);
    for (const id of ['plain', 'ready']) {
      assert.match((await visit(id)).html, /Account statistics/);
    }
    assert.equal(submissions, 2);
    console.log('Turnstile Chromium OK : code, réseau, formulaire sans widget et validation réussie.');
  } finally {
    chromium.launchPersistentContext = launch;
    process.chdir(original);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
