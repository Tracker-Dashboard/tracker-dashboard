import { bridgeSites } from './newznabCatalog.js';
import { revoke } from './newznabStore.js';
import { collectKing } from './nzbking.js';
import { createHash, randomUUID } from 'node:crypto';
import { jsonReadings, type JsonProfile } from './usenetJson.js';
import type { Layout, Reading } from './rendered.js';
import { collectReadings } from '../browserBackend.js';
import { webValues, type ProfileStats as Values } from './usenetProfile.js';
export { webValues } from './usenetProfile.js';
import axios from 'axios';
import { load } from 'cheerio';
import { SaxesParser } from 'saxes';
import { CookieJar } from 'tough-cookie';
import { getJsonSetting, setJsonSetting } from '../db.js';
import { ensureProxyReady, buildProxyConfig, loadProxySettings } from '../proxy.js';
import { digest, open, seal, requireValid } from './transport.js';

export type Site = {
  installationId?: string;
  name?: string;
  host: string;
  api?: string;
  login?: string;
  account?: string;
  marker?: string;
  sessionOnly?: boolean;
  nzbking?: boolean;
  emailLogin?: boolean;
  apiOnly?: boolean;
  accessOnly?: boolean;
  layout?: Layout;
  json?: JsonProfile;
  alias?: string;
};
const sites = new Map<string, Site>([
  ['tabula-rasa.pw', { name: 'Tabula Rasa', host: 'www.tabula-rasa.pw', apiOnly: true, api: '/api/v1/api' }],
  ['nzbfinder.ws', { name: 'NZBFinder', host: 'nzbfinder.ws', api: '/api' }],
  [
    'usenet-crawler.com',
    {
      name: 'Usenet Crawler',
      host: 'www.usenet-crawler.com',
      emailLogin: true,
      api: '/api',
      login: '/login',
    },
  ],
  ['api.nzbplanet.net', { name: 'NZBPlanet', host: 'nzbplanet.net', login: '/login' }],
  ['api.althub.co.za', { name: 'altHUB', host: 'althub.co.za' }],
  ['nzbking.com', { name: 'NZBKing', host: 'www.nzbking.com', nzbking: true, login: '/signin.html' }],
  ['triboo.top', { name: 'Triboo', host: 'triboo.top', account: '/telechargements.php', sessionOnly: true }],
]);
export const integrated = [...sites].map(([host, site]) => ({
  host,
  name: site.name!,
  id: site.name!.toLowerCase().replace(/ /g, '-'),
}));
export function siteFor(
  host: string,
  local?: {
    installationId?: string;
    alias?: string;
    layout?: Layout;
    json?: JsonProfile;
    newznab?: string;
    marker?: string;
    host: string;
    login?: string;
    account?: string;
  },
): Site | undefined {
  const standard = sites.get(host === 'www.nzbking.com' ? 'nzbking.com' : host);
  if (standard) return local?.alias ? { ...standard, alias: local.alias } : standard;
  if (!local || host !== local.host.toLowerCase() || !/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(host)) return;
  if (local.newznab) {
    return {
      host, alias: local.alias, api: local.newznab, apiOnly: true, accessOnly: true,
      installationId: createHash('sha256').update(JSON.stringify(['newznab', local.installationId, local.newznab])).digest('hex'),
    };
  }
  return {
    host,
    // Never carry a stored session between HTML and JSON or across API definition changes.
    installationId: local.json
      ? createHash('sha256').update(JSON.stringify([local.installationId, local.json])).digest('hex')
      : local.installationId,
    json: local.json,
    alias: local.alias,
    layout: local.layout,
    marker: local.marker,
    login: local.login,
    account: local.account,
  };
}

