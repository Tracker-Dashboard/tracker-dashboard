import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveProxyForTracker, toSshConfig, usesWireGuard } from './proxy.js';
import { getSshLocalEndpoint } from './sshTunnel.js';
import { getJsonSetting } from './db.js';

// ─── Fast-path curl-impersonate ─────────────────────────────────────────────────
// curl-impersonate usurpe l'empreinte TLS/HTTP2 d'un vrai navigateur. Pour les
// trackers en mode navigateur disposant d'un cookie de session valide et dont la
// page de stats est rendue côté serveur, on tente d'abord une simple requête HTTP
// impersonee (légère, pas de Chromium). En cas d'échec on retombe sur le navigateur.

const STATUS_MARKER = '\n__CURL_HTTP_STATUS__:';

function binaryName(override?: string): string {
  // Wrapper par défaut fourni par curl-impersonate (positionne ciphers + en-têtes).
  return override || process.env.CURL_IMPERSONATE_BIN || 'curl_chrome116';
}

/** Fast-path actif ? (réglage global, défaut: actif) */
export function fastFetchEnabled(): boolean {
  return getJsonSetting('fast_fetch', true as boolean) !== false;
}

const availablePromises = new Map<string, Promise<boolean>>();
function checkAvailable(binary?: string): Promise<boolean> {
  const bin = binaryName(binary);
  let promise = availablePromises.get(bin);
  if (!promise) {
    promise = new Promise(resolve => {
      execFile(bin, ['--version'], { timeout: 5000 }, err => resolve(!err));
    });
    availablePromises.set(bin, promise);
  }
  return promise;
}

/** Réinitialise le cache de disponibilité (ex: après changement d'env). */
export function resetCurlAvailability(): void {
  availablePromises.clear();
}

function curlProxyArg(trackerId: string): string | null {
  const p = resolveProxyForTracker(trackerId);
  if (usesWireGuard(p)) throw new Error('WireGuard · curl-impersonate incompatible');
  if (!p.enabled || !p.host || !p.port) return null; // direct / désactivé
  if (p.type === 'ssh') {
    const ssh = toSshConfig(p);
    const ep = ssh ? getSshLocalEndpoint(ssh) : null;
    return ep ? `socks5h://${ep.host}:${ep.port}` : null; // tunnel pas prêt -> pas de fast-path
  }
  const auth = p.username && p.password
    ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password)}@`
    : '';
  // socks5h/socks4a -> resolution DNS cote proxy (comme nos agents socks)
  const scheme = p.type === 'socks5' ? 'socks5h' : p.type === 'socks4' ? 'socks4a' : p.type;
  return `${scheme}://${auth}${p.host}:${p.port}`;
}

export interface CurlGetOptions {
  cookie?: string;
  userAgent?: string;
  timeoutMs?: number;
}

/**
 * GET impersone. Renvoie { status, body } ou null si le binaire est absent /
 * l'appel a échoué (l'appelant retombe alors sur le navigateur).
 */
// Exécute curl-impersonate avec une liste d'arguments déjà construite (sans le
// marqueur de status ni le binaire). Renvoie { status, body } ou null si échec.
function execCurl(
  args: string[],
  timeoutMs: number,
  config: string,
  binary?: string,
): Promise<{ status: number; body: string } | null> {
  return new Promise(resolve => {
    const child = execFile(
      binaryName(binary),
      [...args, '--config', '-'],
      { timeout: timeoutMs + 2_000, maxBuffer: 20 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout) => {
        const out = typeof stdout === 'string' ? stdout : '';
        if (err && !out) { resolve(null); return; }
        const idx = out.lastIndexOf(STATUS_MARKER);
        if (idx === -1) { resolve({ status: 0, body: out }); return; }
        const body = out.slice(0, idx);
        const status = Number.parseInt(out.slice(idx + STATUS_MARKER.length).trim(), 10) || 0;
        resolve({ status, body });
      },
    );
    // Un échec précoce du processus peut fermer le pipe avant la fin de l'écriture.
    child.stdin?.on('error', () => resolve(null));
    child.stdin?.end(config);
  });
}

// Éviter les secrets dans argv. Chaque valeur occupe une seule ligne de configuration.
function curlConfig(options: [string, string][]): string {
  return options.map(([name, value]) => name + ' = ' + JSON.stringify(value) + '\n').join('');
}

export async function curlImpersonateGet(
  trackerId: string,
  url: string,
  opts: CurlGetOptions = {},
): Promise<{ status: number; body: string } | null> {
  if (!(await checkAvailable())) return null;

  const timeoutMs = opts.timeoutMs ?? 30_000;
  const args = ['-sS', '-L', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-w', `${STATUS_MARKER}%{http_code}`];
  const options: [string, string][] = [['url', url]];
  if (opts.userAgent) options.push(['user-agent', opts.userAgent]);
  if (opts.cookie) options.push(['header', `Cookie: ${opts.cookie}`]);
  const proxy = curlProxyArg(trackerId);
  if (proxy) options.push(['proxy', proxy]);
  return execCurl(args, timeoutMs, curlConfig(options));
}

export interface CurlRequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  /** Corps brut (déjà encode : form-urlencoded ou JSON selon Content-Type). */
  data?: string;
  timeoutMs?: number;
  /** 0 = ne pas suivre les redirections (équivalent maxRedirects:0 axios). Par défaut, suit (-L). */
  maxRedirects?: number;
}

/**
 * Session curl-impersonate avec jar de cookies persistant entre les requêtes
 * (-c/-b sur un fichier temporaire). Permet de rejouer un login complet
 * (page CSRF -> POST -> fetch) avec une empreinte TLS de vrai navigateur.
 * Appeler dispose() en fin de session pour supprimer le jar.
 */
export class CurlSession {
  private readonly trackerId: string;
  private readonly jarPath: string;
  private readonly binary?: string;

  constructor(trackerId: string, binary?: string) {
    this.trackerId = trackerId;
    this.binary = binary;
    this.jarPath = path.join(os.tmpdir(), `td-curl-${trackerId}-${process.pid}-${Date.now()}.jar`);
  }

  static async available(binary?: string): Promise<boolean> {
    return checkAvailable(binary);
  }

  async request(url: string, opts: CurlRequestOptions = {}): Promise<{ status: number; body: string } | null> {
    if (!(await checkAvailable(this.binary))) return null;
    const timeoutMs = opts.timeoutMs ?? 30_000;
    const args = [
      '-sS', '--max-time', String(Math.ceil(timeoutMs / 1000)),
      '-c', this.jarPath, '-b', this.jarPath,
      '-w', `${STATUS_MARKER}%{http_code}`,
    ];
    if (opts.maxRedirects !== 0) args.push('-L');
    if (opts.method === 'POST') args.push('-X', 'POST');
    const options: [string, string][] = [['url', url]];
    for (const [k, v] of Object.entries(opts.headers ?? {})) options.push(['header', `${k}: ${v}`]);
    if (opts.data != null) options.push(['data-raw', opts.data]);
    const proxy = curlProxyArg(this.trackerId);
    if (proxy) options.push(['proxy', proxy]);
    return execCurl(args, timeoutMs, curlConfig(options), this.binary);
  }

  dispose(): void {
    try { fs.unlinkSync(this.jarPath); } catch { /* déjà absent */ }
  }
}
