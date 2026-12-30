// Abstraction du runtime navigateur.
//
// Objectif : permettre d'externaliser Playwright/Chromium/CloakBrowser dans un
// service séparé `tracker-dashboard-browser` sans casser les installations
// existantes.
//
// - Par défaut -> backend DISTANT sur http://127.0.0.1:3001, lancé en conteneur
//   parallèle avec `--network container:tracker-dashboard`.
// - Si `BROWSER_RUNTIME_URL` est défini, il remplace cette URL.
//   L'app principale
//   résout cookie/TOTP/moteur/proxy depuis la DB, les envoie dans le payload, et
//   le runtime exécute le navigateur (il ne touche jamais la DB).
// - L'image principale reste allégée : Playwright/Chromium/CloakBrowser vivent
//   dans l'image tracker-dashboard-browser.

import { wireproxyRelay } from './wireproxy.js';
import { readWireGuard, WireGuardError } from './wireguard.js';
import { resolveProxyForTracker, toSshConfig, usesWireGuard, type ProxySettings } from './proxy.js';
import { getSshLocalEndpoint } from './sshTunnel.js';
import { getTrackerCookie, getTrackerTotpSecret, getJsonSetting } from './db.js';
import { type TrackerConfig } from './types.js';
import { type BrowserProxy, BROWSER_RUNTIME_API_VERSION, BrowserChallengeError, isLegacyBrowserChallenge } from './browserRuntimeApi.js';

export interface BrowserFetchResult {
  html: string;
  url: string;
  authConfirmed: boolean;
  extraHtml?: string;
}

export interface BrowserRuntimeStatus {
  mode: 'remote' | 'local';
  configured: boolean;
  available: boolean;
  url?: string;
  error?: string;
  runtime?: string;
  playwright?: string;
  chromiumVersion?: string;
  chromiumExecutable?: string;
  apiVersion?: number;
  expectedApiVersion: number;
  compatible?: boolean;
  revision?: string;
  expectedRevision?: string;
  upToDate?: boolean;
  cloakbrowser?: { available: boolean; version?: string };
}

type ProxyPayload = BrowserProxy | null;

const DEFAULT_RUNTIME_URL = 'http://127.0.0.1:3001';
const RUNTIME_URL = (process.env.BROWSER_RUNTIME_URL || DEFAULT_RUNTIME_URL).replace(/\/+$/, '');
const RUNTIME_TOKEN = process.env.BROWSER_RUNTIME_TOKEN || '';
const EXPECTED_REVISION = process.env.APP_IMAGE_REVISION?.trim() || '';
// Hôte sous lequel le runtime peut joindre le tunnel SSH local de l'app principale
// (le runtime tourne dans un autre conteneur, 127.0.0.1 ne conviendrait pas).
const SELF_HOST_FOR_RUNTIME = process.env.SSH_TUNNEL_ADVERTISE_HOST || '';

export function isRemoteRuntimeConfigured(): boolean {
  return true;
}

export const BROWSER_RUNTIME_UNAVAILABLE =
  'Runtime navigateur indisponible. Lancez le conteneur tracker-dashboard-browser en parallèle de tracker-dashboard.';

function runtimeHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (RUNTIME_TOKEN) headers['X-Browser-Runtime-Token'] = RUNTIME_TOKEN;
  return headers;
}

// Résout le proxy au format Playwright pour le payload distant. Pour SSH, on pointe
// vers le SOCKS local du tunnel établi par l'app principale ; son hôte doit être
// joignable par le runtime (SSH_TUNNEL_ADVERTISE_HOST), sinon le proxy est omis.
export function browserProxy(proxy: ProxySettings): ProxyPayload {
  if (usesWireGuard(proxy)) {
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(RUNTIME_URL) || RUNTIME_TOKEN.length < 32) {
      throw new WireGuardError('WireGuard · runtime sur 127.0.0.1 et BROWSER_RUNTIME_TOKEN partagé (32 caractères minimum) requis');
    }
    return wireproxyRelay(readWireGuard(proxy.encryptedWireguard)).browser;
  }
  if (!proxy.enabled || !proxy.host || !proxy.port) return null;
  if (proxy.type === 'ssh') {
    const ssh = toSshConfig(proxy);
    const endpoint = ssh ? getSshLocalEndpoint(ssh) : null;
    if (!endpoint) return null;
    const host = SELF_HOST_FOR_RUNTIME || endpoint.host;
    return { server: `socks5://${host}:${endpoint.port}` };
  }
  return {
    server: `${proxy.type}://${proxy.host}:${proxy.port}`,
    username: proxy.username || undefined,
    password: proxy.password || undefined,
  };
}

