import { load } from 'cheerio';
import { CookieJar } from 'tough-cookie';
import type { AxiosInstance, AxiosRequestConfig } from 'axios';
import { requireValid } from './transport.js';

const origin = 'https://www.nzbking.com';
const sessionName = '__Host-nzbking';
type Login = { username?: string; password?: string; cookie?: string };

export function kingProfile(page: string) {
  const $ = load(page);
  $('script,style,noscript,form').remove();
  const text = $('body').text().replace(/\s+/g, ' ');
  function windowUsage(period: 'daily' | 'short-term') {
    const usage = text.match(new RegExp(period + ' usage is (\\d{1,8}) of (\\d{1,8}) weighted units', 'i'));
    const balance = text.match(new RegExp(period + ' allowance remaining: (\\d{1,8}) weighted units', 'i'));
    requireValid(usage && balance && +usage[2] > 0);
    // Temporary challenge credit can affect the short-term balance. Use the reported value.
    return { used: +usage[1], max: +usage[2], left: +balance[1] };
  }
  requireValid(/last authenticated activity/i.test(text) && !/sign-in required|access denied/i.test(text));
  return {
    plan: /NZBKing accounts are free\b/i.test(text) ? 'Free' : undefined,
    units: {
      daily: windowUsage('daily'),
      short: windowUsage('short-term'),
      midnightUTC: /daily allowances reset at 00:00 UTC/i.test(text),
      idleDays: /accounts expire after 30 days without authenticated activity/i.test(text) ? 30 : undefined,
    },
  };
}

export async function collectKing(login: Login, client: AxiosInstance, proxy: AxiosRequestConfig) {
  const jar = new CookieJar();
  async function send(path: '/account/' | '/signin.html' | '/signin/', data?: FormData) {
    const url = origin + path;
    const cookie = await jar.getCookieString(url);
    const response = await client.request<string>({
      ...proxy, proxy: false, url, method: data ? 'POST' : 'GET', data,
      headers: {
        'User-Agent': 'Tracker-Dashboard/1.0',
        ...(cookie && { Cookie: cookie }),
        ...(data && { Origin: origin, Referer: origin + '/signin.html' }),
      },
      timeout: 15000, maxContentLength: 1_000_000, maxRedirects: 0, responseType: 'text',
      validateStatus: () => true,
    });
    for (const header of response.headers['set-cookie'] || []) await jar.setCookie(header, url);
    return response;
  }

  async function authenticated(page: string) {
    const web = kingProfile(page);
    const session = (await jar.getCookies(origin + '/account/')).find((c) => c.key === sessionName);
    requireValid(session && session.secure && /^[A-Za-z0-9._~-]{1,512}$/.test(session.value));
    login.cookie = sessionName + '=' + session.value;
    return web;
  }

  if (login.cookie) {
    const value = login.cookie.replace(/^__Host-nzbking=/, '');
    requireValid(/^[A-Za-z0-9._~-]{1,512}$/.test(value));
    await jar.setCookie(sessionName + '=' + value + '; Path=/; Secure; HttpOnly', origin);
    const page = await send('/account/');
    if (page.status === 200) return authenticated(page.data);
    // Only an expired session merits a login. Never replay a POST or retry a challenge.
    requireValid(page.status === 401 || ([302, 303].includes(page.status) &&
      /^\/signin(?:\.html|\/)(?:\?|$)/.test(page.headers.location || '')));
    await jar.removeAllCookies();
  }
  requireValid(login.username && login.password);
  const page = await send('/signin.html');
  requireValid(page.status === 200);
  const form = load(page.data)('form[action="/signin/"]');
  const token = form.find('input[type=hidden][name=csrfmiddlewaretoken]').val();
  requireValid(form.length === 1 && form.attr('method')?.toLowerCase() === 'post' &&
    form.find('input[name=user]').length === 1 &&
    form.find('input[type=password][name=current-password]').length === 1 &&
    !form.find('iframe,[data-sitekey],[class*=captcha],[name*=captcha],[name*=nonce],[name*=otp],[autocomplete=one-time-code]').length &&
    typeof token === 'string' && token.length > 10 && token.length <= 512);
  const body = new FormData();
  body.set('csrfmiddlewaretoken', token);
  body.set('currenturl', String(form.find('input[type=hidden][name=currenturl]').val() || ''));
  body.set('user', login.username);
  body.set('current-password', login.password);
  const result = await send('/signin/', body);
  requireValid(result.status === 200 && [0, 1].includes(JSON.parse(result.data)?.status));
  const account = await send('/account/');
  requireValid(account.status === 200);
  return authenticated(account.data);
}
