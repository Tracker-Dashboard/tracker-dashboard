import { safe } from './compare.js';
import { type Client, requireValid, type Source } from './transport.js';
import { detectCrossSeedInstanceIds, type CrossSeedInstanceConfig } from '../crossSeed.js';
import { getJsonSetting } from '../db.js';

const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined);
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 200) : []);
export async function enhanced(c: Client) {
  const queue = await c.read('/api/queue');
  requireValid(typeof queue.paused === 'boolean' && count(queue.pending) != null);
  const scan = await c.read('/api/scan').catch(() => null);
  const indexes = await c.read('/api/indexers').catch(() => null);
  return {
    pending: queue.pending as number,
    paused: queue.paused as boolean,
    eta: count(queue.eta_seconds),
    version: safe(scan?.xs_version),
    readonly: scan?.readonly === true,
    indexers: Array.isArray(indexes?.items) ? indexes.items.length : undefined,
    pausedIndexers: list(indexes?.items)
      .filter((i) => Date.parse(i?.xse_pause) > Date.now())
      .map((i) => safe(i.name || i.prowlarr_name || i.jackett_name || '—')),
  };
}
export async function crossSeed(c: Client, session: boolean) {
  requireValid((await c.read('/api/ping', {}, undefined, true)).trim() === 'OK');
  if (!session) return { connected: true };
  const query = async (path: string) => {
    const data = (await c.read('/api/trpc/' + path))?.result?.data;
    return data?.json ?? data;
  };
  try {
    const stats = await query('stats.getOverview');
    requireValid(count(stats?.totalMatches) != null);
    const jobs = await query('jobs.getJobStatuses').catch(() => null);
    const indexers = await query('stats.getIndexerStats').catch(() => null);
    return {
      connected: true,
      matches: count(stats.totalMatches),
      recent: count(stats.recentMatches),
      snatches: count(stats.snatchCount),
      estimated: count(stats.queryCount),
      partial: !Array.isArray(jobs) || !Array.isArray(indexers),
      jobs: list(jobs).map((j) => ({
        name: safe(j.name),
        running: j.isActive === true,
        last: Date.parse(j.lastExecution) || null,
        next: Date.parse(j.nextExecution) || null,
      })),
      indexers: list(indexers).map((i) => ({
        name: safe(i.name),
        enabled: i.enabled === true,
        status: safe(i.status),
      })),
    };
  } catch {
    return { connected: true, partial: true };
  }
}
export async function dedup(c: Client) {
  try {
    const d = await c.read('/api/dedup/stats');
    requireValid(d.pending === true || count(d.groups) != null);
    return {
      pending: d.pending === true,
      counting: d.counting === true,
      method: safe(d.method),
      groups: count(d.groups),
      shared: count(d.groups_shared_files),
      distinct: count(d.groups_distinct_files),
      unknown: count(d.groups_unmeasured),
      marked: count(d.cross_seed_torrents),
    };
  } catch {
    return { unavailable: true };
  }
}
export type Detail = {
  tracker: string;
  kind: string;
  reason: string;
  check: string;
  missing?: number;
  n: number;
};
export async function details(c: Client, id: number, library: boolean) {
  const page = await c.read('/api/cross-seed/' + (library ? 'search/' : '') + 'runs/' + id + '/results', {
    limit: '200',
  });
  requireValid(Array.isArray(page?.results) && page.results.length <= 200);
  const groups = new Map<string, Detail>();
  for (const row of page.results) {
    if (!['added', 'exists', 'skipped', 'stranded', 'failed'].includes(row?.class)) continue;
    const item = {
      tracker: safe(row.indexerName),
      kind: safe(row.class),
      reason: safe(row.reason),
      check: safe(row.recheck),
      missing: count(row.missingBytes),
      n: 0,
    };
    const k = JSON.stringify(item);
    if (!groups.has(k)) groups.set(k, item);
    groups.get(k)!.n++;
  }
  return {
    items: [...groups.values()],
    partial:
      page.resultsKept === false ||
      page.skippedKept === false ||
      page.total > page.results.length ||
      page.results.length === 200,
  };
}

// Use the same assignment rules as the BitTorrent panel. A generic tag alone
// cannot tell which service performed the injection.
export function classifier(s: Source) {
  const config = getJsonSetting<any>('beta_settings', {});
  const ids = (config.qbitClients || [])
    .filter((x: any) => x.baseUrl?.replace(/\/+$/, '') === s.url)
    .map((x: any) => x.id);
  const instances: CrossSeedInstanceConfig[] = config.crossSeedInstances || [];
  const generic: CrossSeedInstanceConfig = {
    id: 'generic',
    clientIds: ['local'],
    enabled: true,
    baseUrl: '',
    label: '',
    markers: [],
  };
  return (category: string, tags: string) => {
    const matches = instances.filter((i) =>
      ids.some((id: string) => detectCrossSeedInstanceIds([i], id, category, tags).length),
    );
    const explicit = ['cross-seed', 'qui'].filter((p) => {
      const tagsList = p === 'qui' ? s.quiMarkers : s.crossMarkers;
      return tagsList
        ?.split(',')
        .some(
          (t) =>
            t.trim() &&
            detectCrossSeedInstanceIds([{ ...generic, markers: [t] }], 'local', category, tags).length,
        );
    });
    if (matches.length > 1) return 'unknown';
    const origins = new Set([...explicit, ...matches.map((m) => m.provider || 'cross-seed')]);
    if (origins.size === 1) return [...origins][0];
    if (origins.size > 1) return 'unknown';
    if (detectCrossSeedInstanceIds([generic], 'local', category, tags).length) return 'unknown';
    return '';
  };
}
