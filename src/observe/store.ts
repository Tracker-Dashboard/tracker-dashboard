import { revoke } from './newznabStore.js';
import { trackerHost } from './announce.js';
import { ircChanges, ircProblem } from './autobrr.js';
import { getDb, getJsonSetting, setJsonSetting, loadRawTrackerConfigsFromDb } from '../db.js';
import { day, hour, type Sample, type State } from './sources.js';
import { type Source } from './transport.js';
export type Options = {
  raw: number;
  summary: number;
  gap: number;
  threshold: number;
  tolerance: number;
  alerts: boolean;
  notify: boolean;
  latency: number;
  errors: number;
  burst: number;
  limits: Record<string, number>;
  links: Record<string, string>;
};
export const defaults: Options = {
  raw: 365,
  summary: 365,
  gap: 60,
  threshold: 85,
  tolerance: 1,
  alerts: false,
  notify: false,
  latency: 5000,
  errors: 15,
  burst: 500,
  limits: {},
  links: {},
};
export const options = () => ({ ...defaults, ...getJsonSetting<Partial<Options>>('observe.options', {}) });
export const sources = () => getJsonSetting<Source[]>('observe.sources', []);
export type Status = {
  autobrr?: Sample['autobrr'];
  last?: number;
  next?: number;
  error?: string;
  failures?: number;
  version?: string;
  catalog?: Sample['catalog'];
  live?: Sample['live'];
  providers?: Sample['providers'];
  xs?: Sample['xs'];
  dedup?: Sample['dedup'];
  enhanced?: Sample['enhanced'];
  qui?: Sample['qui'];
  speed?: number;
  page?: number;
  total?: number;
  native?: any;
  statsAt?: number;
};
export const status = (id: string) => getJsonSetting<Status>('observe.status.' + id, {});
export const cursor = (id: string) => getJsonSetting<State>('observe.cursor.' + id, {});
export const sql = (q: string) => getDb().prepare(q);
type Archived = Pick<Source, 'id' | 'type' | 'name'> & {
  at: number;
  indexes: { key: string; name: string; protocol?: string; link: string }[];
};
const archived = () => getJsonSetting<Archived[]>('observe.archived', []);

