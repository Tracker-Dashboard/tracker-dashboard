import axios from 'axios';
import { load } from 'cheerio';
import { CookieJar } from 'tough-cookie';
import { getJsonSetting, setJsonSetting } from '../db.js';
import { ensureProxyReady, buildProxyConfig, loadProxySettings } from '../proxy.js';
import { open, seal, requireValid } from './transport.js';

export type Site = { host: string; api?: string; login?: string; account?: string; sessionOnly?: boolean };
const sites = new Map<string, Site>([
  ['tabula-rasa.pw', { host: 'www.tabula-rasa.pw', api: '/api/v1/api' }],
  ['nzbfinder.ws', { host: 'nzbfinder.ws', api: '/api' }],
  ['usenet-crawler.com', { host: 'www.usenet-crawler.com', api: '/api', login: '/login' }],
  ['api.nzbplanet.net', { host: 'nzbplanet.net', login: '/login' }],
  ['api.althub.co.za', { host: 'althub.co.za' }],
  ['api.dognzb.cr', { host: 'dognzb.cr' }],
  ['treasure-maps.com', { host: 'treasure-maps.com' }],
  ['triboo.top', { host: 'triboo.top', account: '/telechargements.php', sessionOnly: true }],
]);
export function siteFor(
  host: string,
  local?: { host: string; login?: string; account?: string },
): Site | undefined {
  const standard = sites.get(host);
  if (standard) return standard;
  if (!local || host !== local.host.toLowerCase() || !/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(host)) return;
  return { host, login: local.login, account: local.account };
}

type Values = {
  plan?: string;
  expires?: string;
  queries?: number;
  grabs?: number;
  queryLeft?: number;
  grabLeft?: number;
};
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

export function webValues(host: string, html: string): Values {
  const $ = load(html);
  if (host === 'triboo.top') {
    requireValid(
      !$('input[type=password]').length &&
        !/captcha|vérification de sécurité|accès refusé|access denied/i.test($('body').text()),
    );
    const text = $('#member-menu').text().replace(/\s+/g, ' ');
    const counts = [...text.matchAll(/(\d+)\s*\/\s*(\d+)\s*NZB/gi)];
    const left = [...text.matchAll(/(\d+)\s+restants?\b/gi)];
    requireValid(counts.length === 1 && left.length === 1);
    const grabs = Number(counts[0][2]),
      grabLeft = Number(left[0][1]);
    requireValid(grabs > 0 && Number.isSafeInteger(grabs) && Number(counts[0][1]) + grabLeft === grabs);
    return { grabs, grabLeft };
  }
  requireValid(
    !$('input[type=password]').length &&
      $('a[href*="logout"], form[action*="logout"], a[href*="deconnexion"]').length,
  );
  const values: Values = {};
  $('dt, tr > th:first-child, tr > td:first-child').each((_, e) => {
    const label = $(e)
      .text()
      .trim()
      .replace(/\s*:\s*$/, '')
      .toLowerCase();
    const value = $(e).next('td,dd').text().trim();
    if (
      /^(membership|account type|user class|plan|formule|type de compte|membership type)$/.test(label) &&
      /^[\p{L}\d +.-]{1,32}$/u.test(value)
    )
      values.plan = value;
    if (
      /^(expiry|expires|vip expiry|vip expiration|expiration|échéance|membership expires|expiration date)$/.test(
        label,
      ) &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value)
    )
      values.expires = value;
  });
  return values;
}