// A valid search can have zero results. An HTTP 200 alone also covers Newznab errors.
function verifySearch(xml: string) {
  // Parse the entire document strictly, without collecting titles, links or other item data.
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0, channels = 0, responses = 0, inChannel = false;
  parser.on('doctype', () => { throw Error('Unexpected XML declaration'); });
  parser.on('opentag', (tag) => {
    requireValid(++depth <= 64 && tag.local.toLowerCase() !== 'error');
    if (depth === 1) {
      requireValid(tag.name === 'rss' && !tag.uri && tag.attributes.version?.value === '2.0');
    } else if (depth === 2) {
      inChannel = tag.name === 'channel' && !tag.uri;
      if (inChannel) channels++;
    } else if (depth === 3 && inChannel && tag.local === 'response') {
      requireValid(/^https?:\/\/(?:www\.)?newznab\.com\/DTD\/2010\/feeds\/attributes\/?$/.test(tag.uri));
      requireValid(tag.attributes.offset?.value === '0' && /^\d+$/.test(tag.attributes.total?.value ?? ''));
      responses++;
    }
  });
  parser.on('closetag', () => { depth--; });
  parser.write(xml).close();
  requireValid(channels === 1 && responses === 1);
  return { verified: true } as const;
}

export function apiValues(xml: string): Values {
  const $ = load(xml, { xml: true });
  const node = $('rss channel')
    .children()
    .filter((_, e) => /^(?:\w+:)?apilimits$/i.test(e.name));
  requireValid(node.length === 1 && !$('error').length);
  const out: Values = {};
  for (const [prefix, total, left] of [
    ['api', 'queries', 'queryLeft'],
    ['grab', 'grabs', 'grabLeft'],
  ] as const) {
    const max = node.attr(prefix + 'max') || '',
      current = node.attr(prefix + 'current') || '';
    if (/^\d{1,9}$/.test(max) && /^\d{1,9}$/.test(current) && Number(max) > 0) {
      out[total] = Number(max);
      out[left] = Math.max(0, Number(max) - Number(current));
    }
  }
  requireValid(Object.keys(out).length);
  return out;
}

type Login = { username?: string; password?: string; cookie?: string; apiKey?: string };
type State = {
  installationId?: string;
  site: string;
  secret: string;
  auto: boolean;
  at?: number;
  failedAt?: number;
  api?: Values & { verified?: true };
  web?: Values;
  apiError?: boolean;
  webError?: boolean;
  readings?: Reading[];
  partial?: boolean;
  profileStatus?: number;
  profileIssue?: 'verification' | 'throttle' | 'unavailable' | 'unrecognized';
};
const storage = (key: string) => 'usenet.sync.' + key;
function state(key: string, site: Site) {
  const v = getJsonSetting<State | null>(storage(key), null);
  return v?.site === site.host && v.installationId === site.installationId ? v : null;
}
export function accountTarget(site: Site) {
  if (site.installationId) return digest(site.host + ':' + site.installationId);
  return site.alias ? digest(site.host) : site.host;
}
export function info(key: string, site: Site) {
  const s = state(key, site);
  return {
    host: site.alias ?? site.host,
    target: accountTarget(site),
    form: !!site.login,
    nzbking: site.nzbking,
    bridge: !site.installationId && bridgeSites.find(p => siteFor(p.host)?.host === site.host)?.id,
    emailLogin: !!site.emailLogin,
    apiSupported: !!site.api,
    apiKeySaved: !!site.api && !!(s?.api || s?.apiError),
    sessionOnly: !!site.sessionOnly,
    configured: !!s,
    auto: s?.auto,
    at: s?.at,
    failedAt: s?.failedAt,
    readings: s?.readings,
    api: s?.api,
    web: s?.web,
    apiError: s?.apiError,
    webError: s?.webError,
    apiOnly: site.apiOnly,
    accessOnly: site.accessOnly,
    rendered: !!site.layout,
    json: !!site.json,
    partial: s?.partial,
    profileStatus: s?.profileStatus,
    profileIssue: s?.profileIssue,
  };
}
const busy = new Set<string>();
// A test is short-lived and scoped to one account and connector. Only the opaque
// reference goes to the browser. The tested session stays encrypted on the server.
const tests = new Map<string, {
  token: string;
  expires: number;
  connector: string;
  previous: string;
  candidate: State;
}>();
const testLifetime = 5 * 60_000;