export function removeSource(s: Source, erase: boolean) {
  const owns = (key: string) => key.startsWith(s.id + ':');
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (erase) {
      sql('DELETE FROM obs_irc WHERE source=?').run(s.id);
      sql('DELETE FROM obs_events WHERE source=?').run(s.id);
      sql('DELETE FROM obs_search WHERE source=?').run(s.id);
      sql('DELETE FROM obs_hours WHERE source=?').run(s.id);
      sql('DELETE FROM obs_cross WHERE source=?').run(s.id);
      sql('DELETE FROM obs_cross_bytes WHERE source=?').run(s.id);
      // Keep other indexers' results and quota accounting in shared comparisons.
      const runs = sql(
        "SELECT id,data FROM obs_runs WHERE EXISTS (SELECT 1 FROM json_each(data,'$.keys') WHERE value LIKE ?)",
      ).all(s.id + ':%');
      for (const row of runs) {
        const run = JSON.parse(String(row.data));
        run.keys = run.keys.filter((k: string) => !owns(k));
        if (!run.keys.length) {
          sql('DELETE FROM obs_runs WHERE id=?').run(row.id);
          continue;
        }
        for (const key of Object.keys(run.times)) if (owns(key)) delete run.times[key];
        if (run.groups) {
          for (const g of run.groups) {
            g.entries = g.entries.filter((e: { source: string }) => !owns(e.source));
            if (g.entries.length < 2) g.confidence = null;
          }
          run.groups = run.groups.filter((g: { entries: unknown[] }) => g.entries.length);
        }
        sql("UPDATE obs_runs SET cache='', data=? WHERE id=?").run(JSON.stringify(run), row.id);
      }
    } else {
      const indexes = inventory().catalog.filter((c) => c.source === s.id)
        .map(({ key, name, protocol, link }) => ({ key, name, protocol, link }));
      setJsonSetting('observe.archived', [...archived(), { id: s.id, name: s.name, type: s.type, at: Date.now(), indexes }]);
    }
    revoke(s.id, true);
    sql("DELETE FROM settings WHERE instr(key,?)=1").run('usenet.sync.' + s.id + ':');
    sql("DELETE FROM settings WHERE instr(key,?)=1").run('usenet.account.' + s.id + ':');
    sql('DELETE FROM obs_blocks WHERE source=?').run(s.id);
    for (const key of ['status', 'cursor', 'hook'])
      sql('DELETE FROM settings WHERE key=?').run('observe.' + key + '.' + s.id);
    const o = options();
    for (const [key, link] of Object.entries(o.links)) if (owns(key) || owns(link)) delete o.links[key];
    for (const key of Object.keys(o.limits)) if (owns(key)) delete o.limits[key];
    setJsonSetting('observe.options', o);
    setJsonSetting('observe.sources', sources().filter((x) => x.id !== s.id));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate() {
  getDb().exec(`
 CREATE TABLE IF NOT EXISTS obs_irc(source TEXT,at INTEGER,name TEXT,channel TEXT,previous TEXT,state TEXT);
 CREATE INDEX IF NOT EXISTS obs_irc_time ON obs_irc(at);
 CREATE TABLE IF NOT EXISTS obs_cross(source TEXT,uid TEXT,at INTEGER,tracker TEXT,result TEXT,paused INTEGER,decision TEXT, PRIMARY KEY(source,uid)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS obs_cross_time ON obs_cross(at);
 CREATE TABLE IF NOT EXISTS obs_cross_bytes(bucket INTEGER,source TEXT,idx TEXT,origin TEXT,down INTEGER,up INTEGER,PRIMARY KEY(bucket,source,idx,origin)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS obs_events(
 source TEXT,uid TEXT,at INTEGER,idx TEXT,kind TEXT,ref TEXT,title TEXT,details TEXT,
 PRIMARY KEY(source,uid)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS obs_time ON obs_events(at);
 CREATE INDEX IF NOT EXISTS obs_terminal ON obs_events(kind,at) WHERE kind IN ('done','failed');
 CREATE INDEX IF NOT EXISTS obs_ref ON obs_events(ref,kind);
 CREATE INDEX IF NOT EXISTS obs_title ON obs_events(title,kind);
 CREATE INDEX IF NOT EXISTS obs_grab ON obs_events(title,at) WHERE kind='grab';
 CREATE TABLE IF NOT EXISTS obs_hours(
 bucket INTEGER,source TEXT,idx TEXT,app TEXT,
 calls INTEGER,searches INTEGER,rss INTEGER,grabs INTEGER,errors INTEGER,ms REAL,timed INTEGER,results INTEGER,
 starts INTEGER,done INTEGER,failed INTEGER,seed INTEGER,down INTEGER,up INTEGER,
 PRIMARY KEY(bucket,source,idx,app)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS obs_activity ON obs_hours(source,idx,bucket);
 CREATE TABLE IF NOT EXISTS obs_runs(id TEXT PRIMARY KEY,at INTEGER,cache TEXT,status TEXT,data TEXT);
 CREATE INDEX IF NOT EXISTS obs_cache ON obs_runs(cache,at);
 CREATE TABLE IF NOT EXISTS obs_blocks(source TEXT,idx TEXT,until INTEGER,seen INTEGER,PRIMARY KEY(source,idx,until));
 UPDATE obs_runs SET status='interrupted' WHERE status='running';`);
  // One transactional backfill. Keep only counters after event details expire.
  if (!sql("SELECT 1 FROM sqlite_master WHERE type='table' AND name='obs_search'").get()) {
    const db = getDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE obs_search(bucket INTEGER,source TEXT,idx TEXT,measured INTEGER,positive INTEGER,hits INTEGER,
        PRIMARY KEY(source,idx,bucket)) WITHOUT ROWID;
        INSERT INTO obs_search
        SELECT at-at%3600000,source,idx,count(*),sum(json_extract(details,'$.results')>0),sum(json_extract(details,'$.results'))
        FROM obs_events WHERE kind='search' AND json_extract(details,'$.ok')=1
        AND json_type(details,'$.results') IN ('integer','real')
        AND coalesce(json_extract(details,'$.app'),'') != 'TDCompare' COLLATE NOCASE GROUP BY 1,2,3;
        COMMIT;`);
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
const fields = [
  'calls',
  'searches',
  'rss',
  'grabs',
  'errors',
  'ms',
  'timed',
  'results',
  'starts',
  'done',
  'failed',
  'seed',
  'down',
  'up',
];
export function save(s: Source, r: Sample, now = Date.now()) {
  const db = getDb(),
    insert = sql('INSERT INTO obs_events VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
  const agg = sql(
    `INSERT INTO obs_hours VALUES(?,?,?, ?,${fields.map(() => '?')}) ON CONFLICT DO UPDATE SET ${fields.map((k) => k + '=CASE WHEN excluded.' + k + ' IS NULL THEN ' + k + ' ELSE coalesce(' + k + ',0)+excluded.' + k + ' END')}`,
  );
  const search = sql(`INSERT INTO obs_search VALUES(?,?,?,1,?,?) ON CONFLICT DO UPDATE SET
    measured=measured+1,positive=positive+excluded.positive,hits=hits+excluded.hits`);
  const traffic = sql(`INSERT INTO obs_cross_bytes VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET
 down=CASE WHEN excluded.down IS NULL THEN down ELSE coalesce(down,0)+excluded.down END,
 up=CASE WHEN excluded.up IS NULL THEN up ELSE coalesce(up,0)+excluded.up END`);
  const rawCut = now - options().raw * day;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (r.autobrr) {
      const record = sql('INSERT INTO obs_irc VALUES(?,?,?,?,?,?)');
      for (const change of ircChanges(status(s.id).autobrr, r.autobrr))
        record.run(s.id, now, change.name, change.channel, change.previous, change.state);
    }
    for (const e of r.events) {
      const { key, at, idx = '', kind, ref, title, ...detail } = e;
      const change = insert.run(
        s.id,
        key,
        at,
        idx,
        kind,
        at >= rawCut ? ref || null : null,
        at >= rawCut ? title || null : null,
        at >= rawCut ? JSON.stringify(detail) : null,
      ) as { changes: number };
      if (!change.changes || /^TDCompare$/i.test(e.app || '')) continue;
      if (kind === 'search' && e.ok && e.results != null)
        search.run(Math.floor(at / hour) * hour, s.id, idx, +(e.results > 0), e.results);
      if (kind === 'transfer' && e.origin)
        traffic.run(Math.floor(at / hour) * hour, s.id, idx, e.origin, e.down ?? null, e.up ?? null);
      const p = s.type === 'prowlarr',
        query = kind === 'search' || kind === 'rss',
        timed = query && e.ms != null;
      agg.run(
        Math.floor(at / hour) * hour,
        s.id,
        idx,
        e.app || '',
        p ? 1 : null,
        p ? +(kind === 'search') : null,
        p ? +(kind === 'rss') : null,
        p ? +(kind === 'grab' && e.ok === true) : null,
        p ? +(e.ok === false) : null,
        timed ? e.ms : null,
        timed ? 1 : null,
        e.results ?? null,
        p ? null : +(kind === 'start'),
        p ? null : +(kind === 'done'),
        s.type === 'sab' ? +(kind === 'failed') : null,
        s.type === 'qbit' ? +(kind === 'seed') : null,
        e.down ?? null,
        e.up ?? null,
      );
    }
    for (const v of r.catalog)
      if (v.until && v.until > now)
        sql('INSERT INTO obs_blocks VALUES(?,?,?,?) ON CONFLICT DO NOTHING').run(s.id, v.id, v.until, now);
    const { events, state, ...snap } = r;
    const { page, total, native, statsAt } = state;
    setJsonSetting('observe.cursor.' + s.id, state);
    setJsonSetting('observe.status.' + s.id, {
      ...snap,
      page,
      total,
      native,
      statsAt,
      last: now,
      next: now + s.minutes * 60000,
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function purge(now = Date.now()) {
  const o = options();
  // Retain compact identities through the aggregate window to prevent replays.
  const cut = now - o.summary * day;
  const history = archived();
  if (history.some((x) => x.at < cut)) setJsonSetting('observe.archived', history.filter((x) => x.at >= cut));
  sql('DELETE FROM obs_cross WHERE at<?').run(cut);
  sql('DELETE FROM obs_cross_bytes WHERE bucket<?').run(cut);
  sql('DELETE FROM obs_events WHERE at<?').run(cut);
  if (o.raw < o.summary)
    sql('UPDATE obs_events SET title=NULL,details=NULL,ref=NULL WHERE at<? AND details IS NOT NULL').run(
      now - o.raw * day,
    );
  sql('DELETE FROM obs_search WHERE bucket<?').run(Math.floor(cut / hour) * hour);
  sql('DELETE FROM obs_hours WHERE bucket<?').run(Math.floor(cut / hour) * hour);
  sql('DELETE FROM obs_runs WHERE at<?').run(now - o.raw * day);
  sql('DELETE FROM obs_irc WHERE at<?').run(now - o.raw * day);
  sql('DELETE FROM obs_blocks WHERE until<?').run(cut);
}
export function inventory() {
  const list = sources(),
    o = options(),
    accounts = loadRawTrackerConfigsFromDb()
      .filter((x) => x.enabled !== false)
      .map(({ id, name, baseUrl, announceHosts }) => {
        let host = '';
        try {
          host = new URL(baseUrl).hostname.replace(/^www\./, '');
        } catch {}
        return { id, name, host, aliases: (announceHosts || []).map(trackerHost) };
      });
  const mapping = getJsonSetting<any>('beta_settings', {}).announceMappings || [];
  const hostLink = (h: string) => {
    if (h.startsWith('account:')) return h.slice(8);
    const matches = accounts.filter((a) => (a.host && h === a.host) || a.aliases.includes(h));
    return (
      o.links['host:' + h] ||
      mapping.find((x: any) => x.announceHost === h)?.trackerId ||
      (matches.length === 1 ? matches[0].id : '')
    );
  };
  const catalog = list.flatMap((s) =>
    (status(s.id).catalog || []).map((x) => {
      const key = s.id + ':' + x.id;
      return { ...x, key, source: s.id, link: o.links[key] || (x.host && hostLink(x.host)) || '' };
    }),
  );
  const byKey = new Map(catalog.map((x) => [x.key, x]));
  for (const x of catalog) {
    if (!x.link && x.host && !o.links[x.key]) {
      const same = catalog.filter(
        (c) =>
          c.host === x.host && c.protocol === x.protocol && c.name.toLowerCase() === x.name.toLowerCase(),
      );
      if (same.length > 1) x.link = same[0].key === x.key ? '' : same[0].key;
    }
  }
  function canonical(id: string) {
    const seen = new Set<string>();
    let next = id;
    while (byKey.get(next)?.link) {
      if (seen.has(next)) return id;
      seen.add(next);
      next = byKey.get(next)!.link;
    }
    return next;
  }
  for (const x of catalog) {
    const id = canonical(x.key);
    x.link = id === x.key ? '' : id;
  }

  const history = archived();
  const kind = new Map([...list, ...history].map((s) => [s.id, s.type]));
  const past = new Map(history.flatMap((s) => s.indexes.map((x) => [x.key, x.link] as const)));
  function resolve(source: string, idx: string) {
    if (kind.get(source) === 'qbit') {
      if (!idx) return '';
      const hosts = idx.split('|'),
        links = new Set(hosts.map((h) => canonical(hostLink(h))));
      if (links.size === 1 && links.has('') === false) return [...links][0];
      return hosts.length === 1 ? 'host:' + idx : '?';
    }
    if (!idx) return '';
    const k = source + ':' + idx;
    return byKey.get(k)?.link || past.get(k) || k;
  }
  return { list, catalog, accounts, resolve };
}
export const correlations = ` (SELECT min(g.source||':'||g.idx) FROM obs_events g WHERE e.kind IN ('start','done','failed','seed','error') AND g.ref=e.ref AND g.kind='grab' AND g.at BETWEEN e.at-2592000000 AND e.at+300000 AND json_extract(g.details,'$.ok')=1 HAVING count(distinct g.source||':'||g.idx)=1) exact,
 (SELECT min(g.source||':'||g.idx) FROM obs_events g WHERE e.kind IN ('start','done','failed') AND g.title=e.title AND instr(e.title,'…')=0 AND length(e.title)<180 AND g.kind='grab' AND g.at BETWEEN e.at-3600000 AND e.at+60000 AND json_extract(g.details,'$.ok')=1 AND (g.ref IS NULL OR e.ref IS NULL) HAVING count(distinct g.source||':'||g.idx)=1) probable`;
export function report(from: number, to: number, offset: number, filter: string) {
  const { list, catalog, accounts, resolve } = inventory();
  const candidates = (getJsonSetting<any>('beta_settings', {}).qbitClients || [])
    .filter((x: any) => x.type !== 'rutorrent' && !list.some((s) => s.url === x.baseUrl?.replace(/\/+$/, '')))
    .map((x: any) => ({ id: x.id, name: x.label }));
  const budgets = sql(
    "SELECT j.value AS id,count(*) n FROM obs_runs r,json_each(r.data,'$.keys') j WHERE r.at>? GROUP BY j.value",
  ).all(Date.now() - day);

  const o = options();
  const rows =
    sql(`SELECT bucket - bucket % ? AS at,source,idx,app,${fields.map((k) => 'sum(' + k + ') AS ' + k)}
 FROM obs_hours WHERE bucket>=? AND bucket<? GROUP BY 1,2,3,4 ORDER BY 1`).all(
      to - from <= 2 * day ? hour : day,
      2 * from - to,
      to,
    );
  const decorate = (row: any) => ({ ...row, link: resolve(row.source, row.idx) });
  const origins = sql(`WITH terminal AS MATERIALIZED (
 SELECT source,kind,${correlations} FROM obs_events e
 WHERE kind IN ('done','failed') AND at>=? AND at<? AND details IS NOT NULL)
 SELECT source,kind,coalesce(exact,probable) AS origin,
 CASE WHEN exact IS NOT NULL THEN 'id' WHEN probable IS NOT NULL THEN 'probable' ELSE 'unknown' END AS confidence,
 count(*) AS n FROM terminal GROUP BY 1,2,3,4`).all(from, to);
  const recent = sql(`SELECT source,at,idx,kind,title,details,${correlations}
 FROM obs_events e WHERE at>=? AND at<? AND details IS NOT NULL AND kind!='transfer' AND (?='' OR kind=?) ORDER BY at DESC LIMIT 101 OFFSET ?`).all(
    from,
    to,
    filter,
    filter,
    offset,
  );
  const clients = list.map(({ secret, user, ...s }) => {
    const { live, autobrr, ...state } = status(s.id);
    const groups = new Map<string, any>();
    for (const x of live || []) {
      const key = JSON.stringify([x.idx, x.category, x.tags, x.origin]),
        g = groups.get(key) || {
          idx: x.idx || '',
          category: x.category,
          tags: x.tags,
          origin: x.origin,
          count: 0,
          source: s.id,
        };
      g.count++;
      if (x.origin && x.seed && x.storage != null) g.seedBytes = (g.seedBytes || 0) + x.storage;

      for (const k of ['active', 'seed', 'error', 'loading', 'down', 'up', 'ds', 'us', 'storage', 'seconds'])
        if (x[k] != null) g[k] = (g[k] || 0) + Number(x[k]);
      groups.set(key, g);
    }
    return {
      ...s,
      hook: s.type === 'cross-seed' && !!getJsonSetting('observe.hook.' + s.id, ''),
      secured: !!secret,
      ...state,
      autobrr: autobrr && {
        ...autobrr,
        networks: autobrr.networks.map((n) => ({
          ...n, channels: n.channels.map(({ key, ...channel }) => channel),
        })),
      },
      live: [...groups.values()].map(decorate),
    };
  });
  return {
    from,
    to,
    irc: sql('SELECT source,at,name,channel,previous,state FROM obs_irc WHERE at>=? AND at<? ORDER BY at DESC,rowid DESC LIMIT 101').all(from, to),
    cross: sql(
      'SELECT source,tracker,result,paused,decision,max(at) at,count(*) n FROM obs_cross WHERE at>=? AND at<? GROUP BY source,tracker,result,paused,decision ORDER BY at DESC',
    ).all(from, to),
    traffic: sql(
      'SELECT source,idx,origin,sum(up) up,sum(down) down FROM obs_cross_bytes WHERE bucket>=? AND bucket<? GROUP BY source,idx,origin',
    )
      .all(from, to)
      .map(decorate),
    origins,
    clients,
    archived: archived(),
    candidates,
    budgets,
    catalog,
    accounts,
    options: o,
    // Classify before maskLocal replaces display names with local profile aliases.
    rows: rows.map((row) => {
      const item = decorate(row);
      if (row.calls && /^autobrr$/i.test(String(row.app).trim())) item.autobrrCall = true;
      return item;
    }),
    events: recent.map((r) => decorate({ ...r, details: JSON.parse(String(r.details)) })),
    blocks: sql('SELECT * FROM obs_blocks WHERE until>? AND seen<? ORDER BY seen DESC')
      .all(from, to)
      .map(decorate),
    runs: sql('SELECT id,at,status,data FROM obs_runs ORDER BY at DESC LIMIT 20')
      .all()
      .map((r) => ({ ...r, data: JSON.parse(String(r.data)) })),
    alerts: o.alerts ? alerts() : [],
  };
}
export function alerts() {
  const o = options(),
    out: string[] = [],
    now = Date.now(),
    enabled = new Set(
      sources()
        .filter((s) => s.enabled)
        .map((s) => s.id),
    );
  for (const s of sources().filter((s) => s.enabled)) {
    const st = status(s.id);
    if (!st.error && st.autobrr && ircProblem(st.autobrr)) out.push(s.name + ' · irc');
    if ((st.failures || 0) >= 3 || (st.last && now - st.last > Math.max(hour, s.minutes * 180000)))
      out.push(s.name + ' · stale');
    if (st.live?.some((x) => x.origin && !x.seed && x.added && x.added < now - day))
      out.push(s.name + ' · delayed');
    if (st.xs?.partial) out.push(s.name + ' · partial');
    if (st.enhanced?.pausedIndexers?.length) out.push(s.name + ' · offline');
    if (
      (st.qui?.runs || []).filter((r) => r.at >= now - day && !r.dry).reduce((n, r) => n + r.failed, 0) >= 3
    )
      out.push(s.name + ' · failures');
    for (const x of st.catalog || [])
      if (x.until && x.until > now) out.push(s.name + ' · ' + x.name + ' · offline');
  }
  for (const r of sql(
    'SELECT source,idx,sum(calls) n, sum(errors)*100.0/sum(calls) rate,sum(ms)/sum(timed) latency FROM obs_hours WHERE bucket>=? GROUP BY source,idx HAVING n>=20',
  ).all(now - day)) {
    const x = status(String(r.source)).catalog?.find((x) => x.id === r.idx);
    if (!x || !enabled.has(String(r.source))) continue;
    if (Number(r.rate) >= o.errors) out.push(x.name + ' · errors');
    if (Number(r.latency) > o.latency) out.push(x.name + ' · latency');
  }
  for (const r of sql(
    "SELECT app,sum(calls) n FROM obs_hours WHERE bucket>=? AND app<>'' GROUP BY app HAVING n>=?",
  ).all(now - hour, o.burst))
    out.push(r.app + ' · burst');
  for (const row of sql(
    "SELECT source FROM obs_cross WHERE at>=? AND result='FAILURE' GROUP BY source HAVING count(*)>=3",
  ).all(now - day)) {
    const s = sources().find((x) => x.enabled && x.id === row.source);
    if (s) out.push(s.name + ' · failures');
  }
  for (const row of sql(
    'SELECT source FROM obs_cross_bytes WHERE bucket>=? GROUP BY source HAVING sum(down)>0',
  ).all(now - day)) {
    const s = sources().find((x) => x.enabled && x.id === row.source);
    if (s) out.push(s.name + ' · downloaded');
  }
  for (const row of sql(`SELECT source,idx FROM obs_events WHERE at>=? AND kind='search'
    AND lower(replace(json_extract(details,'$.app'),'-','')) IN (?,?)
    GROUP BY source,idx HAVING count(*)>=100 AND count(json_extract(details,'$.results'))=count(*)
    AND sum(json_extract(details,'$.results'))=0`).all(now - day, 'crossseed', 'qui')) {
    if (enabled.has(String(row.source)))
      out.push(
        (status(String(row.source)).catalog?.find((x) => x.id === row.idx)?.name || '#' + row.idx) +
          ' · emptysearch',
      );
  }
  const monthly = sql(
    'SELECT source,idx,sum(calls) n,count(distinct bucket/86400000) days FROM obs_hours WHERE bucket>=? GROUP BY source,idx',
  ).all(now - 30 * day);
  const recent = sql("SELECT data FROM obs_runs WHERE status='ok' AND at>? ORDER BY at DESC LIMIT 10")
    .all(now - day * 30)
    .map((r) => JSON.parse(String(r.data)));
  for (const c of inventory().catalog) {
    if (!enabled.has(c.source) || c.disabled) continue;
    const activity = monthly.find((row) => row.source === c.source && row.idx === c.id);
    if (
      activity &&
      Number(activity.n) > 0 &&
      Number(activity.n) < 5 &&
      monthly.some((row) => row.source === c.source && Number(row.days) >= 28)
    )
      out.push(c.name + ' · rare');
    const samples = recent
      .filter((r) => r.keys.includes(c.key))
      .map((r) => r.groups.filter((g: any) => g.entries.some((e: any) => e.source === c.key)))
      .filter((g) => g.length >= 10);
    if (samples.length >= 3 && samples.every((gs) => gs.every((g: any) => g.entries.length > 1)))
      out.push(c.name + ' · redundant');
    const used = sql(
      "SELECT count(*) n FROM obs_runs r,json_each(r.data,'$.keys') j WHERE r.at>? AND j.value=?",
    ).get(now - day, c.key);
    if (Number(used?.n) >= 0.8 * (o.limits[c.key] || 5)) out.push(c.name + ' · quota');
  }
  return out;
}
