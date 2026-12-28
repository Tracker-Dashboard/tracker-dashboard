import axios from 'axios';
import { bridgeSites } from './newznabCatalog.js';
import { load } from 'cheerio';
import { ensureProxyReady, buildProxyConfig, loadProxySettings } from '../proxy.js';
import { requireValid } from './transport.js';
import { kingSession } from './usenetAccounts.js';
import { day, hour, type Result } from './newznabStore.js';
import type { Provider } from './newznab.js';

const website = 'https://www.nzbking.com';
export function parseKingFeed(xml: string, query: string) {
  requireValid(!/<!ENTITY/i.test(xml));
  const $ = load(xml, { xml: true });
  requireValid($('rss > channel').length === 1);
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const found = new Map<string, Result>();
  for (const item of $('rss > channel > item').toArray()) {
    const text = (name: string) => $(item).children(name).first().text().trim();
    const id = /^https:\/\/(?:www\.)?nzbking\.com\/nzb:([a-f0-9]{24})\/?$/.exec(text('link') || text('guid'))?.[1];
    if (!id || found.has(id)) continue;
    const raw = text('title').replace(/&quot;/gi, '"');
    const title = (/"([^"]+)"/.exec(raw)?.[1] || raw.replace(/\s+yEnc.*$/i, ''))
      .replace(/^\s*\[\d+\/\d+\]\s*[- ]*/, '')
      .replace(/(?:\.vol\d+[+-]\d+)?\.(?:par2|rar|r\d\d|nfo|sfv|001|nzb|zip|7z|mkv|avi|mp4|mp3|flac|m4[ab]|epub|pdf)$/i, '')
      .replace(/\s+/g, ' ').trim().slice(0, 400);
    const date = Date.parse(text('pubDate'));
    if (!title || !Number.isFinite(date) || !words.every(w => title.toLowerCase().includes(w))) continue;
    found.set(id, { id, title, date: new Date(date).toUTCString() });
    if (found.size >= 100) break;
  }
  return [...found.values()];
}

async function request(path: string, limit: number, cookie?: string) {
  await ensureProxyReady();
  const settings = loadProxySettings();
  requireValid(settings.enabled && settings.type !== 'direct');
  const proxy = buildProxyConfig(settings);
  requireValid(proxy.httpsAgent);
  const r = await axios.get(website + path, {
    ...proxy, proxy: false, headers: { 'User-Agent': 'Tracker-Dashboard/1.0', ...(cookie && { Cookie: cookie }) },
    maxRedirects: 0, timeout: 16000, responseType: 'arraybuffer', maxContentLength: limit, validateStatus: () => true,
  });
  if (r.status === 429) return null;
  requireValid(r.status === 200 && !/html/i.test(String(r.headers['content-type'] || '')));
  return Buffer.from(r.data);
}

export const kingBridge: Provider = {
  ...bridgeSites.find(p => p.id === 'nzbking')!, interval: hour, idle: 25 * day,
  probe: 'ubuntu', validId: id => /^[0-9a-f]{24}$/.test(id),
  details: id => website + '/details:' + id + '/',
  async search(query, feed) {
    const data = await request('/rss/search/?' + new URLSearchParams({ q: query, key: feed }), 2_000_000);
    return data && parseKingFeed(data.toString(), query);
  },
  async download(owner, id, active) {
    const session = await kingSession(owner);
    requireValid(active());
    return session === null ? null : request('/nzb:' + id + '/', 12_000_000, session);
  },
};
