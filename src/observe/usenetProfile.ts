import { load } from 'cheerio';
import { requireValid } from './transport.js';

export type ProfileStats = {
  plan?: string;
  units?: ReturnType<typeof import('./nzbking.js').kingProfile>['units'];
  expires?: string;
  registered?: string;
  lastLogin?: string;
  lastActive?: string;
  starts?: string;
  lastPayment?: string;
  premiumEnded?: string;
  lifetime?: boolean;
  queries?: number;
  grabs?: number;
  queryLeft?: number;
  grabLeft?: number;
  queryUsed?: number;
  grabUsed?: number;
  unlimited?: boolean;
  totalGrabs?: number;
  invites?: number;
  retention?: number;
  comments?: number;
  posts?: number;
  badges?: number;
  active?: boolean;
  downloads90?: number;
  successful90?: number;
  downloadDates?: string[];
  payments?: { day: string; amount: number; currency: string }[];
  activity?: { day: string; api: number; downloads: number }[];
};

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function date(text: string) {
  const s = text.trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})\b/);
  const eu = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  const us = s.match(/^([a-z]{3})\s+(\d{1,2}),\s*(\d{4})\b/i);
  const [y, m, d] = iso
    ? iso.slice(1).map(Number)
    : eu
      ? [+eu[3], +eu[2], +eu[1]]
      : us
        ? [+us[3], months.indexOf(us[1].toLowerCase()) + 1, +us[2]]
        : [0, 0, 0];
  if (y < 1970 || m < 1 || m > 12 || d < 1 || d > 31) return;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() === m - 1) return dt.toISOString().slice(0, 10);
}
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const number = (s: string) =>
  /^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})$/.test(s) ? Number(s.replaceAll(',', '')) : undefined;
function usage(out: ProfileStats, api: boolean, s: string) {
  const [first, limit, ...extra] = s.split(/\s*\/\s*/);
  const used = number(first);
  if (used === undefined || extra.length) return;
  if (!api && limit === '∞') {
    out.unlimited = true;
    out.grabUsed = used;
    return;
  }
  const max = limit ? number(limit) : undefined;
  if (limit && !max) return;
  out[api ? 'queryUsed' : 'grabUsed'] = used;
  if (max) {
    out[api ? 'queries' : 'grabs'] = max;
    out[api ? 'queryLeft' : 'grabLeft'] = Math.max(0, max - used);
  }
}

