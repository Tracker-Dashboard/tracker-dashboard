import { bridgeAction } from './newznab.js';
import { createIndexer, importProfile, indexerSettings, refreshIndexerIcons, maskLocal, usenet, updateAccount, accountAction, scheduledAccounts } from './usenet.js';
import { hydranosEndpoint } from '../hydranos.js';
import { QbitError, normalizeApiKey } from '../qbitSession.js';
import { cleanCrossSeedBaseUrl } from '../crossSeed.js';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import type { Express } from 'express';
import { getJsonSetting, setJsonSetting } from '../db.js';
import { collect, day, hour } from './sources.js';
import {
  alerts,
  cursor,
  inventory,
  migrate,
  options,
  purge,
  report,
  removeSource,
  save,
  sources,
  sql,
  status,
} from './store.js';
import { connect, open as openSecret, forgetSourceSession, digest, endpoint, requireValid, seal, type Source } from './transport.js';
import { group, safe, search, type Release } from './compare.js';

function integer(x: unknown, min: number, max: number) {
  const n = Number(x);
  requireValid(Number.isInteger(n) && n >= min && n <= max);
  return n;
}
const busy = new Set<string>();
let active: AbortController | undefined;
async function poll(s: Source, test = false) {
  requireValid(!busy.has(s.id) && busy.size < 2);
  busy.add(s.id);
  try {
    const sample = await collect(
      s,
      await connect(s, AbortSignal.timeout(90000)),
      cursor(s.id),
      Date.now() - options().summary * day,
      test,
    );
    if (!test) save(s, sample);
    return {
      ok: true,
      partial: sample.autobrr ? !sample.autobrr.stats || !sample.autobrr.feeds
        : sample.xs?.partial || sample.dedup?.unavailable || false,
      count: sample.autobrr?.networks.length || sample.qui?.runs.length || sample.catalog.length || sample.live?.length || 0,
      version: sample.version,
    };
  } catch (e) {
    const error = e instanceof QbitError ? e.message : e instanceof Error && /^HTTP \d{3}$/.test(e.message) ? e.message : 'API';
    if (!test) {
      const old = status(s.id),
        failures = (old.failures || 0) + 1;
      setJsonSetting('observe.status.' + s.id, {
        ...old,
        error,
        failures,
        next: Date.now() + Math.min(24 * hour, s.minutes * 60000 * 2 ** Math.min(6, failures)),
      });
    }
    return { ok: false, error };
  } finally {
    busy.delete(s.id);
  }
}
function configure(b: any) {
  const list = sources(),
    old = list.find((s) => s.id === b.id);
  requireValid(
    (!b.id || old) &&
      !busy.has(b.id) &&
      !active &&
      ['qbit', 'prowlarr', 'jackett', 'sab', 'qui', 'cross-seed', 'enhanced', 'autobrr'].includes(b.type),
  );
  const root = endpoint(b.url);
  const url = b.type === 'qui' ? cleanCrossSeedBaseUrl(root, true)
    : b.type === 'autobrr' && new URL(root).pathname.endsWith('/api') ? root.slice(0, -4)
    : b.type === 'qbit' && !old ? root.replace(/\/api\/v2$/i, '') : root,
    name = safe(b.name).trim();
  requireValid(
    name &&
      (!old || (old.type === b.type && old.url === url)) &&
      !list.some((s) => s.id !== b.id && s.url === url && s.type === b.type),
  );
  requireValid(!b.secret || (typeof b.secret === 'string' && b.secret.length <= 1024));
  if (b.type === 'autobrr' && b.secret) requireValid(/^[\x21-\x7e]+$/.test(b.secret));
  const authMode = b.type === 'qbit' ? b.authMode ?? old?.authMode ?? 'webui' : undefined;
  requireValid(authMode === undefined || ['webui', 'apiKey'].includes(authMode));
  const bearer = authMode === 'apiKey';
  requireValid(!bearer || !hydranosEndpoint(url));
  const changedMode = old && authMode !== (old.authMode || 'webui') && b.type === 'qbit';
  if (changedMode && !b.secret) throw new QbitError('Saisissez à nouveau le secret après un changement de serveur ou de mode');
  const secret =
    b.type === 'enhanced' || (b.type === 'cross-seed' && b.clearSession === true)
      ? ''
      : b.secret
        ? seal(bearer ? normalizeApiKey(b.secret) : String(b.secret))
        : old?.secret || '';
  const user = bearer ? '' : String(b.user || '').trim() || old?.user || '';
  if (bearer && !secret) throw new QbitError('qBittorrent · clé API manquante');
  requireValid(['cross-seed', 'enhanced'].includes(b.type) || secret || (b.type === 'qbit' && !user));
  let instanceIds: number[] | undefined;
  if (b.type === 'qui') {
    const raw = String(b.instanceIds ?? old?.instanceIds ?? '').trim();
    requireValid(!raw || /^\d+(?:\s*,\s*\d+)*$/.test(raw));
    instanceIds = raw ? [...new Set(raw.split(',').map((id) => integer(id, 1, 2147483647)))] : [];
    requireValid(instanceIds.length <= 8);
  }
  const marker = (value: unknown) => {
    const text = String(value ?? '').trim();
    requireValid(text.length <= 256 && !/[:/\\]/.test(text));
    return text;
  };
  const item: Source = {
    authMode,
    instanceIds,
    crossMarkers: b.type === 'qbit' ? marker(b.crossMarkers ?? old?.crossMarkers) : undefined,
    quiMarkers: b.type === 'qbit' ? marker(b.quiMarkers ?? old?.quiMarkers) : undefined,
    id: old?.id || randomUUID(),
    type: b.type,
    url,
    name,
    user,
    secret,
    minutes: integer(b.minutes, 2, 1440),
    enabled: b.enabled === true,
  };
  if (old && (old.secret !== item.secret || old.user !== item.user)) forgetSourceSession(old);
  setJsonSetting('observe.sources', [...list.filter((s) => s !== old), item]);
  const changedScope = b.type === 'qui' && String(old?.instanceIds) !== String(instanceIds);
  setJsonSetting('observe.status.' + item.id, changedScope ? { next: 0 } : { ...status(item.id), next: 0 });
  return { ok: true, id: item.id };
}
function preferences(b: any) {
  const o = options();
  for (const [k, min, max] of [
    ['raw', 1, 3650],
    ['summary', 1, 3650],
    ['gap', 5, 1440],
    ['threshold', 60, 100],
    ['tolerance', 0, 5],
    ['latency', 100, 120000],
    ['errors', 1, 100],
    ['burst', 5, 10000000],
  ] as const)
    if (b[k] != null) o[k] = integer(b[k], min, max);
  requireValid(o.summary >= o.raw);
  for (const k of ['alerts', 'notify'] as const) if (typeof b[k] === 'boolean') o[k] = b[k];
  if (b.key) {
    requireValid(typeof b.key === 'string' && b.key.includes(':') && b.key.length <= 300);
    if (b.link != null) {
      requireValid(typeof b.link === 'string' && /^[\w.:-]{0,150}$/.test(b.link));
      if (b.link) o.links[b.key] = b.link;
      else delete o.links[b.key];
    }
    if (b.limit != null) o.limits[b.key] = integer(b.limit, 1, 10000);
  }
  setJsonSetting('observe.options', o);
  return { ok: true };
}
function compare(b: any) {
  const { list, catalog } = inventory(),
    o = options(),
    now = Date.now(),
    query = String(b.query || '').trim(),
    cat = String(b.cat || '');
  requireValid(
    query.length >= 3 &&
      query.length <= 100 &&
      safe(query) === query &&
      /^\d{0,6}$/.test(cat) &&
      Array.isArray(b.keys) &&
      b.keys.length >= 2 &&
      b.keys.length <= 6,
  );
  const targets = catalog.filter(
    (x) =>
      b.keys.includes(x.key) &&
      !x.disabled &&
      !status(x.source).error &&
      !(Number(x.until) > now) &&
      list.some((s) => s.id === x.source && s.enabled),
  );
  requireValid(
    targets.length === b.keys.length && new Set(targets.map((x) => x.link || x.key)).size === targets.length,
  );
  const cache = digest(JSON.stringify([b.keys.sort(), query, cat, o.threshold, o.tolerance]));
  const hit = sql("SELECT id FROM obs_runs WHERE cache=? AND at>? AND status='ok'").get(
    cache,
    now - 6 * hour,
  );
  if (hit) return { ok: true, id: hit.id, cached: true };
  if (active || sql('SELECT id FROM obs_runs WHERE at>? LIMIT 1').get(now - o.gap * 60000))
    return { ok: false, error: 'cooldown' };
  for (const t of targets) {
    const count = sql(
      "SELECT count(*) n FROM obs_runs r,json_each(r.data,'$.keys') j WHERE r.at>? AND j.value=?",
    ).get(now - day, t.key);
    if (Number(count?.n) >= (o.limits[t.key] || 5)) return { ok: false, error: 'quota' };
    if (t.limit) {
      const used = sql(
        'SELECT sum(searches+rss) n FROM obs_hours WHERE source=? AND idx=? AND bucket>=?',
      ).get(t.source, t.id, now - day - hour);
      if (Number(used?.n) + Number(count?.n) >= t.limit - 1) return { ok: false, error: 'quota' };
    }
  }
  const id = randomUUID(),
    controller = new AbortController(),
    times: Record<string, number> = {},
    items: Release[] = [];
  const data = { query, cat, keys: b.keys, times, threshold: o.threshold, tolerance: o.tolerance };
  sql('INSERT INTO obs_runs VALUES(?,?,?,?,?)').run(id, now, cache, 'running', JSON.stringify(data));
  active = controller;
  void (async () => {
    try {
      for (const t of targets) {
        controller.signal.throwIfAborted();
        const start = Date.now(),
          found = await search(list.find((s) => s.id === t.source)!, t.id, query, cat, controller.signal);
        times[t.key] = Date.now() - start;
        items.push(...found);
      }
      sql("UPDATE obs_runs SET status='ok',data=? WHERE id=?").run(
        JSON.stringify({ ...data, groups: group(items, o.threshold / 100, o.tolerance / 100) }),
        id,
      );
    } catch {
      sql('UPDATE obs_runs SET status=?,data=? WHERE id=?').run(
        controller.signal.aborted ? 'cancelled' : 'error',
        JSON.stringify(data),
        id,
      );
    } finally {
      active = undefined;
    }
  })();
  return { ok: true, id };
}
export function install(app: Express, notify: (count: number) => Promise<void>) {
  migrate();
  let maintenance = 0,
    checking = false,
    lastCheck = 0;
  const tick = async () => {
    if (checking) return;
    checking = true;
    try {
      const now = Date.now();
      if (now - maintenance >= hour) {
        purge(now);
        maintenance = now;
      }
      const due = sources().filter((s) => s.enabled && !busy.has(s.id) && (status(s.id).next || 0) <= now);
      for (const s of due.slice(0, 2 - busy.size)) void poll(s).catch(() => {});
      const o = options();
      if (o.alerts && o.notify && now - lastCheck >= 300000) {
        lastCheck = now;
        const a = alerts(),
          last = getJsonSetting('observe.notified', { time: 0, key: '' }),
          key = digest(a.sort().join('|'));
        if (a.length && key !== last.key && now - last.time >= hour) {
          await notify(a.length);
          setJsonSetting('observe.notified', { time: now, key });
        }
        if (!a.length && last.key) setJsonSetting('observe.notified', { time: last.time, key: '' });
      }
    } catch {
      console.warn('[Observability] Maintenance failed');
    } finally {
      checking = false;
    }
  };
  setInterval(tick, 30000).unref();
  setInterval(() => { void scheduledAccounts().catch(() => {}); }, 60000).unref();
  app.post('/api/observe', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      requireValid(req.is('application/json') && req.headers['x-td-observe'] === '1');
      const b = req.body;
      if (typeof b.action === 'string' && b.action.startsWith('usenet') &&
          getJsonSetting('presentationMode', { enabled: false }).enabled) {
        if (b.action === 'usenet' || b.action === 'usenetSettings') return res.json({ presentation: true });
        return res.status(403).json({ ok: false });
      }
      switch (b.action) {
        case 'usenetBridge':
          return res.json(bridgeAction(b));
        case 'usenetImport':
          return res.json(importProfile(b.profile));
        case 'usenetSettings':
          return res.json(indexerSettings());
        case 'usenetCreate':
          return res.json(createIndexer(b.profile));
        case 'usenetIcons':
          return res.json(await refreshIndexerIcons(b.force===true));
        case 'usenetTest':
          return res.json(await accountAction(b));
        case 'usenetToggle':
        case 'usenetSchedule':
        case 'usenetSave':
        case 'usenetSync':
        case 'usenetForget':
        case 'usenetTriboo':
          await accountAction(b);
          return res.json({ok:true});
        case 'usenet':
          return res.json(maskLocal(usenet(b.days)));
        case 'usenetAccount':
          updateAccount(b.key,b.account);
          return res.json({ok:true});
        case 'report': {
          const to = integer(b.to, 1, Date.now() + day),
            from = integer(b.from, 1, to - 1);
          requireValid(to - from <= 366 * day);
          return res.json(maskLocal(report(from, to, integer(b.offset || 0, 0, 1000000), String(b.filter || ''))));
        }
        case 'import': {
          const existing = (getJsonSetting<any>('beta_settings', {}).qbitClients || []).find(
            (x: any) => x.id === b.id && x.type !== 'rutorrent',
          );
          requireValid(existing);
          return res.json(
            configure({
              type: 'qbit',
              url: existing.baseUrl,
              name: existing.label || 'qBittorrent',
              authMode: existing.authMode || 'webui',
              user: existing.username,
              secret: existing.authMode === 'apiKey' ? openSecret(existing.encryptedApiKey) : existing.password,
              enabled: false,
              minutes: 10,
            }),
          );
        }
        case 'hook': {
          const s = sources().find((x) => x.id === b.id && x.type === 'cross-seed');
          requireValid(s);
          const token = b.revoke ? '' : randomBytes(32).toString('hex');
          setJsonSetting(
            'observe.hook.' + s.id,
            token ? createHash('sha256').update(token).digest('hex') : '',
          );
          return res.json({ ok: true, token });
        }
        case 'remove': {
          const s = sources().find((x) => x.id === b.id);
          requireValid(s && b.confirm === true && typeof b.erase === 'boolean');
          if (busy.has(s.id) || active) return res.status(409).json({ ok: false, error: 'busy' });
          forgetSourceSession(s);
          removeSource(s, b.erase);
          return res.json({ ok: true });
        }
        case 'source':
          return res.json(configure(b));
        case 'options':
          return res.json(preferences(b));
        case 'compare':
          return res.json(compare(b));
        case 'cancel':
          active?.abort();
          return res.json({ ok: true });
        case 'test':
        case 'poll': {
          const s = sources().find((s) => s.id === b.id);
          requireValid(s && (b.action === 'test' || s.enabled));
          return res.json(await poll(s, b.action === 'test'));
        }
        default:
          throw Error();
      }
    } catch (e) {
      return res.status(400).json({ ok: false, error: e instanceof QbitError ? e.message : 'invalid' });
    }
  });
}
