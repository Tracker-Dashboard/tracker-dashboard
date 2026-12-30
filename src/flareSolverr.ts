import { getTrackerCookie } from './db.js';
import { parseCookies, type ParsedCookie } from './cookies.js';
import { resolveProxyForTracker, toSshConfig, usesWireGuard, type ProxySettings } from './proxy.js';
import { getSshLocalEndpoint } from './sshTunnel.js';
import { type TrackerConfig, extraFetchList } from './types.js';

const DEFAULT_FLARESOLVERR_URL = 'http://127.0.0.1:8191';
const DEFAULT_TRAWL_URL = 'http://127.0.0.1:8192';

interface FlareCookie {
  name: string;
  value: string;
}

interface FlareSolution {
  url?: string;
  status?: number;
  response?: string;
  cookies?: FlareCookie[];
  userAgent?: string;
}

interface FlareResponse {
  status?: string;
  message?: string;
  session?: string;
  solution?: FlareSolution;
}

export interface FlareSolverrFetchResult {
  html: string;
  url: string;
  extraHtml?: string;
  provider?: 'flaresolverr' | 'trawl';
}

export interface FlareSolverrStatus {
  available: boolean;
  url: string;
  provider?: 'flaresolverr' | 'trawl';
  version?: string;
  userAgent?: string;
  error?: string;
  compatible?: boolean;
}

export interface FlareSolverrOverrides {
  baseUrl?: string;
  cookieRaw?: string;
  proxy?: ProxySettings;
  timeoutMs?: number;
}

function serviceUrl(override?: string): string {
  return (override || process.env.FLARESOLVERR_URL || DEFAULT_FLARESOLVERR_URL).replace(/\/+$/, '');
}

function trawlUrl(override?: string): string {
  return (override || process.env.TRAWL_URL || DEFAULT_TRAWL_URL).replace(/\/+$/, '');
}

function resolveUrl(baseUrl: string, relativePath: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return /^https?:\/\//.test(relativePath) ? relativePath : new URL(relativePath, base).toString();
}

function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? '');
}

function flareCookies(cookies: ParsedCookie[]): FlareCookie[] {
  return cookies.map(cookie => ({
    name: cookie.name,
    value: cookie.value,
  }));
}

function flareProxy(proxy: ProxySettings): Record<string, string> | undefined {
  if (usesWireGuard(proxy)) throw new Error('WireGuard · FlareSolverr et TRAWL incompatibles, utilisez Chromium');
  if (!proxy.enabled || !proxy.host || !proxy.port) return undefined;

  let url: string;
  if (proxy.type === 'ssh') {
    const ssh = toSshConfig(proxy);
    const endpoint = ssh ? getSshLocalEndpoint(ssh) : null;
    if (!endpoint) return undefined;
    url = `socks5://${endpoint.host}:${endpoint.port}`;
  } else {
    url = `${proxy.type}://${proxy.host}:${proxy.port}`;
  }

  return {
    url,
    ...(proxy.username ? { username: proxy.username } : {}),
    ...(proxy.password ? { password: proxy.password } : {}),
  };
}

