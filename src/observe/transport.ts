import { qbitSession, forgetQbit, QbitError, type QbitAuthMode, type QbitResponse } from '../qbitSession.js';
import { hydranosEndpoint } from '../hydranos.js';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';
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
export class CollectorError extends Error {}

// Only return known messages and codes. Network errors may include a URL, key or response body.
export function collectorError(error: unknown): string {
  if (error instanceof QbitError || error instanceof CollectorError) return error.message;
  if (!(error instanceof Error)) return 'collect_failed';
  if (/^HTTP \d{3}$/.test(error.message)) return error.message;
  if (error.message === 'invalid' || error instanceof SyntaxError) return 'bad_response';
  if (error.message === 'limit') return 'response_limit';
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return 'timeout';
  const code = (error as NodeJS.ErrnoException).code || '';
  if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'ENODATA'].includes(code)) return 'dns';
  if (code === 'ECONNREFUSED') return 'refused';
  if (code === 'ETIMEDOUT') return 'timeout';
  if (['EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'EADDRNOTAVAIL'].includes(code)) return 'unreachable';
  if (['ECONNRESET', 'EPIPE', 'ECONNABORTED'].includes(code)) return 'disconnected';
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return 'tls';
  if (code.startsWith('HPE_')) return 'bad_response';
  if (error instanceof AggregateError && error.errors.length) return collectorError(error.errors[0]);
  return 'collect_failed';
}

export function endpoint(value: string) {
  if (!URL.canParse(value)) throw new CollectorError('bad_url');
  const u = new URL(value);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || /[?#]/.test(u.href))
    throw new CollectorError('bad_url');
  return u.href.replace(/\/+$/, '');
}

// Keep the same DNS answers throughout a sample, including the login. Node handles literal
// IPs directly and can try both families for names such as localhost. Preserve Host and TLS SNI.
function connectionOptions() {
  let answers: Promise<LookupAddress[]> | undefined;
  const resolve: LookupFunction = (name, options, done) => {
    answers ??= lookup(name, { all: true });
    answers.then(
      (list) => options.all ? done(null, list) : done(null, list[0].address, list[0].family),
      (error) => done(error, []),
    );
  };
  return { autoSelectFamily: true, lookup: resolve };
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
  const network = connectionOptions();
  let secret = '';
  try {
    if (s.secret) secret = open(s.secret);
  } catch {
    throw new CollectorError('secret_unavailable');
  }
  async function request(
    path: string,
    params: Record<string, string> = {},
    body?: string,
    cookie = '',
    authorization?: string,
  ): Promise<QbitResponse> {
    const u = new URL(url + path);
    requireValid(u.origin === base.origin);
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
          ...network,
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
    }).catch((error) => {
      if (s.type === 'qbit') throw new QbitError(collectorError(error));
      throw error;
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
