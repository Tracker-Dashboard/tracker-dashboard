import { createHmac, randomBytes } from 'node:crypto';

// Only the session is shared. Each caller retains its own network policy and inventory.
export type QbitResponse = { status: number; data: unknown; cookies?: string[] };
type Login = (form: string) => Promise<QbitResponse>;
type Session = { cookie: string; verified: boolean };
type Entry = {
  session?: Session;
  pending?: Promise<Session>;
  failures: number;
  retryAt: number;
  last: number;
  reason?: string;
};
const entries = new Map<string, Entry>();
const salt = randomBytes(32);
const keyFor = (base: string, user: string, password: string) =>
  createHmac('sha256', salt).update(JSON.stringify([base.replace(/\/+$/, ''), user, password])).digest('hex');

export class QbitError extends Error {}
export class QbitAuthError extends QbitError {}

export function forgetQbit(base: string, user = '', password = '') {
  entries.delete(keyFor(base, user, password));
}

function pause(entry: Entry, reason: string): never {
  entry.session = undefined;
  entry.reason = reason;
  entry.retryAt = Date.now() + Math.min(900, 30 * 2 ** Math.min(entry.failures++, 5)) * 1000;
  throw new QbitAuthError(reason);
}

function accepted(response: QbitResponse): Session {
  const { status, data, cookies = [] } = response;
  const prefix = 'qBittorrent · connexion HTTP ' + status;
  if (status === 403) throw new QbitError(prefix + ' · accès refusé, vérifier le bannissement IP et les règles WebUI');
  if (status === 401)
    throw new QbitError(prefix + ' · vérifier les identifiants WebUI, le nom d’hôte et le proxy');
  if (status === 200 && String(data).trim() === 'Fails.')
    throw new QbitError(prefix + ' · vérifier les identifiants WebUI');
  if (!(status === 204 || (status === 200 && String(data).trim() === 'Ok.')))
    throw new QbitError(prefix + ' · réponse de connexion inattendue');
  const pairs = cookies.map((v) => v.split(';')[0]).filter((v) => /^[^=;\s]+=[^;\s]+$/.test(v));
  if (!pairs.length || (status === 204 && !pairs.some((v) => /^(SID|QBT_SID_\d+)=/.test(v))))
    throw new QbitError(prefix + ' · cookie de session manquant');
  return { cookie: pairs.join('; '), verified: false };
}

export type QbitAuthMode = 'webui' | 'apiKey';

export function normalizeApiKey(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1024 || !/^[A-Za-z0-9._~+\/-]{1,1024}=*$/.test(value.trim()))
    throw new QbitAuthError('qBittorrent · saisissez la clé API seule, sans préfixe Bearer');
  return value.trim();
}

export async function qbitSession(base: string, user: string, password: string, login: Login, mode: QbitAuthMode = 'webui') {
  if (mode === 'apiKey') {
    const token = normalizeApiKey(password);
    // API keys authenticate each read directly. No cookie, login, retry or fallback.
    return async function readKey<T extends QbitResponse>(path: string, send: (cookie: string, authorization?: string) => Promise<T>): Promise<T> {
      if (!path.startsWith('/api/v2/') || path.startsWith('/api/v2/auth/'))
        throw new QbitAuthError('qBittorrent · accès par clé API indisponible');
      const label = 'qBittorrent · ' + path;
      const response = await send('', 'Bearer ' + token).catch((err) => {
        if (err instanceof QbitError) throw err;
        throw new QbitError(label + ' · requête interrompue, délai ou limite de taille dépassé');
      });
      const message = label + ' HTTP ' + response.status;
      if (response.status === 401 || response.status === 403)
        throw new QbitAuthError(message + ' · vérifier la clé API, son activation et la transmission de l’en-tête Authorization');
      if (response.status !== 200) throw new QbitError(message);
      return response;
    };
  }
  const auth = Boolean(user || password);
  const key = keyFor(base, user, password);
  const now = Date.now();
  for (const [k, item] of entries)
    if (!item.pending && now - item.last > 24 * 3600000) entries.delete(k);
  const entry: Entry = entries.get(key) ?? { failures: 0, retryAt: 0, last: now };
  entry.last = now;
  if (auth) {
    // Limit memory even when many different connection settings are tested.
    if (!entries.has(key) && entries.size >= 256) {
      const oldest = [...entries].find(([, v]) => !v.pending && v.retryAt <= now);
      if (!oldest) throw new QbitAuthError('qBittorrent · trop de connexions, réessayer plus tard');
      entries.delete(oldest[0]);
    }
    entries.delete(key);
    entries.set(key, entry);
  }

  async function acquire(): Promise<Session> {
    if (!auth) return { cookie: '', verified: false };
    if (entries.get(key) !== entry) throw new QbitAuthError('qBittorrent · session invalidée, relancer la collecte');
    if (entry.session) return entry.session;
    if (entry.pending) return entry.pending;
    if (entry.retryAt > Date.now())
      throw new QbitAuthError(entry.reason + ' · réessayer dans ' + Math.ceil((entry.retryAt - Date.now()) / 1000) + ' s');
    entry.pending = Promise.resolve()
      .then(() => login(new URLSearchParams({ username: user, password }).toString()))
      .then(accepted)
      .then((session) => (entry.session = session))
      .catch((err) => pause(entry, err instanceof QbitError ? err.message : 'qBittorrent · connexion impossible ou délai dépassé'))
      .finally(() => { entry.pending = undefined; });
    return entry.pending;
  }

  if (auth) await acquire();
  return async function get<T extends QbitResponse>(path: string, send: (cookie: string, authorization?: string) => Promise<T>): Promise<T> {
    const step: Record<string, string> = {
      '/api/v2/app/version': 'version WebUI',
      '/api/v2/torrents/info': 'liste des torrents',
      '/api/v2/sync/maindata': 'synchronisation des torrents',
      '/api/v2/torrents/trackers': 'détail des trackers',
    };
    const label = path.startsWith('/api/engines/') ? 'Hydranos · inventaire moteur'
      : 'qBittorrent · ' + (step[path] ? step[path] + ' · ' + path : 'lecture WebUI');
    for (let attempt = 0; ; attempt++) {
      const session = await acquire();
      const response = await send(session.cookie).catch((err) => {
        if (err instanceof QbitError) throw err;
        throw new QbitError(label + ' · requête interrompue, délai ou limite de taille dépassé');
      });
      const { status } = response;
      if (status === 200) {
        session.verified = true;
        if (entry.session === session) entry.failures = entry.retryAt = 0;
        return response;
      }
      const message = label + ' HTTP ' + status;
      if (status !== 401 && status !== 403) throw new QbitError(message);
      if (!auth) throw new QbitAuthError(message + ' · aucun identifiant WebUI configuré');
      // A native engine may have separate permissions. Never retry a fresh login in a loop.
      if (path.startsWith('/api/engines/')) throw new QbitError(message + ' · accès au moteur refusé');
      if (attempt || !session.verified) {
        const reason = message + (attempt ? ' · accès refusé après renouvellement' : ' · session refusée après connexion');
        if (entry.session === session) pause(entry, reason);
        throw new QbitAuthError(reason);
      }
      // A concurrent request may already have replaced this exact session.
      if (entry.session === session) entry.session = undefined;
    }
  };
}