async function callFlareSolverr(
  baseUrl: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<FlareResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs + 10_000);
  try {
    const response = await fetch(`${baseUrl}/v1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null) as FlareResponse | null;
    if (controller.signal.aborted) throw new Error('Délai dépassé');
    // Les messages des services peuvent contenir une URL privée ou des cookies.
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (data?.status !== 'ok') {
      const message = typeof data?.message === 'string' ? data.message : '';
      const http = /\bHTTP ([45]\d{2})\b/.exec(message);
      if (http) throw new Error(`HTTP ${http[1]}`);
      if (/timeout|timed out/i.test(message)) throw new Error('Délai dépassé');
      if (/challenge|anti-bot|cloudflare|turnstile|cf-chl|just a moment|un instant/i.test(message)) throw new Error('Vérification anti-bot');
      throw new Error('Réponse invalide du moteur de collecte');
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function solve(
  baseUrl: string,
  session: string,
  url: string,
  cookies: FlareCookie[],
  timeoutMs: number,
): Promise<FlareSolution> {
  const result = await callFlareSolverr(baseUrl, {
    cmd: 'request.get',
    session,
    url,
    cookies,
    maxTimeout: timeoutMs,
    waitInSeconds: 2,
  }, timeoutMs);
  const solution = result.solution;
  if (!solution || typeof solution.response !== 'string' || (solution.status ?? 500) >= 400) {
    if (typeof solution?.status === 'number' && solution.status >= 400) throw new Error(`HTTP ${solution.status}`);
    throw new Error('Réponse invalide du moteur de collecte');
  }
  return solution;
}

export async function fetchWithSolver(
  provider: 'flaresolverr' | 'trawl',
  tracker: TrackerConfig,
  credentials: { username: string; password: string },
  overrides: FlareSolverrOverrides = {},
): Promise<FlareSolverrFetchResult> {
  const baseUrl = provider === 'trawl' ? trawlUrl(overrides.baseUrl) : serviceUrl(overrides.baseUrl);
  const requestedTimeout = overrides.timeoutMs ?? Number.parseInt(process.env.FLARESOLVERR_TIMEOUT_MS || '90000', 10);
  const timeoutMs = Number.isFinite(requestedTimeout)
    ? Math.max(5_000, Math.min(180_000, requestedTimeout))
    : 90_000;
  const proxy = flareProxy(overrides.proxy ?? resolveProxyForTracker(tracker.id));
  const cookies = flareCookies(parseCookies(overrides.cookieRaw ?? getTrackerCookie(tracker.id)));
  // Les deux images FlareSolverr attribuent un identifiant. TRAWL conserve son nom de session.
  const session = provider === 'trawl'
    ? `tracker-dashboard-${tracker.id.replace(/[^a-z0-9_-]/gi, '_')}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    : undefined;

  const created = await callFlareSolverr(baseUrl, {
    cmd: 'sessions.create',
    session,
    session_ttl_minutes: 5,
    ...(proxy ? { proxy } : {}),
  }, Math.min(timeoutMs, 30_000));
  const activeSession = created.session || session;
  if (typeof activeSession !== 'string' || !activeSession.trim()) {
    throw new Error('FlareSolverr : identifiant de session manquant');
  }

  try {
    const vars: Record<string, string> = {
      username: credentials.username,
      password: credentials.password,
    };
    const primaryUrl = resolveUrl(tracker.baseUrl, interpolate(tracker.fetch.url, vars));
    const primary = await solve(baseUrl, activeSession, primaryUrl, cookies, timeoutMs);

    let extraHtml: string | undefined;
    // Navigateur : seule la première requête secondaire est exécutée.
    const extra = extraFetchList(tracker)[0];
    if (extra) {
      if (extra.idExtract) {
        const match = new RegExp(extra.idExtract.regex, 's').exec(primary.response ?? '');
        const id = match?.groups?.['value'];
        if (id) vars.id = id;
      }
      if (!extra.idExtract || vars.id) {
        try {
          const extraUrl = resolveUrl(tracker.baseUrl, interpolate(extra.url, vars));
          const solvedExtra = await solve(baseUrl, activeSession, extraUrl, [], timeoutMs);
          extraHtml = solvedExtra.response;
        } catch {
          // Comme les autres implémentations extraFetch : le champ secondaire
          // reste best-effort et ne doit jamais invalider les statistiques principales.
        }
      }
    }

    return {
      html: primary.response ?? '',
      url: primary.url || primaryUrl,
      extraHtml,
      provider,
    };
  } finally {
    await callFlareSolverr(baseUrl, { cmd: 'sessions.destroy', session: activeSession }, 15_000).catch(() => {});
  }
}

async function getSolverStatus(baseUrl: string, provider: 'flaresolverr' | 'trawl'): Promise<FlareSolverrStatus> {
  const signal = AbortSignal.timeout(5_000);
  const status: FlareSolverrStatus = { available: false, provider, url: '' };
  const invalid = (error: string) => ({ ...status, compatible: false, error });
  try {
    status.url = new URL(baseUrl).origin;
    const response = await fetch(baseUrl + (provider === 'trawl' ? '/health' : '/'), {
      signal, redirect: 'manual',
    });
    if (response.status >= 400) return { ...status, error: `HTTP ${response.status}` };
    const data = await response.json().catch(() => null);
    signal.throwIfAborted();
    if (!response.ok || !data || typeof data !== 'object' ||
        (provider === 'trawl' ? data.status !== 'ok' :
          typeof data.msg !== 'string' || !/^FlareSolverr is ready/i.test(data.msg))) {
      return invalid('Format de réponse inattendu');
    }

    // Lecture seule. Ne jamais exposer les identifiants de session dans le statut.
    const probe = await fetch(baseUrl + '/v1', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: 'sessions.list' }), signal, redirect: 'manual',
    });
    if (probe.status >= 500) return { ...status, error: `HTTP ${probe.status}` };
    const result = await probe.json().catch(() => null);
    signal.throwIfAborted();
    if (!probe.ok || result?.status !== 'ok' || !Array.isArray(result.sessions)
        || !result.sessions.every((item: unknown) => typeof item === 'string')) {
      return invalid('API de sessions incompatible');
    }
    return {
      ...status, available: true, compatible: true,
      version: typeof data.version === 'string' ? data.version : undefined,
      userAgent: typeof data.userAgent === 'string' ? data.userAgent : undefined,
    };
  } catch {
    return { ...status, error: signal.aborted ? 'Délai dépassé' : 'Service injoignable' };
  }
}

export async function getFlareSolverrStatus(baseUrlOverride?: string): Promise<FlareSolverrStatus> {
  return getSolverStatus(serviceUrl(baseUrlOverride), 'flaresolverr');
}

export async function getTrawlStatus(baseUrlOverride?: string): Promise<FlareSolverrStatus> {
  return getSolverStatus(trawlUrl(baseUrlOverride), 'trawl');
}