function buildOverrides(tracker: TrackerConfig) {
  return {
    cookie: getTrackerCookie(tracker.id) || '',
    totpSecret: getTrackerTotpSecret(tracker.id) || '',
    engine: getJsonSetting('browser_engine', 'chromium' as string),
    proxy: browserProxy(resolveProxyForTracker(tracker.id)),
  };
}

// Fallback de développement local : utile uniquement si Playwright est présent
// dans node_modules. L'image publiée utilise le runtime navigateur séparé.
async function loadLocalBackend(): Promise<typeof import('./browserFetcher.js')> {
  try {
    return await import('./browserFetcher.js');
  } catch {
    throw new Error(BROWSER_RUNTIME_UNAVAILABLE);
  }
}

async function remotePost<T>(path: string, body: unknown, timeoutMs = 120_000): Promise<T> {
  const controller = new AbortController();
  const payload = body as { overrides?: { proxy?: ProxyPayload }; proxy?: ProxyPayload };
  const managed = payload?.overrides?.proxy?.wireproxy || payload?.proxy?.wireproxy;
  // Une ancienne version du runtime doit répondre 404, jamais lancer son
  // navigateur sans les contrôles du relais et de la résolution DNS.
  const endpoint = managed ? '/wireproxy' + path : path;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${RUNTIME_URL}${endpoint}`, {
      ...(managed && { redirect: 'error' as const }),
      method: 'POST',
      headers: runtimeHeaders(),
      body: JSON.stringify(body ?? {}),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    controller.signal.throwIfAborted();
    if (managed && (!response.ok || typeof data?.ok !== 'boolean')) {
      throw new WireGuardError('WireGuard · mettez à jour le runtime local et vérifiez le jeton et le réseau partagé');
    }
    if (!response.ok || (data && data.ok === false)) {
      const message = data?.error || `runtime HTTP ${response.status}`;
      if (managed && path === '/fetch-raw') throw new WireGuardError('WireGuard · lecture Chromium impossible');
      // Les versions précédentes du runtime n'envoyaient que le message.
      if (path === '/fetch' && (data?.challenge === true ||
          (data?.challenge === undefined && isLegacyBrowserChallenge(message)))) {
        throw new BrowserChallengeError(message);
      }
      throw new Error(message);
    }
    return data as T;
  } catch (error) {
    if (managed && error instanceof TypeError) throw new WireGuardError('WireGuard · runtime local inaccessible');
    if (controller.signal.aborted) throw new Error('Délai dépassé pour le moteur navigateur');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// ── API consommée par fetcher.ts / server.ts ────────────────────────────────

export async function fetchWithBrowser(
  tracker: TrackerConfig,
  credentials: { username: string; password: string },
): Promise<BrowserFetchResult> {
  if (isRemoteRuntimeConfigured()) {
    try {
      const result = await remotePost<BrowserFetchResult>('/fetch', {
        tracker,
        credentials,
        overrides: buildOverrides(tracker),
      });
      if (typeof result?.html !== 'string' || typeof result.url !== 'string') {
        throw new Error('Réponse invalide du moteur de collecte');
      }
      return result;
    } catch (err) {
      // Erreur de connexion au runtime (absent/injoignable) -> message clair ;
      // une erreur applicative renvoyée par le runtime est propagée telle quelle.
      if (err instanceof BrowserChallengeError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|network/i.test(msg)) {
        throw new Error(BROWSER_RUNTIME_UNAVAILABLE);
      }
      throw err;
    }
  }
  const local = await loadLocalBackend();
  return local.fetchWithBrowser(tracker, credentials);
}

export async function fetchRawHtmlWithBrowser(url: string, trackerId = '__detect__'): Promise<string> {
  if (isRemoteRuntimeConfigured()) {
    try {
      const data = await remotePost<{ html: string }>('/fetch-raw', {
        url,
        trackerId,
        proxy: browserProxy(resolveProxyForTracker(trackerId)),
      });
      return data.html || '';
    } catch (error) {
      if (error instanceof WireGuardError) throw error;
      return '';
    }
  }
  const local = await loadLocalBackend();
  return local.fetchRawHtmlWithBrowser(url, trackerId);
}

export async function closeBrowserSession(trackerId: string): Promise<void> {
  if (isRemoteRuntimeConfigured()) {
    await remotePost('/close-session', { trackerId }, 15_000).catch(() => {});
    return;
  }
  const local = await loadLocalBackend();
  await local.closeBrowserSession(trackerId);
}

export async function closeBrowserSessions(): Promise<void> {
  if (isRemoteRuntimeConfigured()) {
    await remotePost('/close-all', {}, 15_000).catch(() => {});
    return;
  }
  const local = await loadLocalBackend();
  await local.closeBrowserSessions();
}

export async function resetBrowserProfile(trackerId: string): Promise<void> {
  if (isRemoteRuntimeConfigured()) {
    await remotePost('/reset-profile', { trackerId }, 30_000);
    return;
  }
  const local = await loadLocalBackend();
  await local.resetBrowserProfile(trackerId);
}

export async function getBrowserRuntimeStatus(): Promise<BrowserRuntimeStatus> {
  const signal = AbortSignal.timeout(8_000);
  const base: BrowserRuntimeStatus = {
    mode: 'remote', configured: Boolean(process.env.BROWSER_RUNTIME_URL), available: false,
    expectedApiVersion: BROWSER_RUNTIME_API_VERSION, expectedRevision: EXPECTED_REVISION || undefined,
  };
  try {
    base.url = new URL(RUNTIME_URL).origin;
    const response = await fetch(`${RUNTIME_URL}/version`, {
      headers: RUNTIME_TOKEN ? { 'X-Browser-Runtime-Token': RUNTIME_TOKEN } : {},
      signal, redirect: 'manual',
    });
    const data = await response.json().catch(() => null);
    signal.throwIfAborted();
    if (!response.ok) return { ...base, error: `HTTP ${response.status}` };
    if (data?.ok !== true || data.runtime !== 'tracker-dashboard-browser' || !Number.isInteger(data.apiVersion)) {
      return { ...base, compatible: false, error: 'Format de réponse inattendu' };
    }
    const revision = typeof data.revision === 'string' ? data.revision : undefined;
    const apiVersion = typeof data.apiVersion === 'number' ? data.apiVersion : undefined;
    const compatible = apiVersion === BROWSER_RUNTIME_API_VERSION;
    return {
      ...base, available: compatible, runtime: data.runtime,
      playwright: typeof data.playwright === 'string' ? data.playwright : undefined,
      chromiumVersion: typeof data.chromiumVersion === 'string' ? data.chromiumVersion : undefined,
      chromiumExecutable: typeof data.chromiumExecutable === 'string' ? data.chromiumExecutable : undefined,
      apiVersion,
      compatible,
      revision,
      // Compatibilité de protocole uniquement : la révision reste informative.
      upToDate: compatible,
      cloakbrowser: (data.cloakbrowser && typeof data.cloakbrowser === 'object')
        ? data.cloakbrowser as { available: boolean; version?: string }
        : undefined,
    };
  } catch {
    return { ...base, error: signal.aborted ? 'Délai dépassé' : 'Service injoignable' };
  }
}

export async function collectReadings(input:import('./observe/rendered.js').RenderRequest){
 const response=await remotePost<{fields:import('./observe/rendered.js').Reading[]}>('/readings',input,55000)
 return response.fields
}
