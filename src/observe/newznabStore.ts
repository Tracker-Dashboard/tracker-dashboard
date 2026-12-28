import { randomBytes } from 'node:crypto';
import { getDb, getJsonSetting, setJsonSetting } from '../db.js';
import { open, requireValid, seal } from './transport.js';

export const hour = 3600000, day = 24 * hour;
export type Result = { id: string; title: string; date: string };
export type Batch = { at: number; query: string; rows: Result[] };
export type Bridge = {
  owner: string;
  origin: string;
  secret: string;
};
export type Keys = { feed: string; prowlarr: string; remix: string; signing: string };
const prefix = 'usenet.bridge.';
export const config = (id: string) => getJsonSetting<Bridge | null>(prefix + id, null);
export const keys = (b: Bridge): Keys => JSON.parse(open(b.secret));
export const nextSearch = (id: string) => getJsonSetting('newznab.after.' + id, 0);
export const reserve = (id: string, until: number) => setJsonSetting('newznab.after.' + id, until);
const random = () => randomBytes(32).toString('hex');

function db() {
  const d = getDb();
  d.exec(`CREATE TABLE IF NOT EXISTS newznab_cache (
    provider TEXT, item TEXT, expires INTEGER, data TEXT NOT NULL, PRIMARY KEY(provider,item))`);
  return d;
}
export function purgeBridgeCache() {
  db().prepare('DELETE FROM newznab_cache WHERE expires<=?').run(Date.now());
}
export function readCache<T>(id: string, item: string, fallback: T): T {
  const row = db().prepare('SELECT data FROM newznab_cache WHERE provider=? AND item=? AND expires>?')
    .get(id, item, Date.now());
  return row ? JSON.parse(open(String(row.data))) : fallback;
}
export function cache(id: string, item: string, data: unknown, expires: number) {
  purgeBridgeCache();
  const d = db();
  d.prepare('INSERT OR REPLACE INTO newznab_cache VALUES(?,?,?,?)').run(id, item, expires, seal(JSON.stringify(data)));
  // Bound disk use across providers, including base64 and encryption overhead.
  d.exec(`DELETE FROM newznab_cache WHERE rowid IN
    (SELECT n FROM (SELECT rowid AS n, sum(length(data)) OVER (ORDER BY rowid DESC) AS bytes
    FROM newznab_cache WHERE item!='search') WHERE bytes>134217728)`);
}
export const batches = (id: string) => readCache<Batch[]>(id, 'search', []);
export function revoke(owner: string, source = false) {
  const d = getDb();
  for (const row of d.prepare("SELECT key FROM settings WHERE key LIKE 'usenet.bridge.%'").all()) {
    const id = String(row.key).slice(prefix.length);
    const b = config(id);
    if (!b || !(source ? b.owner.startsWith(owner + ':') : b.owner === owner)) continue;
    // Keep the reservation even if the user deletes and recreates the bridge.
    setJsonSetting(prefix + id, null);
    db().prepare('DELETE FROM newznab_cache WHERE provider=?').run(id);
  }
}

export function configure(id: string, owner: string, input: { origin: string; feed?: string; rotate?: boolean }) {
  const prev = config(id);
  requireValid(!prev || prev.owner === owner);
  const old = prev && keys(prev);
  requireValid(input.feed === undefined || typeof input.feed === 'string');
  const feed = input.feed || old?.feed;
  requireValid(typeof feed === 'string' && /^[a-zA-Z0-9_-]{6,128}$/.test(feed));
  requireValid(typeof input.origin === 'string' && input.origin.length < 512);
  const u = new URL(input.origin);
  requireValid(['http:', 'https:'].includes(u.protocol) && u.origin === input.origin.replace(/\/$/, ''));
  const k = !old || input.rotate || old.feed !== feed
    ? { feed, prowlarr: random(), remix: random(), signing: random() } : old;
  if (old && old.feed !== feed) revoke(owner);
  setJsonSetting(prefix + id, { owner, origin: u.origin, secret: seal(JSON.stringify(k)) });
}
