import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const readTracker = id => JSON.parse(fs.readFileSync(new URL(`../config/trackers/${id}.json`, import.meta.url), 'utf8'));
const btn = readTracker('btn');
const hdbits = readTracker('hdbits');
const wihd = readTracker('wihd');
const originalCwd = process.cwd();
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'tracker-dashboard-btn-hdbits-wihd-'));

try {
  // Import only after isolating cwd, so the production extractor cannot open a real account database.
  process.chdir(temp);
  const { extractExtraFieldResponse } = await import('../dist/fetcher.js');
  const extract = (tracker, html) => Object.fromEntries(Object.entries(tracker.fetch.fields).map(([field, extractor]) => [
    field, extractExtraFieldResponse({ field, ...extractor }, html)?.value,
  ]));
  // Main field and extraFields of a secondary request, read from the same response.
  const extractExtra = (ef, html) => {
    const result = extractExtraFieldResponse(ef, html);
    return result ? { [result.field]: result.value, ...(result.extras ?? {}) } : {};
  };
  const empty = tracker => Object.fromEntries(Object.keys(tracker.fetch.fields).map(field => [field, undefined]));

  // Page structures verified on the live sites; every account value here is synthetic.

  // ── BroadcasTheNet: session cookie only, header of index.php, profile through user.php?id=N.
  assert.equal(btn.login.cookieOnly, true);
  assert.equal(btn.fetch.url, 'index.php');
  assert.equal(btn.dashboard.byteUnit, 'binary');
  const btnHeader = ({ user = 'synthetic-member', up = '547.76 GB', bonus = '9,790,135' } = {}) => `
    <div id="userinfo">
      <ul id="userinfo_username">
        <li><a href="user.php?id=12345" class="username">${user}</a></li>
        <li class="brackets"><a href="user.php?action=edit&amp;userid=12345">Edit</a></li>
      </ul>
      <ul id="userinfo_stats">
        <li>Up: <span class="stat">${up}</span></li>
        <li>H&amp;Rs: <a href="snatchlist.php?id=12345&amp;hnr=1" >0</a></li>
        <li>Bonus: <a href="bonus.php"><span id="pointsStats">${bonus}</span></a></li>
        <li>Lumens: <a href="store.php"><span id="toplumens">300</span></a></li>
      </ul>
    </div>`;
  // BTN prints "GB" for powers of 1024 (a 48,934,948,543-byte season is shown as 45.57 GB).
  assert.deepEqual(extract(btn, btnHeader()), {
    username: 'synthetic-member',
    uploadedBytes: Math.round(547.76 * 1024 ** 3),
    seedBonus: '9,790,135',
  });
  assert.equal(extract(btn, btnHeader({ up: '1.23 TB' })).uploadedBytes, Math.round(1.23 * 1024 ** 4));
  assert.equal(extract(btn, btnHeader({ up: '0 B' })).uploadedBytes, 0);
  assert.equal(extract(btn, btnHeader({ up: '' })).uploadedBytes, undefined, 'An empty upload must stay unavailable');
  assert.equal(extract(btn, btnHeader({ bonus: '' })).seedBonus, undefined, 'An empty bonus must not read the lumens');

  const btnProfile = btn.fetch.extraFetch;
  assert.equal(btnProfile.url, 'user.php?id={{id}}');
  assert.equal(new RegExp(btnProfile.idExtract.regex, 's').exec(btnHeader())?.groups?.value, '12345');
  const btnStats = ({ downloaded = '12.34 GB', seeding = '1,234' } = {}) => `
    <div class="box">
      <div class="head colhead_dark">Stats</div>
      <ul class="stats nobullet">
        <li>Joined: 2 years ago</li>
        <li>Uploaded: 547.76 GB</li>
        <li>Downloaded: ${downloaded}</li>
        <li>Seeding: ${seeding} [<a href="torrents.php?type=seeding&amp;userid=12345">View</a>]</li>
      </ul>
    </div>`;
  assert.deepEqual(extractExtra(btnProfile, btnStats()), {
    downloadedBytes: Math.round(12.34 * 1024 ** 3),
    seeding: 1234,
  });
  assert.equal(extractExtraFieldResponse(btnProfile, btnStats())?.byteUnit, 'binary');
  assert.deepEqual(extractExtra(btnProfile, btnStats({ downloaded: '0 B', seeding: '0' })), { downloadedBytes: 0, seeding: 0 });
  assert.deepEqual(extractExtra(btnProfile, btnStats({ downloaded: '' })), { seeding: 1234 });

  // ── HDBits: session cookie only, header block of the home page.
  assert.equal(hdbits.name, 'HDBits');
  assert.equal(hdbits.login.cookieOnly, true);
  assert.equal(hdbits.fetch.url, '/');
  assert.equal(hdbits.dashboard.byteUnit, 'binary');
  const hdbHeader = ({ user = 'synthetic-member', up = '262.00 GiB', down = '0.00 kiB', bonus = '267,800', pm = '' } = {}) => `
    <div class="curuser-stats">
      <b><a href="/userdetails.php?id=12345">${user}</a></b>&nbsp;&nbsp;
      <a href="/my.php">Profile</a>&nbsp;&nbsp;&nbsp;
      <a href="/logout.php">Logout</a>
    </div>
    <div class="curuser-stats">
      ${pm}
    </div>
    <div class="curuser-stats">
      <font color="#1900D1">Ratio:</font> ---&nbsp;&nbsp;
      <font color="green">UL:</font> ${up}&nbsp;&nbsp;
      <font color="darkred">DL:</font> ${down}&nbsp;&nbsp;&nbsp;&nbsp;
      <font color="darkred">Bonus:</font> <a href="/bonus">${bonus}</a>&nbsp;&nbsp;
    </div>`;
  const pm = count => `<a href="/inbox.php" class="alert-box alert-box--pm"><div class="inboxnew" alt="inbox (new messages)"></div> ${count} new message</a>`;
  assert.deepEqual(extract(hdbits, hdbHeader()), {
    username: 'synthetic-member',
    uploadedBytes: 262 * 1024 ** 3,
    downloadedBytes: 0,
    seedBonus: '267,800',
    unreadMessages: undefined,
  });
  assert.equal(extract(hdbits, hdbHeader({ pm: pm(3) })).unreadMessages, 3);
  // Lower-case "kiB" is how HDBits prints small amounts.
  assert.equal(extract(hdbits, hdbHeader({ down: '512.00 kiB' })).downloadedBytes, 512 * 1024);
  assert.equal(extract(hdbits, hdbHeader({ up: '1.50 TiB' })).uploadedBytes, Math.round(1.5 * 1024 ** 4));
  assert.equal(extract(hdbits, hdbHeader({ up: '' })).uploadedBytes, undefined, 'An empty upload must not read the download');

  // ── World-in-HD: login form with CSRF token, public profile of the account.
  assert.equal(wihd.id, 'wihd');
  assert.equal(wihd.fetch.url, '/profile/{{username}}');
  assert.equal(wihd.login.body._token, '{{_csrf}}');
  assert.equal(wihd.dashboard.byteUnit, 'binary');
  assert.equal(
    new RegExp(wihd.login.preStep.extract._csrf.regex).exec('<input type="hidden" name="_token" value="synthetic-csrf" autocomplete="off">')?.groups?.value,
    'synthetic-csrf',
  );
  const wihdStat = (value, label) => `
    <div class="text-center">
      <div class="text-2xl font-bold text-white truncate" title="${value}">${value}</div>
      <div class="text-sm text-gray-400 mt-1 truncate">${label}</div>
    </div>`;
  const wihdProfile = ({ up = '56.38 GB', down = '1 GB', ratio = '56.38', theias = '60,964', seeding = '3', klass = 'Upscale', messages = '6' } = {}) => `
    <a href="/messages"><span>Messages</span> <span class="badge">${messages}</span></a>
    <div class="grid">${wihdStat(up, 'Uploaded')}${wihdStat(down, 'Downloaded')}${wihdStat(ratio, 'Ratio')}${wihdStat(theias, 'Theias')}</div>
    <div class="flex"><span class="text-gray-400">En seed</span> <span class="text-green-400 font-medium">${seeding}</span></div>
    <div class="text-gray-400">Classe</div>
    <div>
      <span class="px-2 py-1 rounded" style="color: #fff">${klass}</span>
    </div>`;
  // World-in-HD prints "GB" for powers of 1024 (a 12,792,658,214-byte file is shown as 11.91 GB).
  assert.deepEqual(extract(wihd, wihdProfile()), {
    uploadedBytes: Math.round(56.38 * 1024 ** 3),
    downloadedBytes: 1024 ** 3,
    ratio: 56.38,
    seedBonus: '60,964',
    seeding: 3,
    memberClass: 'Upscale',
    unreadMessages: 6,
  });
  assert.equal(extract(wihd, wihdProfile({ up: '11.91 GB' })).uploadedBytes, Math.round(11.91 * 1024 ** 3));
  assert.equal(extract(wihd, wihdProfile({ up: '' })).uploadedBytes, undefined, 'An empty upload must not read the download');

  // Without the account blocks (login page served instead), nothing is read.
  const loginPage = '<form method="POST" action="https://world-in-hd.org/login"><input type="password" name="password"></form>';
  for (const tracker of [btn, hdbits, wihd]) {
    assert.deepEqual(extract(tracker, loginPage), empty(tracker), `${tracker.id}: login page must not yield values`);
  }
  assert.equal(new RegExp(btn.fetch.extraFetch.idExtract.regex, 's').exec(loginPage), null);

  console.log('BTN, HDBits, World-in-HD OK: account proof, binary sizes printed as GB/GiB, BTN profile through user.php?id, empty values stay unavailable.');
} finally {
  process.chdir(originalCwd);
  fs.rmSync(temp, { recursive: true, force: true });
}
