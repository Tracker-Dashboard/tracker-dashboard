import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { SaxesParser } from 'saxes';
import { getJsonSetting, setJsonSetting } from '../db.js';
import { requireValid } from './transport.js';
import { bridgeAccount } from './usenet.js';
import { basePath } from './newznabCatalog.js';
import { kingBridge } from './kingBridge.js';
import {
  batches, cache, config, configure, day, hour, keys, nextSearch,
  purgeBridgeCache, readCache, reserve, revoke, type Bridge, type Result,
} from './newznabStore.js';

// Adapters own the fixed upstream origin, account flow and result mapping.
// null signals an upstream quota refusal. Exceptions never reach a client.
export type Provider = {
  id: string; name: string; host: string; interval: number; idle?: number; probe: string;
  validId: (id: string) => boolean;
  details: (id: string) => string;
  search: (query: string, feed: string) => Promise<Result[] | null>;
  download: (owner: string, id: string, active: () => boolean) => Promise<Buffer | null>;
};
const providers: Provider[] = [kingBridge];

function active(p: Provider, b: Bridge) {
  return config(p.id)?.secret === b.secret && bridgeAccount(b.owner, p.host);
}

export function bridgeAction(input: {
  provider: string; key: string; operation: string; origin: string; feed?: string;
}) {
  const p = providers.find(p => p.id === input.provider);
  requireValid(p && typeof input.key === 'string');
  const current = config(p.id);
  if (input.operation === 'disable') {
    requireValid(current?.owner === input.key);
    revoke(input.key);
    return { enabled: false };
  }
  const ready = bridgeAccount(input.key, p.host);
  if (input.operation === 'status' && current?.owner !== input.key)
    return { enabled: false, occupied: !!current, paused: !ready, next: nextSearch(p.id) };
  requireValid(ready || input.operation === 'status');
  if (input.operation === 'save' || input.operation === 'rotate') {
    requireValid(input.operation !== 'rotate' || current);
    configure(p.id, input.key, { origin: input.origin, feed: input.feed, rotate: input.operation === 'rotate' });
  } else requireValid(input.operation === 'status' || input.operation === 'show');
  const b = config(p.id);
  requireValid(b && b.owner === input.key);
  const reveal = input.operation !== 'status' && keys(b);
  return {
    enabled: true, paused: !ready, origin: b.origin, url: b.origin + basePath(p.id), next: nextSearch(p.id),
    ...(reveal && { prowlarr: reveal.prowlarr, remix: reveal.remix }),
  };
}

class Reject extends Error {
  constructor(readonly status: number, readonly retry = 0) { super(); }
}
const equal = (a: unknown, b: string) => typeof a === 'string' && a.length === b.length &&
  /^[0-9a-f]+$/.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sign = (secret: string, id: string, exp: string) =>
  createHmac('sha256', secret).update(id + ':' + exp).digest('hex');
const escape = (v: string) => v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const pendingSearch = new Map<string, { query: string; version: string; job: Promise<Result[]> }>();
async function search(p: Provider, b: Bridge, text: string, probe: boolean) {
  const now = Date.now(), previous = batches(p.id);
  if (probe && previous.length) return previous.find(x => x.rows.length)?.rows || [];
  const query = probe ? p.probe : text;
  const hit = previous.find(x => x.query === query && now - x.at < day);
  if (hit) return hit.rows;
  const pending = pendingSearch.get(p.id);
  if (pending?.query === query && pending.version === b.secret) return pending.job;
  const wait = nextSearch(p.id) - now;
  if (wait > 0 || pending) throw new Reject(429, Math.max(1, Math.ceil(wait / 1000)));
  // Reserve before any await. The reservation survives restarts and key changes.
  reserve(p.id, now + p.interval);
  const job = (async () => {
    const rows = await p.search(query, keys(b).feed);
    if (!rows) {
      reserve(p.id, Date.now() + day);
      throw new Reject(429, 86400);
    }
    requireValid(active(p, b) && rows.every(r => p.validId(r.id)));
    const recent = previous.filter(x => x.query !== query && now - x.at < 2 * day);
    cache(p.id, 'search', [{ at: now, query, rows }, ...recent].slice(0, 49), now + 30 * day);
    return rows;
  })();
  pendingSearch.set(p.id, { query, version: b.secret, job });
  try { return await job; } finally { pendingSearch.delete(p.id); }
}

export function validateNZB(data: Buffer) {
  requireValid(data.length <= 12_000_000);
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(data);
  requireValid(!/<!ENTITY/i.test(xml));
  const parser = new SaxesParser({ xmlns: true });
  const stack: string[] = [];
  let segment = false;
  parser.on('opentag', tag => {
    if (!stack.length) requireValid(tag.local === 'nzb' && (!tag.uri || tag.uri === 'http://www.newzbin.com/DTD/2003/nzb'));
    requireValid(stack.length < 32);
    stack.push(tag.local);
  });
  const value = (text: string) => {
    if (stack.length === 4 && stack.join('/') === 'nzb/file/segments/segment' && text.trim()) segment = true;
  };
  parser.on('text', value);
  parser.on('cdata', value);
  parser.on('closetag', () => { stack.pop(); });
  parser.write(xml).close();
  requireValid(segment);
}