// Only copy known, typed fields. Never retain the HTML, URLs, release names or payment IDs.
export function webValues(host: string, html: string, marker?: string): ProfileStats {
  const $ = load(html);
  const out: ProfileStats = {};
  const triboo = host === 'triboo.top',
    planet = host === 'nzbplanet.net',
    finder = host === 'nzbfinder.ws',
    hub = host === 'althub.co.za',
    crawler = host === 'www.usenet-crawler.com';
  if (hub) {
    for (const el of $('script:not([src])').toArray()) {
      const m = $(el)
        .text()
        .match(/\bvar\s+profileUsage\s*=\s*(\[[^\]]{1,15000}\])/);
      if (!m) continue;
      try {
        const list: unknown = JSON.parse(m[1]);
        if (
          Array.isArray(list) &&
          list.length === 30 &&
          list.every(
            (v) =>
              v &&
              typeof v.day === 'string' &&
              date(v.day) === v.day &&
              [v.api, v.downloads].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e9),
          ) &&
          new Set(list.map((v) => v.day)).size === 30
        )
          out.activity = list.map(({ day, api, downloads }) => ({ day, api, downloads }));
      } catch {
        /* Optional graph data. */
      }
    }
  }
  $('script,style,noscript,svg,template,textarea,option').remove();
  const body = clean($('body').text());
  requireValid(
    !/your account has been banned|compte (?:a été )?banni|access denied|accès refusé/i.test(body),
  );
  requireValid(
    !$('form[action*="login"] input[type=password], form[action*="signin"] input[type=password]').length,
  );
  const signed =
    !!$('a[href*="logout"], form[action*="logout"], a[href*="deconnexion"]').length ||
    !!(
      marker &&
      $('a,button,[role=menuitem]')
        .toArray()
        .some((e) => clean($(e).text()) === marker)
    );
  if (triboo) {
    const menu = clean($('#member-menu').first().text());
    const count = [...menu.matchAll(/(\d{1,8})\s*\/\s*(\d{1,8})\s*NZB/gi)];
    const left = [...menu.matchAll(/(\d{1,8})\s+restants?\b/gi)];
    requireValid(
      count.length === 1 &&
        left.length === 1 &&
        !/captcha|vérification de sécurité/i.test(body) &&
        (signed || !$('input[type=password]').length),
    );
    const grabs = +count[0][2],
      grabLeft = +left[0][1];
    requireValid(grabs > 0 && +count[0][1] + grabLeft === grabs);
    out.grabs = grabs;
    out.grabLeft = grabLeft;
  } else requireValid(signed);
  // Settings pages can include password-change forms. A password field alone is not a login screen.
  const labels = new Map<string, string>();
  $('dt,th,td:first-child,div,span,strong,label,b').each((_, e) => {
    const el = $(e);
    if (el.children().length > 3) return;
    const label = clean(el.text())
      .replace(/\s*\(last 24h\)/i, '')
      .replace(/\s*:$/, '')
      .toLowerCase();
    if (!label || label.length > 36 || labels.has(label)) return;
    const value = clean((label === 'invites remaining' ? el.prev() : el.next()).text());
    if (value && value.length <= 150) labels.set(label, value);
  });
  const get = (k: string) => labels.get(k) || '';
  const setDate = (
    key: 'registered' | 'lastLogin' | 'starts' | 'expires' | 'lastPayment' | 'premiumEnded' | 'lastActive',
    text: string,
  ) => {
    const v = date(text);
    if (v) out[key] = v;
  };
  const setCount = (
    key: 'invites' | 'totalGrabs' | 'comments' | 'posts' | 'badges' | 'downloads90' | 'successful90',
    s: string,
  ) => {
    const n = number(s);
    if (n !== undefined) out[key] = n;
  };
  if (triboo) {
    if (/historique des 90 derniers jours/i.test(body)) {
      const dates = $('tr td:first-child')
        .toArray()
        .map((e) => date(clean($(e).text())))
        .filter((d): d is string => !!d)
        .slice(0, 100);
      if (dates.length) out.downloadDates = dates;
      setCount('downloads90', get('total'));
      setCount('successful90', get('réussis'));
    }
    if (get('statut') === 'Actif') out.active = true;
    setDate('registered', get('membre depuis'));
    setDate('lastLogin', get('dernière connexion'));
    setDate('lastActive', get('dernière activité'));
    return out;
  }
  const plan =
    get('role') ||
    get('account type') ||
    get('membership') ||
    get('membership type') ||
    get('user class') ||
    get('plan') ||
    get('formule') ||
    get('type de compte');
  if (
    /^(user|free|basic|vip|pro|premium|member|lifetime|standard|supporter( \+\+)?|elite|donor|lult|_?bff_?|membre|gratuit|à vie)$/i.test(
      plan,
    )
  )
    out.plan = plan.replaceAll('_', '');
  setDate('registered', get('registered'));
  setDate('lastLogin', get('last login'));
  setDate(
    'expires',
    get('expiration date') ||
      get('expiry') ||
      get('membership expires') ||
      get('vip expiration') ||
      get('expiration') ||
      get('expires') ||
      get('vip expiry') ||
      get('échéance'),
  );
  if (planet || crawler || hub) {
    usage(out, true, get('api hits today'));
    usage(out, false, get('grabs today'));
    setCount('totalGrabs', get('grabs total'));
  }
  if (planet) {
    const badgePlan = $('.sb-profile-card .sb-user-info .sb-role-badge.sb-role-lult');
    if (!out.plan && badgePlan.length === 1 && clean(badgePlan.text()) === 'LULT') out.plan = 'LULT';
    usage(out, true, get('daily api'));
    usage(out, false, get('daily dl'));
    const years = (get('nzb retention') || get('retention')).match(/^(\d{1,3}) years?$/i);
    if (years) out.retention = Number(years[1]);
    setDate('starts', get('start date'));
    setDate('expires', get('end date'));
    if (
      out.plan === 'LULT' &&
      (/lifetime member/i.test(body) || (badgePlan.length === 1 && clean(badgePlan.text()) === 'LULT'))
    )
      out.lifetime = true;
    setCount('comments', get('release comments'));
    setCount('posts', get('forum posts'));
    setCount('invites', get('invites remaining'));
    const badge = $('h3')
      .filter((_, e) => clean($(e).text()).toLowerCase() === 'member badges')
      .first()
      .parent()
      .next();
    const count = clean(badge.text()).match(/^(\d{1,3})\b/);
    if (count) setCount('badges', count[1]);
  }
  if (finder) {
    const orders = $('table')
      .filter((_, e) => /payment id/i.test($(e).find('th').text()) && /amount/i.test($(e).find('th').text()))
      .first();
    const payments = orders
      .find('tr')
      .toArray()
      .flatMap((e) => {
        const cells = $(e).find('td');
        const day = date(clean(cells.first().text()));
        const money = clean(cells.last().text()).match(/^([€$£])\s*(\d{1,5}(?:[.,]\d{2})?)$/);
        if (!day || !money || cells.length !== 4) return [];
        return [{ day, currency: money[1], amount: Number(money[2].replace(',', '.')) }];
      })
      .slice(0, 24);
    if (payments.length) out.payments = payments;
    for (const [key, api] of [
      ['api hits', true],
      ['downloads', false],
    ] as const) {
      const match = get(key).match(/^(\d[\d,]*\s*\/\s*\d[\d,]*)\b/);
      if (match) usage(out, api, match[1]);
    }
    setCount('totalGrabs', get('downloads total'));
    setDate('lastPayment', get('last payment'));
  }
  if (hub && /^premium account expired on /i.test(get('expires')))
    setDate('premiumEnded', get('expires').slice(27));
  return out;
}
