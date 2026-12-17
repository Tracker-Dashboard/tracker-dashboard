import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { connect, requireValid, digest, type Source } from './transport.js';
export interface Release {
  source: string;
  title: string;
  size: number | null;
  category: string;
  hash?: string;
  guid?: string;
}
export function safe(value: unknown) {
  return String(value ?? '')
    .replace(
      /(?:https?|udp|magnet):\S+|(?:apikey|passkey|password|token|cookie)\s*[:=]\s*\S+|[\w-]{30,}/gi,
      '…',
    )
    .slice(0, 180);
}
export function parseFeed(xml: string, source: string) {
  const $ = load(xml, { xml: true });
  requireValid($('rss channel').length && !$('error').length);
  const seen = new Set<string>();
  return $('item')
    .slice(0, 100)
    .toArray()
    .map((el) => {
      const node = $(el),
        attr = (n: string) => node.find('[name="' + n + '"]').attr('value');
      const hash = attr('infohash'),
        guid = node.find('guid').text(),
        size = Number(node.find('size').text() || attr('size') || node.find('enclosure').attr('length'));
      return {
        source,
        title: safe(node.find('title').text()),
        category: safe(attr('category') || node.find('category').first().text()),
        size: size > 0 ? size : null,
        hash: hash && /^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(hash) ? digest(hash) : undefined,
        guid: /^https?:\/\//i.test(guid) ? createHash('sha256').update(guid).digest('hex') : undefined,
      };
    })
    .filter((r) => {
      if (!r.title) return false;
      const id = r.hash || r.guid;
      if (!id) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}
export async function search(s: Source, id: string, query: string, cat: string, signal: AbortSignal) {
  requireValid(
    /^[\w-]+$/.test(id) &&
      id !== 'all' &&
      (s.type === 'jackett' || (s.type === 'prowlarr' && /^[1-9]\d*$/.test(id))),
  );
  const path = s.type === 'jackett' ? '/api/v2.0/indexers/' + id + '/results/torznab/api' : '/' + id + '/api';
  const { read } = await connect(s, signal);
  return parseFeed(
    await read(path, { t: 'search', q: query, limit: '100', ...(cat ? { cat } : {}) }, undefined, true),
    s.id + ':' + id,
  );
}
function tokens(s: string) {
  return new Set(
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .match(/[\p{L}\d]+/gu) || [],
  );
}
function edition(t: Set<string>) {
  return [...t]
    .filter((v) =>
      /\d|^(fr|fra|eng|english|french|vff|vfq|vfi|multi|vostfr|vo|truefrench|german|italian|spanish|extended|uncut|remastered|director|directors|theatrical|hdr|sdr|dv|web|webdl|webrip|bluray|remux|hdtv|flac|mp3|hevc|avc|aac|dts|atmos)$/.test(
        v,
      ),
    )
    .sort()
    .join(' ');
}
export function match(a: Release, b: Release, threshold: number, tolerance: number) {
  if (a.hash && b.hash) return a.hash === b.hash ? 1 : 0;
  if (a.guid && a.guid === b.guid) return 1;
  if (!a.size || !b.size || Math.abs(a.size - b.size) > tolerance * Math.max(a.size, b.size)) return 0;
  const x = tokens(a.title),
    y = tokens(b.title);
  if (x.size < 2 || y.size < 2 || edition(x) !== edition(y)) return 0;
  const score = [...x].filter((v) => y.has(v)).length / new Set([...x, ...y]).size;
  return score >= threshold ? Math.min(0.999, score) : 0;
}
// Complete linkage prevents a fuzzy intermediary from joining conflicting hashes.
export function group(items: Release[], threshold = 0.85, tolerance = 0.01) {
  const groups: { entries: Release[]; confidence: number }[] = [];
  for (const item of items) {
    let best,
      score = 0;
    for (const g of groups) {
      if (g.entries.some((e) => e.source === item.source)) continue;
      const n = Math.min(...g.entries.map((e) => match(e, item, threshold, tolerance)));
      if (n > score) {
        best = g;
        score = n;
        if (n === 1) break;
      }
    }
    if (best) {
      best.entries.push(item);
      best.confidence = Math.min(best.confidence, score);
    } else groups.push({ entries: [item], confidence: 1 });
  }
  return groups.map((g) => ({
    confidence: g.entries.length < 2 ? null : g.confidence,
    entries: g.entries.map(({ source, title, size, category }) => ({ source, title, size, category })),
  }));
}