type Login = { username?: string; password?: string; cookie?: string; apiKey?: string };
type State = {
  site: string;
  secret: string;
  auto: boolean;
  at?: number;
  api?: Values;
  web?: Values;
  apiError?: boolean;
  webError?: boolean;
};
const storage = (key: string) => 'usenet.sync.' + key;
function state(key: string, site: Site) {
  const v = getJsonSetting<State | null>(storage(key), null);
  return v?.site === site.host ? v : null;
}
export function info(key: string, site: Site) {
  const s = state(key, site);
  return {
    host: site.host,
    form: !!site.login,
    apiSupported: !!site.api,
    sessionOnly: !!site.sessionOnly,
    configured: !!s,
    auto: s?.auto,
    at: s?.at,
    api: s?.api,
    web: s?.web,
    apiError: s?.apiError,
    webError: s?.webError,
  };
}
const busy = new Set<string>();
export function configureAccount(key: string, site: Site, input: Login, auto: boolean) {
  requireValid(!busy.has(key) && typeof auto === 'boolean' && input && typeof input === 'object');
  const login: Login = {};
  for (const k of ['username', 'password', 'cookie', 'apiKey'] as const) {
    const v = input[k];
    if (v === undefined || v === '') continue;
    requireValid(typeof v === 'string' && v.length <= (k === 'cookie' ? 8192 : 512) && !/[\r\n\0]/.test(v));
    login[k] = k === 'password' ? v : v.trim();
  }
  requireValid(!login.apiKey || site.api);
  requireValid((!login.username && !login.password) || (site.login && login.username && login.password));
  if (site.host === 'triboo.top') requireValid(/^PHPSESSID=[a-zA-Z0-9,-]+$/.test(login.cookie || ''));
  requireValid(login.apiKey || login.cookie || login.username);
  setJsonSetting(storage(key), { site: site.host, secret: seal(JSON.stringify(login)), auto });
}
export function changeSchedule(key: string, site: Site, auto: boolean) {
  const s = state(key, site);
  requireValid(s && !busy.has(key) && typeof auto === 'boolean' && (!auto || (!s.webError && !s.apiError)));
  setJsonSetting(storage(key), { ...s, auto });
}
export function forgetAccount(key: string) {
  requireValid(!busy.has(key));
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
  async function request(path: string, body?: URLSearchParams, api = false) {
    const u = new URL(path, base);
    requireValid(u.origin === base && !u.username && !u.password);
    const cookie = api ? '' : await jar.getCookieString(u.href);
    const res = await client.request<string>({
      url: u.href,
      method: body ? 'POST' : 'GET',
      data: body?.toString(),
      headers: {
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
      validateStatus: (n) => n === 200 || (!api && [302, 303].includes(n)),
    });
    if (!api)
      for (const value of res.headers['set-cookie'] || [])
        await jar.setCookie(value, u.href, { ignoreError: true });
    if (res.status !== 200) {
      requireValid(body && new URL(res.headers.location, base).origin === base);
      return '';
    }
    return res.data;
  }
  const result: Partial<State> = {};
  if (login.apiKey && site.api) {
    try {
      const params = new URLSearchParams({ t: 'search', limit: '1', apikey: login.apiKey });
      result.api = apiValues(await request(site.api + '?' + params, undefined, true));
    } catch {
      result.apiError = true;
    }
  }
  if (login.cookie || login.username) {
    try {
      for (const part of login.cookie?.split(';') || [])
        await jar.setCookie(part.trim() + '; Path=/; Secure', base);
      const read = async () => {
        const html = await request(site.account || '/');
        const values = webValues(site.host, html);
        if (!site.account && !values.plan && !values.expires) {
          const link = load(html)('a[href]')
            .toArray()
            .map((e) => e.attribs?.href)
            .find((h) => /^\/(profile|account|myaccount)\/?$/.test(h));
          if (link) return webValues(site.host, await request(link));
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
        const page = await request(site.login);
        const $ = load(page);
        const form = $('form').has('input[type=password]');
        requireValid(
          form.length === 1 &&
            form.attr('method')?.toLowerCase() === 'post' &&
            form.find('input[name=username]').length &&
            form.find('input[name=password]').length &&
            // A decorative Font Awesome icon is not a fingerprint challenge.
            !/captcha|turnstile|fingerprint|one-time-code/i.test(page.replace(/\bfa-fingerprint\b/g, '')),
        );
        const action = new URL(form.attr('action') || site.login, base + site.login);
        requireValid(action.origin === base && action.pathname === site.login && !action.search);
        const body = new URLSearchParams();
        form.find('input[type=hidden][name]').each((_, e) => {
          body.set($(e).attr('name')!, String($(e).val() || ''));
        });
        body.set('username', login.username);
        body.set('password', login.password);
        await request(site.login, body);
        result.web = await read();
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
      setJsonSetting(storage(key), { ...s, auto: false, webError: true });
      return true;
    }
    let snapshot: Partial<State>;
    try {
      snapshot = await collectAccount(site, login);
    } catch {
      snapshot = { apiError: !!login.apiKey, webError: !!(login.cookie || login.username) };
    }
    if (state(key, site)?.secret === s.secret)
      setJsonSetting(storage(key), {
        site: site.host,
        secret: seal(JSON.stringify(login)),
        at: Date.now(),
        auto: s.auto && !snapshot.webError && !snapshot.apiError,
        ...snapshot,
      });
    return true;
  } finally {
    busy.delete(key);
  }
}
