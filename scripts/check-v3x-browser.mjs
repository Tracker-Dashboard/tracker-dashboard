import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const tracker = JSON.parse(fs.readFileSync(new URL('../config/trackers/v3x.json', import.meta.url), 'utf8'));
const original = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-v3x-'));
const launch = chromium.launchPersistentContext;
const executablePath = [chromium.executablePath(), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
let authenticated = false;
let posts = 0;
let activityVisits = 0;
const form = '<input name="login"><input name="password"><button type="submit">Login</button>';
const activity = 'Upload Download Buffer Ratio Temps de seed Points / h <span>Points</span><b>42</b>'
  + '<button>Seeds en cours <span class="rounded-full">1</span></button>';

// Tout le trafic du profil temporaire est intercepté avant la première navigation.
chromium.launchPersistentContext = async function (dir, options) {
  const context = await launch.call(this, dir, { ...options, executablePath, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const req = route.request();
    const html = body => route.fulfill({ contentType: 'text/html', body });
    switch (req.url()) {
      case 'https://v3x.club/activity':
        activityVisits++;
        return html(authenticated ? activity : '<script>setTimeout(() => location.replace("/login"), 350)</script>');
      case 'https://v3x.club/login':
        return html(form);
      case 'https://api.v3x.club/auth/login': {
        const headers = {
          'Access-Control-Allow-Origin': 'https://v3x.club',
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Headers': 'content-type',
          'Access-Control-Allow-Methods': 'POST',
        };
        if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
        if (req.method() !== 'POST') return route.abort();
        posts++;
        authenticated = true;
        return route.fulfill({ headers, json: { id: 1 } });
      }
      case 'https://api.v3x.club/auth/me':
        return route.fulfill({ json: { id: 1 } });
      default:
        return route.abort();
    }
  });
  return context;
};

process.chdir(temp);
try {
  const { fetchWithBrowser, closeBrowserSessions } = await import('../dist/browserFetcher.js');
  const options = { engine: 'chromium', proxy: null };
  try {
    for (const scenario of ['redirection tardive', 'session valide']) {
      const before = activityVisits;
      const result = await fetchWithBrowser(tracker, { username: 'test', password: 'fixture' }, options);
      assert.equal(result.authConfirmed, true, scenario);
      assert.equal(result.url, 'https://v3x.club/activity', scenario);
      assert.equal(posts, 1, scenario);
      assert.equal(activityVisits - before, scenario === 'session valide' ? 1 : 2, scenario);
    }
    authenticated = false;
    await assert.rejects(fetchWithBrowser(tracker, { username: '', password: '' },
      { ...options, cookie: 'v3x_sid=expired' }), /Cookie de session refusé/);
    assert.equal(posts, 1);
    console.log('V3X Chromium OK : redirection tardive, session valide, cookie expiré.');
  } finally {
    await closeBrowserSessions();
  }
} finally {
  chromium.launchPersistentContext = launch;
  process.chdir(original);
  fs.rmSync(temp, { recursive: true, force: true });
}
