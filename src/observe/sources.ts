import { bridgeHost } from './newznabCatalog.js';
import { autobrr } from './autobrr.js';
import { classifier, crossSeed, dedup, enhanced, details } from './cross.js';
import { engineHashes } from '../hydranos.js';
import { announceAccountKey } from './announce.js';
import { getJsonSetting } from '../db.js';
import { load } from 'cheerio';
import { digest, requireValid, type Client, type Source } from './transport.js';
import { safe } from './compare.js';
export type Entry = {
  id: string;
  name: string;
  protocol: string;
  host?: string;
  disabled?: boolean;
  until?: number;
  limit?: number;
  grabLimit?: number;
  vipExpiration?: string;
  hours?: number;
};
export type Event = {
  key: string;
  at: number;
  kind: string;
  idx?: string;
  app?: string;
  ok?: boolean;
  ms?: number;
  results?: number;
  down?: number;
  up?: number;
  ref?: string;
  title?: string;
  category?: string;
  host?: string;
  origin?: string;
  cached?: boolean;
  code?: string;
};
type Meter = { down?: number; up?: number; seed: boolean; error: boolean };
export type State = {
  page?: number;
  total?: number;
  latest?: number;
  meters?: Record<string, Meter>;
  native?: any;
  statsAt?: number;
};
export type Sample = {
  autobrr?: Awaited<ReturnType<typeof autobrr>>;
  crossReady?: boolean;
  xs?: Awaited<ReturnType<typeof crossSeed>>;
  enhanced?: Awaited<ReturnType<typeof enhanced>>;
  dedup?: Awaited<ReturnType<typeof dedup>>;

  qui?: { runs: QuiRun[]; truncated: boolean };
  events: Event[];
  catalog: Entry[];
  state: State;
  live?: any[];
  version?: string;
  providers?: any[];
  speed?: number;
};
export const hour = 3600000,
  day = 24 * hour;
const num = (x: any) =>
  x !== null && x !== '' && Number.isFinite(Number(x)) && Number(x) >= 0 ? Number(x) : undefined;
