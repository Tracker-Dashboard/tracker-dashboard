import { hydranosEndpoint } from '../hydranos.js';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';

export type Source = {
  id: string;
  name: string;
  type: 'prowlarr' | 'jackett' | 'qbit' | 'sab' | 'qui' | 'cross-seed' | 'enhanced';
  crossMarkers?: string;
  quiMarkers?: string;
  instanceIds?: number[];
  url: string;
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
function open(value: string) {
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
export async function connect(s: Source, signal?: AbortSignal) {
  const configured = endpoint(s.url),
    engine = s.type === 'qbit' ? hydranosEndpoint(configured) : undefined,
    url = engine?.base ?? configured,
    base = new URL(url);
  // Resolve once and connect to this exact private IPv4 address. No redirects.
  const { address } = await lookup(base.hostname, { family: 4 });
  requireValid(lan(address));
  const secret = s.secret ? open(s.secret) : '';
  let cookie = '';
  async function read(
    path: string,
    params: Record<string, string> = {},
    body?: string,
    xml = false,
  ): Promise<any> {
    const u = new URL(url + path);
    if (s.type === 'jackett') params.apikey = secret;
    u.search = new URLSearchParams(params).toString();
    const headers: Record<string, string> = {
      'User-Agent': 'TDCompare/1.0',
      Host: base.host,
      Referer: url + '/',
    };
    if (s.type === 'prowlarr' || s.type === 'qui') headers['X-Api-Key'] = secret;
    if (s.type === 'cross-seed' && path.startsWith('/api/trpc/') && secret) {
      requireValid(/^[A-Za-z0-9._%~-]+$/.test(secret));
      headers.Cookie = 'cross-seed-session=' + secret;
    }
    if (cookie) headers.Cookie = cookie;
    if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const result = await new Promise<string>((resolve, reject) => {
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
          const login = s.type === 'qbit' && body && path === '/api/v2/auth/login';
          if (status !== 200 && !(login && status === 204)) {
            res.destroy();
            reject(Error('HTTP ' + status));
            return;
          }
          if (login) {
            const cookies = res.headers['set-cookie']?.map((v) => v.split(';')[0]) || [];
            cookie = cookies.join('; ');
            if (status === 204) {
              res.resume();
              // qBittorrent 5.3 returns no body on successful login.
              if (!cookies.some((v) => /^(?:SID|QBT_SID_\d+)=[^\s;]+$/.test(v))) return reject(Error('invalid'));
              resolve('Ok.');
              return;
            }
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (b: Buffer) => {
            size += b.length;
            if (size > 32 * 1024 * 1024) res.destroy(Error('limit'));
            else chunks.push(b);
          });
          res.on('error', reject);
          res.on('end', () => resolve(Buffer.concat(chunks).toString()));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
    if (xml) return result;
    const obj = JSON.parse(result);
    requireValid(obj && obj.status !== false);
    return obj;
  }
  if (s.type === 'qbit' && s.user)
    requireValid(
      (
        await read(
          '/api/v2/auth/login',
          {},
          new URLSearchParams({ username: s.user, password: secret }).toString(),
          true,
        )
      ).trim() === 'Ok.' && cookie,
    );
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