function parseLogin(site: Site, input: Login) {
  requireValid(input && typeof input === 'object' && !Array.isArray(input));
  const login: Login = {};
  for (const k of ['username', 'password', 'cookie', 'apiKey'] as const) {
    const v = input[k];
    if (v === undefined || v === '') continue;
    requireValid(typeof v === 'string' && v.length <= (k === 'cookie' ? 8192 : 512) && !/[\r\n\0]/.test(v));
    const value = k === 'password' ? v : v.trim();
    if (value) login[k] = value;
  }
  if (site.apiOnly) requireValid(login.apiKey && !login.cookie && !login.username && !login.password);
  if (site.layout || site.json) requireValid(login.cookie && !login.apiKey && !login.username && !login.password);
  requireValid(!login.apiKey || site.api);
  requireValid((!login.username && !login.password) || (site.login && login.username && login.password));
  if (site.host === 'triboo.top') requireValid(/^PHPSESSID=[a-zA-Z0-9,-]+$/.test(login.cookie || ''));
  requireValid(login.apiKey || login.cookie || login.username);
  // A cookie must never validate an incorrect password, or vice versa.
  requireValid(!login.cookie || !login.username);
  return login;
}

export async function testAccount(key: string, site: Site, input: Login) {
  requireValid(!busy.has(key) && busy.size < 2);
  tests.delete(key);
  const login = parseLogin(site, input);
  const previous = state(key, site);
  const saved: Login = previous ? JSON.parse(open(previous.secret)) : {};
  const web = !!(login.username || login.cookie);
  busy.add(key);
  try {
    // Only contact the services explicitly supplied for this test. In particular,
    // a web login must not spend API quota or fall back to a stored session.
    const snapshot = await collectAccount(site, login);
    requireValid(!snapshot.webError && !snapshot.apiError);
    requireValid(!web || snapshot.web || snapshot.readings);
    requireValid(!login.apiKey || snapshot.api);
    if (login.username) delete saved.cookie;
    if (site.nzbking && input.cookie) {
      delete saved.username;
      delete saved.password;
    }
    const candidate: State = {
      site: site.host,
      installationId: site.installationId,
      secret: seal(JSON.stringify({ ...saved, ...login })),
      auto: previous?.auto ?? false,
      at: Date.now(),
      ...(!login.apiKey && previous && { api: previous.api, apiError: previous.apiError }),
      ...(!web && previous && {
        web: previous.web, readings: previous.readings, webError: previous.webError,
        partial: previous.partial, profileStatus: previous.profileStatus, profileIssue: previous.profileIssue,
      }),
      ...snapshot,
    };
    const token = randomUUID();
    tests.set(key, {
      token, expires: Date.now() + testLifetime, connector: JSON.stringify(site),
      previous: JSON.stringify(previous), candidate,
    });
    setTimeout(() => {
      if (tests.get(key)?.token === token) tests.delete(key);
    }, testLifetime).unref();
    return { token, expiresIn: testLifetime };
  } finally {
    busy.delete(key);
  }
}

export function saveAccount(key: string, site: Site, token: string, auto: boolean) {
  const test = tests.get(key);
  requireValid(test && test.token === token && !busy.has(key) && typeof auto === 'boolean');
  tests.delete(key);
  requireValid(test.expires > Date.now() && test.connector === JSON.stringify(site));
  requireValid(test.previous === JSON.stringify(state(key, site)));
  requireValid(!auto || (!test.candidate.webError && !test.candidate.apiError));
  revoke(key);
  setJsonSetting(storage(key), { ...test.candidate, auto });
}

// Internal callers without a browser still validate before committing.
export async function configureAccount(
  key: string, site: Site, input: Login, auto: boolean, stillCurrent: () => boolean = () => true,
) {
  requireValid(typeof auto === 'boolean');
  const { token } = await testAccount(key, site, input);
  requireValid(stillCurrent());
  saveAccount(key, site, token, auto);
}
export function changeSchedule(key: string, site: Site, auto: boolean) {
  const s = state(key, site);
  requireValid(s && !busy.has(key) && typeof auto === 'boolean' && (!auto || (!s.webError && !s.apiError)));
  tests.delete(key);
  setJsonSetting(storage(key), { ...s, auto });
}
export function forgetAccount(key: string) {
  revoke(key);
  requireValid(!busy.has(key));
  tests.delete(key);
  setJsonSetting(storage(key), null);
}

