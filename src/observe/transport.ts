import { qbitSession, forgetQbit, QbitError, type QbitAuthMode, type QbitResponse } from '../qbitSession.js';
import { hydranosEndpoint } from '../hydranos.js';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';

export type Source = {
  id: string;
  name: string;
  type: 'prowlarr' | 'jackett' | 'qbit' | 'sab' | 'qui' | 'cross-seed' | 'enhanced' | 'autobrr';
  crossMarkers?: string;
  quiMarkers?: string;
  instanceIds?: number[];
  url: string;
  authMode?: QbitAuthMode;
  user: string;
  secret: string;
  enabled: boolean;
  minutes: number;
};
export const digest = (v: string) => createHash('sha256').update(v.toLowerCase()).digest('hex');
export function requireValid(condition: unknown): asserts condition {
  if (!condition) throw Error('invalid');
}
function key() {
  const file = 'config/observe.key';
  if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' });
  return fs.readFileSync(file);
}
export function seal(value: string) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', key(), iv);
  return Buffer.concat([iv, c.update(value, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
export function open(value: string) {
  const b = Buffer.from(value, 'base64'),
    c = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  c.setAuthTag(b.subarray(-16));
  return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString();
}
export function endpoint(value: string) {
  const u = new URL(value);
  requireValid(
    ['http:', 'https:'].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      /^[/a-zA-Z0-9._-]+$/.test(u.pathname) &&
      !['22', '2375', '2376', '11211', '6379', '6443'].includes(u.port),
  );
  return u.href.replace(/\/+$/, '');
}
export function lan(ip: string) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) && !ip.endsWith('.255');
}
export function forgetSourceSession(s: Source) {
  if (s.type !== 'qbit' || s.authMode === 'apiKey') return;
  try {
    const configured = endpoint(s.url);
    forgetQbit(hydranosEndpoint(configured)?.base ?? configured, s.user || '', s.secret ? open(s.secret) : '');
  } catch {
    // A missing decryption key must not prevent removing or repairing a collector.
  }
}
export async function connect(s: Source, signal?: AbortSignal) {
  const configured = endpoint(s.url),
    engine = s.type === 'qbit' ? hydranosEndpoint(configured) : undefined,
    url = engine?.base ?? configured,
    base = new URL(url);
  // Resolve once and connect to this exact private IPv4 address. No redirects.
  const { address } = await lookup(base.hostname, { family: 4 });
  requireValid(lan(address));
  const secret = s.secret ? open(s.secret) : '';
  async function request(
    path: string,
    params: Record<string, string> = {},
    body?: string,
    cookie = '',
    authorization?: string,
  ): Promise<QbitResponse> {
    const u = new URL(url + path);
    if (s.type === 'jackett') params.apikey = secret;
    u.search = new URLSearchParams(params).toString();
    const headers: Record<string, string> = {
      'User-Agent': 'TDCompare/1.0',
      Host: base.host,
      Referer: url + '/',
    };
    if (s.type === 'prowlarr' || s.type === 'qui') headers['X-Api-Key'] = secret;
    if (s.type === 'autobrr') headers['X-API-Token'] = secret;
    if (s.type === 'cross-seed' && path.startsWith('/api/trpc/') && secret) {
      requireValid(/^[A-Za-z0-9._%~-]+$/.test(secret));
      headers.Cookie = 'cross-seed-session=' + secret;
    }
    if (authorization) headers.Authorization = authorization;
    else if (cookie) headers.Cookie = cookie;
    if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    return new Promise<QbitResponse>((resolve, reject) => {
      const req = (u.protocol === 'https:' ? https : http).request(
        u,
        {
          agent: false,
          headers,
          method: body ? 'POST' : 'GET',
          family: 4,
          lookup: (_h, _o, cb) => cb(null, address, 4),
          signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]),
        },
        (res) => {
          const status = res.statusCode || 0;
          const cookies = res.headers['set-cookie'];
          if (status !== 200) {
            res.destroy();
            resolve({ status, cookies, data: '' });
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (b: Buffer) => {
            size += b.length;
            if (size > 32 * 1024 * 1024) res.destroy(Error('limit'));
            else chunks.push(b);
          });
          res.on('error', reject);
          res.on('end', () => resolve({ status, cookies, data: Buffer.concat(chunks).toString() }));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }
  const get = s.type === 'qbit'
    ? await qbitSession(url, s.user || '', secret, (form) => request('/api/v2/auth/login', {}, form), s.authMode)
    : undefined;
  async function read(path: string, params: Record<string, string> = {}, body?: string, xml = false): Promise<any> {
    const response = get
      ? await get(path, (cookie, authorization) => request(path, params, undefined, cookie, authorization))
      : await request(path, params, body);
    if (response.status !== 200) throw Error('HTTP ' + response.status);
    if (xml) return response.data;
    try {
      const obj = JSON.parse(String(response.data));
      requireValid(obj && obj.status !== false);
      return obj;
    } catch (error) {
      if (get) throw new QbitError('qBittorrent · ' + path + ' · réponse JSON invalide');
      throw error;
    }
  }
  return {
    engine,
    read,
    sab: (mode: string, start = 0) =>
      read(
        '/api',
        {},
        new URLSearchParams({
          mode,
          output: 'json',
          apikey: secret,
          start: String(start),
          limit: '250',
        }).toString(),
      ),
  };
}
export type Client = Awaited<ReturnType<typeof connect>>;