function domain(input: string) {
  try {
    const u = new URL(input);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}
function identifier(input: unknown) {
  return typeof input === 'string' && /^[\w-]{8,128}$/.test(input) ? digest(input) : undefined;
}
const fingerprint = (v: string) => digest(v).slice(0, 12);
export function history(x: any): Event | null {
  const d = x.data || {},
    at = Date.parse(x.date);
  const kind: Record<string, string> = {
    indexerQuery: 'search',
    indexerRss: 'rss',
    releaseGrabbed: 'grab',
    indexerAuth: 'auth',
    indexerInfo: 'info',
  };
  if (!Object.hasOwn(kind, x.eventType)) return null;
  requireValid(
    Number.isFinite(at) &&
      Number.isInteger(x.id) &&
      Number.isInteger(x.indexerId) &&
      typeof x.successful === 'boolean',
  );
  const app = safe(d.source || d.userAgent).split('/')[0];
  return {
    key: String(x.id) + '@' + at,
    at,
    idx: String(x.indexerId),
    kind: kind[x.eventType],
    app,
    ok: x.successful,
    ms: d.cached === '1' ? undefined : num(d.elapsedTime),
    cached: d.cached == null ? undefined : d.cached === '1',
    results: num(d.queryResults),
    host: d.host ? fingerprint(d.host) : undefined,
    category: safe(d.categories),
    title: safe(d.grabTitle),
    ref: identifier(x.downloadId) || identifier(d.infoHash),
    code: num(d.statusCode)?.toString(),
  };
}
async function prowlarr(c: Client, old: State, cut: number, test: boolean): Promise<Sample> {
  const get = (p: string, params?: Record<string, string>) => c.read('/api/v1/' + p, params);
  const version = safe((await get('system/status')).version);
  const indexers = await get('indexer'),
    statuses = await get('indexerstatus');
  requireValid(version && Array.isArray(indexers) && Array.isArray(statuses));
  const catalog = indexers.map((x) => {
    const field = (k: string) => x.fields?.find((f: any) => f.name === 'baseSettings.' + k)?.value ??
      x.fields?.find((f: any) => f.name === k)?.value;
    const expiry = String(field('vipExpiration') || '').slice(0, 10);
    const st = statuses.find((v) => v.indexerId === x.id);
    return {
      id: String(x.id),
      name: safe(x.name),
      protocol: safe(x.protocol),
      disabled: !x.enable,
      host: bridgeHost(field('baseUrl')) ?? domain(field('baseUrl') || x.indexerUrls?.[0]),
      until: Date.parse(st?.disabledTill) || undefined,
      vipExpiration: /^\d{4}-\d{2}-\d{2}$/.test(expiry) && Number.isFinite(Date.parse(expiry)) ? expiry : undefined,
      limit: num(field('queryLimit')) || undefined,
      grabLimit: num(field('grabLimit')) || undefined,
      hours: num(field('limitsUnit')) === 1 ? 1 : 24,
    };
  });
  const events: Event[] = [],
    state = { ...old };
  const pageSize = 500;
  const page = async (p: number) => {
    const r = await get('history', {
      page: String(p),
      pageSize: String(pageSize),
      sortKey: 'date',
      sortDirection: 'descending',
    });
    requireValid(Array.isArray(r.records) && Number.isInteger(r.totalRecords));
    for (const x of r.records) {
      const e = history(x);
      if (e && e.at >= cut) events.push(e);
    }
    return r;
  };
  const head = await page(1);
  requireValid(!head.records.length || events.length || Date.parse(head.records[0].date) < cut);
  if (!test) {
    const shift = Math.max(0, head.totalRecords - (old.total ?? head.totalRecords));
    let next = old.page ? old.page + Math.floor(shift / pageSize) : 2;
    const within = (r: any) => r.records.length === pageSize && Date.parse(r.records.at(-1).date) >= cut;
    let last = head;
    // Always refresh the head. Catch up on interrupted polls before continuing the archive.
    let p = 2;
    while (old.latest && p <= 5 && within(last) && Date.parse(last.records.at(-1).date) >= old.latest)
      last = await page(p++);
    if (old.latest && within(last) && Date.parse(last.records.at(-1).date) >= old.latest) next = p;
    else if (!old.page && old.latest) next = 0;
    if (next && within(head)) {
      next = Math.max(next, p);
      for (let i = 0; i < 3; i++) {
        const r = await page(next++);
        if (!within(r)) {
          next = 0;
          break;
        }
      }
    } else next = 0;
    state.page = next;
    state.total = head.totalRecords;
    state.latest = Date.parse(head.records[0]?.date) || old.latest;
    if (!old.statsAt || Date.now() - old.statsAt >= hour) {
      state.statsAt = Date.now();
      try {
        const n = await get('indexerstats', {
          startDate: new Date(state.statsAt - hour).toISOString(),
          endDate: new Date(state.statsAt).toISOString(),
        });
        state.native = {
          indexers: n.indexers.map((x: any) => ({
            id: String(x.indexerId),
            queries: num(x.numberOfQueries),
            grabs: num(x.numberOfGrabs),
            ms: num(x.averageResponseTime),
          })),
          agents: n.userAgents.map((a: any) => ({
            name: safe(a.userAgent).split('/')[0],
            queries: num(a.numberOfQueries),
          })),
          hosts: n.hosts.map((a: any) => ({
            name: fingerprint(String(a.host)),
            queries: num(a.numberOfQueries),
          })),
        };
      } catch {
        state.native = null;
      }
    }
  }
  return { catalog, events, state, version };
}
async function jackett(c: Client): Promise<Sample> {
  const xml = await c.read(
    '/api/v2.0/indexers/all/results/torznab/api',
    { t: 'indexers', configured: 'true' },
    undefined,
    true,
  );
  const $ = load(xml, { xml: true });
  requireValid($('indexers').length);
  const catalog = $('indexer')
    .toArray()
    .map((el) => ({
      id: $(el).attr('id') || '',
      name: safe($(el).find('title').first().text()),
      protocol: 'torrent',
      host: domain($(el).find('link').first().text()),
    }))
    .filter((x) => /^[\w-]+$/.test(x.id));
  return { events: [], catalog, state: {} };
}
export function torrentSample(r: any, old: State, cut: number, now = Date.now()): Sample {
  requireValid(r.full_update && r.torrents && typeof r.torrents === 'object' && !Array.isArray(r.torrents));
  const manual = new Map<string, string>(
    (getJsonSetting<any>('beta_settings', {}).accountAnnounceMappings || []).map((a: any) => [
      a.key,
      a.trackerId,
    ]),
  );
  const hosts = new Map<string, Set<string>>(),
    meters: Record<string, Meter> = {},
    events: Event[] = [],
    live: any[] = [];
  for (const [url, ids] of Object.entries(r.trackers || {})) {
    const host = domain(url);
    if (!host || !Array.isArray(ids)) continue;
    const account = manual.size ? manual.get(announceAccountKey(url).key) : undefined;
    for (const h of ids) {
      if (!hosts.has(h)) hosts.set(h, new Set());
      hosts.get(h)!.add(account ? 'account:' + account : host);
    }
  }
  for (const [hash, x] of Object.entries<any>(r.torrents)) {
    const ref = identifier(hash);
    requireValid(ref);
    const names = [...(hosts.get(hash) || [])].sort();
    if (!names.length && x.trackers_count === 1 && domain(x.tracker)) names.push(domain(x.tracker));
    if (x.trackers_count > 1 && !r.trackers) names.push('ambiguous', 'unknown');
    const idx = names.length ? names.join('|') : '';
    const seed = /^(uploading|stalledUP|forcedUP)$/.test(x.state);
    const error = /^(error|missingFiles)$/.test(x.state);
    const down = num(x.downloaded),
      up = num(x.uploaded),
      added = num(x.added_on);
    const key = ref + '@' + (added || 0),
      prev = old.meters?.[key];
    meters[key] = { down, up, seed, error };
    const base = { ref, idx, title: safe(x.name), category: safe(x.category) };
    const event = (kind: string, at: number, extra: Partial<Event> = {}) => {
      if (at >= cut && at <= now) events.push({ ...base, kind, at, key: key + kind + at, ...extra });
    };
    if (added) event('start', added * 1000);
    if (x.completion_on > 0 && x.progress === 1) event('done', x.completion_on * 1000);
    if (seed && !prev?.seed) event('seed', now);
    if (error && !prev?.error) event('error', now);
    const delta = (v?: number, p?: number) => (v != null && p != null && v >= p ? v - p : undefined);
    const d = delta(down, prev?.down),
      u = delta(up, prev?.up);
    if (d || u) event('transfer', now, { down: d, up: u });
    live.push({
      ref,
      added: added ? added * 1000 : undefined,
      idx,
      category: base.category,
      tags: safe(x.tags),
      seed,
      error,
      active: x.dlspeed > 0 || x.upspeed > 0,
      loading: /^(downloading|forcedDL|stalledDL|metaDL)$/.test(x.state),
      storage: num(x.completed),
      seconds: num(x.seeding_time),
      down,
      up,
      ds: num(x.dlspeed),
      us: num(x.upspeed),
    });
  }
  // Record a measured zero once per instance, without storing one idle row per torrent.
  if (
    !events.some((e) => e.kind === 'transfer') &&
    live.length &&
    Object.keys(meters).every((k) => {
      const p = old.meters?.[k],
        v = meters[k];
      return p && p.up != null && p.down != null && p.up === v.up && p.down === v.down;
    })
  )
    events.push({ key: 'idle' + Math.floor(now / hour), kind: 'transfer', at: now, up: 0, down: 0 });
  return { events, catalog: [], state: { meters }, live };
}
async function sabnzbd(c: Client, old: State, cut: number, test: boolean): Promise<Sample> {
  const version = safe((await c.sab('version')).version),
    q = (await c.sab('queue')).queue;
  requireValid(version && Array.isArray(q?.slots));
  const events: Event[] = [],
    state = { ...old },
    now = Date.now();
  for (const x of q.slots) {
    const ref = identifier(x.nzo_id);
    if (ref)
      events.push({
        key: ref + 'start',
        at: now,
        kind: 'start',
        ref,
        title: safe(x.filename),
        category: safe(x.cat),
      });
  }
  let start = 0;
  for (let i = 0; i < (test ? 1 : 4); i++) {
    const h = (await c.sab('history', start)).history;
    requireValid(Array.isArray(h?.slots));
    for (const x of h.slots) {
      const ref = identifier(x.nzo_id),
        at = Number(x.completed) * 1000;
      if (!ref || !(at >= cut && at <= now + 300000) || !['Completed', 'Failed'].includes(x.status)) continue;
      const kind = x.status === 'Completed' ? 'done' : 'failed';
      events.push({
        key: ref + kind + at,
        at,
        kind,
        ref,
        title: safe(x.name),
        // Never keep the download URL or its credentials.
        host: domain(x.url) ? fingerprint(domain(x.url)) : undefined,
        category: safe(x.category || x.cat),
        ms: num(x.download_time) != null ? x.download_time * 1000 : undefined,
        down: num(x.downloaded),
        code:
          kind === 'failed'
            ? /repair|par2/i.test(x.fail_message)
              ? 'PAR2'
              : /unpack/i.test(x.fail_message)
                ? 'UNPACK'
                : 'SAB'
            : undefined,
      });
    }
    if (!i) {
      state.total = Number(h.noofslots);
      const shift = Math.max(0, state.total! - (old.total || 0));
      if (old.total != null && !old.page && shift < 250) {
        start = 0;
        break;
      }
      start = old.page && shift < 250 ? old.page + shift : 250;
    } else start += 250;
    if (h.slots.length < 250 || start >= h.noofslots || h.slots.at(-1)?.completed * 1000 < cut) {
      start = 0;
      break;
    }
  }
  state.page = start;
  let providers;
  try {
    const stats = await c.sab('server_stats');
    providers = Object.entries<any>(stats.servers).map(([k, v]) => ({
      name: fingerprint(k),
      day: num(v.day),
      total: num(v.total),
    }));
  } catch {}
  return {
    events,
    catalog: [],
    state,
    version,
    providers,
    speed: num(q.kbpersec) != null ? q.kbpersec * 1024 : undefined,
    live: q.slots.map((x: any) => ({ category: safe(x.cat), loading: true })),
  };
}
export async function collect(s: Source, c: Client, old: State, cut: number, test = false): Promise<Sample> {
  switch (s.type) {
    case 'autobrr':
      return { events: [], catalog: [], state: {}, autobrr: await autobrr(c) };
    case 'cross-seed':
      return { events: [], catalog: [], state: {}, xs: await crossSeed(c, !!s.secret) };
    case 'enhanced':
      return { events: [], catalog: [], state: {}, enhanced: await enhanced(c) };
    case 'qui':
      return qui(s, c);
    case 'jackett':
      return jackett(c);
    case 'prowlarr':
      return prowlarr(c, old, cut, test);
    case 'sab':
      return sabnzbd(c, old, cut, test);
    case 'qbit': {
      const version = await c.read('/api/v2/app/version', {}, undefined, true);
      requireValid(/^v?\d+\.\d+/.test(version));
      const snapshot = await c.read('/api/v2/sync/maindata', { rid: '0' });
      if (c.engine) {
        const hashes = engineHashes(await c.read(c.engine.path));
        requireValid(
          snapshot.torrents && typeof snapshot.torrents === 'object' && !Array.isArray(snapshot.torrents),
        );
        snapshot.torrents = Object.fromEntries(
          Object.entries(snapshot.torrents).filter(([hash]) => hashes.has(hash.toLowerCase())),
        );
        requireValid(Object.keys(snapshot.torrents).length === hashes.size);
        // Hydranos supplies the primary announce URL per torrent, without a tracker map.
        const trackers: Record<string, string[]> = Object.create(null);
        for (const [hash, row] of Object.entries<any>(snapshot.torrents)) {
          if (domain(row.tracker)) (trackers[row.tracker] ??= []).push(hash);
        }
        snapshot.trackers = trackers;
      }
      const sample = torrentSample(snapshot, old, cut);
      const classify = classifier(s);
      const origins = new Map<string, string>();
      for (const row of sample.live || []) {
        row.origin = classify(row.category, row.tags);
        if (row.origin) origins.set(row.ref, row.origin);
        delete row.ref;
      }
      for (const event of sample.events)
        if (event.kind === 'transfer' && event.ref) event.origin = origins.get(event.ref);
      return {
        ...sample,
        crossReady: true,
        dedup: c.engine ? await dedup(c) : undefined,
        version: safe(version),
      };
    }
  }
}

// A bounded snapshot replaces the previous one: active runs can change between polls.
type QuiRun = {
  id?: number;
  details?: Awaited<ReturnType<typeof details>>;
  instance: number;
  at: number;
  status: string;
  dry: boolean;
  examined: number;
  matches: number;
  added: number;
  failed: number;
  skipped: number;
};
async function qui(s: Source, c: Client): Promise<Sample> {
  const runs: QuiRun[] = [];
  let truncated = false;
  const count = (value: unknown) => {
    requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
    return value;
  };
  for (const instance of [0, ...(s.instanceIds || [])]) {
    const params: Record<string, string> = { limit: '100' };
    if (instance) params.instanceId = String(instance);
    const page = await c.read(instance ? '/api/cross-seed/search/runs' : '/api/cross-seed/runs', params);
    requireValid(Array.isArray(page?.runs) && page.runs.length <= 100);
    truncated ||= page.hasOlder === true;
    for (const r of page.runs) {
      const at = Date.parse(r.startedAt);
      requireValid(Number.isFinite(at) && (!instance || r.instanceId === instance));
      requireValid(instance || typeof r.dryRun === 'boolean');
      const dry = r.dryRun === true;
      runs.push({
        id: Number.isSafeInteger(r.id) && r.id > 0 ? r.id : undefined,
        instance,
        at,
        dry,
        status: ['pending', 'running', 'success', 'partial', 'failed', 'canceled'].includes(r.status)
          ? r.status
          : 'unknown',
        examined: count(instance ? r.processed : r.totalFeedItems),
        matches: count(instance ? r.torrentsWithCrossSeeds : r.candidatesFound),
        added: dry ? 0 : count(r.crossSeedsAdded),
        failed: count(instance ? r.torrentsFailed : r.candidatesFailed),
        skipped: count(instance ? r.torrentsSkipped : r.candidatesSkipped),
      });
    }
  }
  runs.sort((a, b) => b.at - a.at);
  // Limit requests per poll and share the budget across RSS and library runs.
  const scopes = new Set(runs.map((r) => r.instance));
  const selected = new Set<QuiRun>();
  const eligible = runs.filter((r) => !r.dry && r.id);
  for (const scope of scopes) {
    const first = eligible.find((r) => r.instance === scope);
    if (first) selected.add(first);
  }
  for (const run of eligible) if (selected.size < 12) selected.add(run);
  for (const run of selected) {
    try {
      run.details = await details(c, run.id!, !!run.instance);
    } catch {
      run.details = { partial: true, items: [] };
      break;
    }
  }
  return { events: [], catalog: [], state: {}, qui: { runs, truncated } };
}