export async function collectAccount(site: Site, login: Login, client = axios) {
  const base = 'https://' + site.host;
  const jar = new CookieJar();
  // The account API and the web session must share the same network exit.
  // Never use a per-tracker direct override or the system's default route.
  await ensureProxyReady();
  const settings = loadProxySettings();
  requireValid(settings.enabled && settings.type !== 'direct');
  const proxy = buildProxyConfig(settings);
  requireValid(proxy.httpsAgent);
  if (site.nzbking) {
    try {
      return { web: await collectKing(login, client, proxy) } as Partial<State>;
    } catch {
      return { webError: true } as Partial<State>;
    }
  }
  let lastPage: string | undefined;

  async function request(path: string, body?: URLSearchParams, api = false, redirects = 0): Promise<string> {
    const u = new URL(path, base);
    requireValid(u.origin === base && !u.username && !u.password && redirects <= 5);
    const cookie = api ? '' : await jar.getCookieString(u.href);
    const res = await client.request<string>({
      url: u.href,
      method: body ? 'POST' : 'GET',
      data: body?.toString(),
      headers: {
        'User-Agent': 'Tracker-Dashboard/1.0 (+https://github.com/Tracker-Dashboard/tracker-dashboard)',
        Accept: api ? 'application/rss+xml, application/xml, text/xml' : 'text/html, application/xhtml+xml',
        ...(!api && !body && !redirects && lastPage ? { Referer: lastPage } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body
          ? { 'Content-Type': 'application/x-www-form-urlencoded', Origin: base, Referer: base + site.login }
          : {}),
      },
      timeout: 15000,
      maxContentLength: 2_000_000,
      proxy: false,
      ...proxy,
      maxRedirects: 0,
      responseType: 'text',
      validateStatus: (n) => n === 200 || (!api && [301, 302, 303, 307, 308].includes(n)),
    });
    if (api && site.accessOnly) {
      const type = res.headers['content-type'];
      requireValid(typeof type === 'string' && /^(?:application\/(?:rss\+)?xml|text\/xml)(?:\s*;|$)/i.test(type));
    }
    if (!api)
      for (const value of res.headers['set-cookie'] || [])
        await jar.setCookie(value, u.href, { ignoreError: true });
    if (res.status !== 200) {
      requireValid(!api && res.headers.location && !(body && [307, 308].includes(res.status)));
      const target = new URL(res.headers.location, u);
      requireValid(
        target.origin === base &&
          !target.username &&
          !target.password &&
          !/logout|signout|deconnexion|download|delete|rotate/i.test(target.pathname),
      );
      return request(target.href, undefined, false, redirects + 1);
    }
    if (!api && !body) lastPage = base + u.pathname;
    return res.data;
  }
  const result: Partial<State> = {};
  if (login.apiKey && site.api) {
    try {
      const params = new URLSearchParams({ t: 'search', limit: '1', apikey: login.apiKey });
      const xml = await request(site.api + '?' + params, undefined, true);
      result.api = site.accessOnly ? verifySearch(xml) : apiValues(xml);
    } catch {
      result.apiError = true;
    }
  }
  if (site.apiOnly) {
    delete login.cookie;
    if (!login.apiKey) result.apiError = true;
    return result;
  }
  if (site.json || site.layout) {
    try {
      const profile = site.json ?? site.layout!;
      requireValid(login.cookie);
      // JSON takes the raw value, even if it happens to start with the cookie name.
      const value = !site.json && login.cookie.startsWith(profile.cookie + '=')
        ? login.cookie.slice(profile.cookie.length + 1)
        : login.cookie;
      requireValid(/^[\x21-\x7e]{1,4096}$/.test(value) && !/[;",\\]/.test(value));
      if (site.json) {
        // A single authenticated request. Never follow redirects or try a web login.
        const url = new URL(site.json.route, base);
        requireValid(url.origin === base && !url.username && !url.password);
        const response = await client.request<string>({
          url: url.href,
          method: 'GET',
          headers: {
            'User-Agent': 'Tracker-Dashboard/1.0 (+https://github.com/Tracker-Dashboard/tracker-dashboard)',
            Accept: 'application/json',
            Cookie: profile.cookie + '=' + value,
          },
          timeout: 15000,
          maxContentLength: 2_000_000,
          proxy: false,
          ...proxy,
          maxRedirects: 0,
          responseType: 'text',
          validateStatus: (status) => status === 200,
        });
        const contentType = response.headers['content-type'];
        requireValid(response.status === 200 && typeof contentType === 'string' &&
          /^application\/json(?:\s*;|$)/i.test(contentType));
        result.readings = jsonReadings(site.json, response.data);
        return result;
      }
      requireValid(site.layout && ['http', 'https'].includes(settings.type));
      const fields = await collectReadings({
        host: site.host,
        layout: site.layout,
        value,
        proxy: {
          server: settings.type + '://' + settings.host + ':' + settings.port,
          username: settings.username || undefined,
          password: settings.password || undefined,
        },
      });
      requireValid(
        Array.isArray(fields) &&
          fields.length > 0 &&
          fields.length <= 70 &&
          fields.every(
            (f) =>
              typeof f.label === 'string' &&
              f.label.length < 80 &&
              (f.warning === undefined || typeof f.warning === 'boolean') &&
              (f.spanDays === undefined || (Number.isSafeInteger(f.spanDays) && f.spanDays > 0)) &&
              typeof f.value === 'string' &&
              /^[0-9 :.-]{1,30}$/.test(f.value),
          ),
      );
      result.readings = fields;
    } catch {
      result.webError = true;
    }
    return result;
  }
  if (login.cookie || login.username) {
    try {
      for (const part of login.cookie?.split(';') || [])
        await jar.setCookie(part.trim() + '; Path=/; Secure', base);
      const read = async (landing?: string) => {
        const html = landing || (await request(site.account || '/'));
        const values = webValues(site.host, html, site.marker);
        // Keep usable counters even when the optional profile page is temporarily unavailable.
        const doc = load(html);
        const link =
          site.host === 'triboo.top'
            ? '/profil.php'
            : doc('a[href]')
                .toArray()
                .map((e) => {
                  try {
                    const u = new URL(e.attribs.href, base);
                    return u.origin === base &&
                      !u.search &&
                      !u.hash &&
                      /^\/(profile|account|myaccount|profil|compte)\/?$/i.test(u.pathname)
                      ? u.pathname
                      : '';
                  } catch {
                    return '';
                  }
                })
                .find(Boolean);
        if (link && link !== site.account && (!values.registered || site.host === 'triboo.top')) {
          const paced = ['nzbplanet.net', 'www.usenet-crawler.com'].includes(site.host);
          // Space out the optional read after login. Never replay a form submission.
          if (paced) await new Promise((resolve) => setTimeout(resolve, 2000));
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const profile = await request(link);
              return { ...values, ...webValues(site.host, profile, site.marker) };
            } catch (error) {
              const res = axios.isAxiosError(error) ? error.response : undefined;
              const page = typeof res?.data === 'string' ? res.data : '';
              const verify =
                !!res?.headers['cf-mitigated'] ||
                /captcha|just a moment|you have been blocked|attention required|cf-chl-|verify you are human/i.test(
                  page,
                );
              const retryAfter = res?.headers['retry-after'];
              const limited =
                res?.status === 429 || /too many requests|rate limit exceeded|slow down/i.test(page);
              if (
                paced &&
                attempt === 0 &&
                res?.status === 503 &&
                !verify &&
                !limited &&
                !/challenge-platform/i.test(page) &&
                (retryAfter === undefined || /^[0-5]$/.test(String(retryAfter)))
              ) {
                await new Promise((resolve) =>
                  setTimeout(resolve, Math.max(3, Number(retryAfter) || 0) * 1000),
                );
                continue;
              }
              result.partial = true;
              result.profileStatus = res?.status;
              result.profileIssue = verify
                ? 'verification'
                : limited
                  ? 'throttle'
                  : res || axios.isAxiosError(error)
                    ? 'unavailable'
                    : 'unrecognized';
              break;
            }
          }
        }
        return values;
      };
      if (login.cookie)
        try {
          result.web = await read();
        } catch {
          requireValid(login.username);
        }
      if (!result.web && site.login && login.username && login.password) {
        if (site.emailLogin) requireValid(/^[^\s@]+@[^\s@]+$/.test(login.username));
        const page = await request(site.login);
        const $ = load(page);
        const form = $('form').has('input[type=password]');
        const identity = site.emailLogin && form.find('input[name=email]:not([type=hidden])').length
          ? 'email' : 'username';
        requireValid(
          form.length === 1 &&
            form.attr('method')?.toLowerCase() === 'post' &&
            form.find(`input[name=${identity}]:not([type=hidden])`).length === 1 &&
            form.find('input[name=password][type=password]').length === 1 &&
            !form.find('input[name]').toArray().some((el) =>
              /^(?:otp|totp|2fa|mfa|twofactor|twofactorauth)(?:code|token)?$/i.test(el.attribs.name.replace(/[_-]/g, '')),
            ) &&
            // A decorative Font Awesome icon is not a fingerprint challenge.
            !/captcha|turnstile|fingerprint|one-time-code/i.test(page.replace(/\bfa-fingerprint\b/g, '')),
        );
        const action = new URL(form.attr('action') || site.login, base + site.login);
        requireValid(action.origin === base && action.pathname === site.login && !action.search);
        const body = new URLSearchParams();
        form.find('input[type=hidden][name]').each((_, e) => {
          body.set($(e).attr('name')!, String($(e).val() || ''));
        });
        body.set(identity, login.username);
        body.set('password', login.password);
        const landing = await request(site.login, body);
        result.web = await read(site.account ? '' : landing);
      }
      requireValid(result.web);
      const cookie = await jar.getCookieString(base + (site.account || '/'));
      if (!site.sessionOnly && cookie && cookie.length <= 8192) login.cookie = cookie;
    } catch {
      result.webError = true;
    }
  }
  return result;
}
export async function syncAccount(key: string, site: Site, scheduled = false) {
  const s = state(key, site);
  if (scheduled && (!s?.auto || Date.now() - (s.at || 0) < 86400000 || busy.has(key))) return false;
  requireValid(s && !busy.has(key) && busy.size < 2);
  busy.add(key);
  try {
    let login: Login;
    try {
      login = JSON.parse(open(s.secret)) as Login;
    } catch {
      setJsonSetting(storage(key), { ...s, auto: false, failedAt: Date.now(), webError: true });
      return true;
    }
    let snapshot: Partial<State>;
    try {
      snapshot = await collectAccount(site, login);
    } catch {
      snapshot = { apiError: !!login.apiKey, webError: !!(login.cookie || login.username) };
    }
    if (state(key, site)?.secret !== s.secret) return false;
    if (!snapshot.api && !snapshot.web && !snapshot.readings) {
      // Keep the original timestamp. Never present a failed poll as a fresh reading.
      setJsonSetting(storage(key), { ...s, ...snapshot, failedAt: Date.now(), auto: false });
    } else {
      setJsonSetting(storage(key), {
        site: site.host,
        installationId: site.installationId,
        secret: seal(JSON.stringify(login)),
        at: Date.now(),
        auto: s.auto && !snapshot.webError && !snapshot.apiError,
        ...snapshot,
      });
    }
    return true;
  } finally {
    busy.delete(key);
  }
}

// Refresh through the regular account flow. Never return credentials to the HTTP client.
export async function kingSession(key: string) {
  const site = siteFor('nzbking.com')!;
  requireValid(state(key, site)?.auto && await syncAccount(key, site));
  const s = state(key, site);
  requireValid(s?.auto && !s.webError && s.web?.units);
  if (!s.web.units.daily.left || !s.web.units.short.left) return null;
  const { cookie } = JSON.parse(open(s.secret)) as Login;
  requireValid(cookie && /^__Host-nzbking=[A-Za-z0-9._~-]{1,512}$/.test(cookie));
  return cookie;
}