const pendingDownload = new Map<string, { id: string; version: string; job: Promise<Buffer> }>();
async function download(p: Provider, b: Bridge, id: string) {
  if (!p.validId(id)) throw new Reject(404);
  const item = 'nzb:' + id;
  const cached = readCache<string | null>(p.id, item, null);
  if (cached) return Buffer.from(cached, 'base64');
  if (!batches(p.id).some(batch => batch.rows.some(r => r.id === id))) throw new Reject(404);
  const pending = pendingDownload.get(p.id);
  if (pending?.id === id && pending.version === b.secret) return pending.job;
  const marker = 'newznab.download.' + p.id;
  const wait = getJsonSetting(marker, 0) - Date.now();
  if (pending || wait > 0) throw new Reject(429, Math.max(1, Math.ceil(wait / 1000)));
  setJsonSetting(marker, Date.now() + 300000);
  const job = (async () => {
    const data = await p.download(b.owner, id, () => active(p, b));
    if (!data) {
      setJsonSetting(marker, Date.now() + hour);
      throw new Reject(429, 3600);
    }
    requireValid(active(p, b));
    validateNZB(data);
    cache(p.id, item, data.toString('base64'), Date.now() + day);
    setJsonSetting(marker, Date.now() + 5000);
    return data;
  })();
  pendingDownload.set(p.id, { id, version: b.secret, job });
  try { return await job; } finally { pendingDownload.delete(p.id); }
}

function render(p: Provider, b: Bridge, results: Result[], offset: number, limit: number) {
  const exp = String(Date.now() + day), secret = keys(b).signing;
  const items = results.slice(offset, offset + limit).map(row => {
    const details = escape(p.details(row.id));
    const url = escape(b.origin + basePath(p.id) + '/nzb/' + row.id + '/' + exp + '/' + sign(secret, row.id, exp) + '.nzb');
    return `<item><title>${escape(row.title)}</title><guid isPermaLink="true">${details}</guid>
      <comments>${details}</comments><pubDate>${escape(row.date)}</pubDate><link>${url}</link>
      <category>8000</category><newznab:attr name="category" value="8000"/>
      <enclosure url="${url}" type="application/x-nzb" length="0"/></item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/">
    <channel><title>${escape(p.name)}</title><description>Newznab</description><link>${escape(b.origin)}</link>
    <newznab:response offset="${offset}" total="${results.length}"/>${items.join('')}</channel></rss>`;
}
async function route(req: Request, res: Response) {
  const match = /^\/([a-z0-9-]+)\/(?:api\/?|nzb\/([a-zA-Z0-9_-]{1,128})\/(\d{13})\/([a-f0-9]{64})\.nzb)$/.exec(req.path);
  const p = providers.find(x => x.id === match?.[1]);
  const b = p && config(p.id);
  if (!match || !p || !b || req.method !== 'GET') throw new Reject(404);
  const k = keys(b), q = req.query;
  let id = match[2];
  if (id) {
    if (Number(match[3]) <= Date.now() || !equal(match[4], sign(k.signing, id, match[3]))) throw new Reject(403);
  } else {
    if (!equal(q.apikey, k.prowlarr) && !equal(q.apikey, k.remix)) throw new Reject(401);
    if (q.t === 'get') {
      if (typeof q.id !== 'string' || !q.id) throw new Reject(400);
      id = q.id;
    }
  }
  if (!active(p, b)) throw new Reject(503);
  if (id) {
    const data = await download(p, b, id);
    requireValid(active(p, b));
    res.attachment(p.id + '-' + id + '.nzb').type('application/x-nzb').send(data);
    return;
  }
  if (q.t === 'caps') {
    res.type('application/xml').send(`<caps><server title="${escape(p.name)}" version="1.0"/>
      <limits max="100" default="50"/><registration available="no" open="no"/>
      <searching><search available="yes" supportedParams="q"/><tv-search available="no"/>
      <movie-search available="no"/><audio-search available="no"/><book-search available="no"/></searching>
      <categories><category id="8000" name="Other"/></categories></caps>`);
    return;
  }
  if (q.t !== 'search' || (q.q != null && typeof q.q !== 'string')) throw new Reject(400);
  const query = (q.q || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const offset = Number(q.offset ?? 0), limit = Math.min(100, Number(q.limit ?? 50));
  if (query.length > 180 || (query && !/[\p{L}\p{N}]/u.test(query)) || !Number.isSafeInteger(offset) ||
      offset < 0 || !Number.isInteger(limit) || limit < 1) throw new Reject(400);
  const probe = !query || (query === 'test' && limit === 1);
  const results = !q.cat || String(q.cat).split(',').includes('8000') ? await search(p, b, query, probe) : [];
  requireValid(active(p, b));
  res.type('application/rss+xml').send(render(p, b, results, offset, limit));
}

export function installNewznab(app: Express, configured: () => boolean) {
  app.use('/newznab', async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    try {
      if (!configured()) throw new Reject(401);
      await route(req, res);
    } catch (e) {
      if (res.headersSent) return;
      const { status, retry } = e instanceof Reject ? e : new Reject(502);
      if (retry) res.set('Retry-After', String(retry));
      const code = status === 401 || status === 403 ? 100 : status === 429 ? 910 : 900;
      res.status(status).type('application/xml').send(`<error code="${code}" description="Newznab HTTP ${status}"/>`);
    }
  });
  setInterval(() => {
    try {
      purgeBridgeCache();
      if (!configured() || getJsonSetting('presentationMode', { enabled: false }).enabled) return;
      for (const p of providers) {
        const b = config(p.id), next = nextSearch(p.id);
        if (b && p.idle && next && Date.now() - next + p.interval >= p.idle && active(p, b))
          void search(p, b, p.probe, false).catch(() => {});
      }
    } catch { /* Retry maintenance next hour without logging private data. */ }
  }, hour).unref();
}
