import { validateJsonProfile, type JsonProfile } from './usenetJson.js';
import { validateLayout, type Layout } from './rendered.js';
import {
  integrated,
  type Site,
  accountTarget,
  changeSchedule,
  configureAccount,
  testAccount,
  saveAccount,
  forgetAccount,
  info,
  siteFor,
  syncAccount,
} from './usenetAccounts.js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { cachedIcon, refreshIcons } from './usenetLogos.js';
import { getJsonSetting, setJsonSetting } from '../db.js';
import { correlations, options, sources, sql, status } from './store.js';
import { day, hour } from './sources.js';
import { digest, requireValid } from './transport.js';

type Account = {
  plan?: string;
  expires?: string;
  annual?: number;
  queries?: number;
  grabs?: number;
  hours?: number;
};
function validate(a: Account) {
  requireValid(
    a &&
      typeof a === 'object' &&
      !Array.isArray(a) &&
      Object.keys(a).every((k) => ['plan', 'expires', 'annual', 'queries', 'grabs', 'hours'].includes(k)),
  );
  if (a.plan !== undefined) requireValid(typeof a.plan === 'string' && /^[\p{L}\d +.-]{1,32}$/u.test(a.plan));
  if (a.expires !== undefined)
    requireValid(
      typeof a.expires === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(a.expires) &&
        Number.isFinite(Date.parse(a.expires)) &&
        new Date(a.expires).toISOString().startsWith(a.expires),
    );
  if (a.annual !== undefined) requireValid(Number.isFinite(a.annual) && a.annual >= 0 && a.annual <= 100000);
  for (const n of [a.queries, a.grabs])
    if (n !== undefined) requireValid(Number.isInteger(n) && n > 0 && n <= 100000000);
  if (a.hours !== undefined) requireValid([1, 24].includes(a.hours));
}
const summaryKeys = ['queryUsed', 'queries', 'grabUsed', 'grabs', 'periodDays', 'credits', 'expiry'] as const;
type SummaryMap = Partial<Record<(typeof summaryKeys)[number], string>>;

// Match only explicitly mapped fields. Local selectors and credentials stay on the server.
function summarize(mapping: SummaryMap | undefined, fields: { label: string; value: string }[] | undefined, now: number) {
  if (!mapping || !fields) return;
  const number = (label?: string) => {
    const values = fields.filter((f) => f.label === label);
    if (values.length === 1 && /^\d{1,10}$/.test(values[0].value)) return Number(values[0].value);
  };
  const today = new Date(now).toISOString().slice(0, 10);
  const expiries = mapping.expiry
    ? fields.filter((f) => f.label.startsWith(mapping.expiry + ' · ') && /^\d{1,10}$/.test(f.value))
        .map((f) => ({ day: f.label.slice(mapping.expiry!.length + 3), amount: Number(f.value) }))
        .filter(({ day, amount }) => amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today &&
          Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day))
        .sort((a, b) => a.day.localeCompare(b.day))
    : [];
  const next = expiries[0]?.day;
  return {
    queryUsed: number(mapping.queryUsed), queries: number(mapping.queries),
    grabUsed: number(mapping.grabUsed), grabs: number(mapping.grabs),
    periodDays: number(mapping.periodDays), credits: number(mapping.credits),
    next, amount: next ? expiries.reduce((sum, e) => sum + (e.day === next ? e.amount : 0), 0) : undefined,
  };
}

type Profile = {
  installationId?: string;
  summary?: SummaryMap;
  version: 1;
  name: string;
  host: string;
  monogram: string;
  defaults?: Account;
  logo?: string;
  login?: string;
  account?: string;
  marker?: string;
  quotas?: boolean;
  alias?: string;
  layout?: Layout;
  json?: JsonProfile;
  newznab?: string;
  snapshot?: { at: string; fields: { label: string; value: string; warning?: boolean }[] };
};
const profileDir = 'config/usenet';
const maxProfiles = 100;
const localId = (host: string) => 'local-' + digest(host).slice(0, 24);
const maxProfileBytes = 32 * 1024;

// Only a stored document may need space for the server-generated UUID.
const storedBytes = maxProfileBytes + Buffer.byteLength(',"installationId":"' + '0'.repeat(36) + '"');

function parseProfile(raw: string, stored = false): Profile {
  requireValid(typeof raw === 'string' && Buffer.byteLength(raw) <= (stored ? storedBytes : maxProfileBytes));
  const p: Profile = JSON.parse(raw);
  requireValid(
    p.version === 1 &&
      Object.keys(p).every((k) =>
        [
          'version',
          'installationId',
          'name',
          'host',
          'monogram',
          'defaults',
          'logo',
          'login',
          'account',
          'marker',
          'quotas',
          'snapshot',
          'summary',
          'alias',
          'layout',
          'json',
          'newznab',
        ].includes(k),
      ) &&
      typeof p.name === 'string' &&
      p.name.trim() &&
      p.name.length <= 100 &&
      typeof p.host === 'string' &&
      /^[a-z0-9.-]{1,253}$/i.test(p.host) &&
      typeof p.monogram === 'string' &&
      /^[\p{L}\d]{1,4}$/u.test(p.monogram),
  );
  if (p.installationId !== undefined) {
    requireValid(typeof p.installationId === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(p.installationId));
  } else requireValid(Buffer.byteLength(raw) <= maxProfileBytes);
  if (p.marker !== undefined)
    requireValid(typeof p.marker === 'string' && /^[\p{L} -]{2,36}$/u.test(p.marker));
  if (p.quotas !== undefined) requireValid(typeof p.quotas === 'boolean');
  for (const endpoint of [p.login, p.account])
    if (endpoint !== undefined)
      requireValid(
        typeof endpoint === 'string' &&
          /^\/[a-zA-Z0-9_-][a-zA-Z0-9._/-]{0,99}$/.test(endpoint) &&
          !endpoint.includes('..'),
      );
  if (p.logo !== undefined)
    requireValid(typeof p.logo === 'string' && /^iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(p.logo));
  if (p.defaults !== undefined) {
    validate(p.defaults);
    requireValid(p.defaults.expires === undefined);
  }
  if (p.summary !== undefined) {
    requireValid(
      p.summary && typeof p.summary === 'object' && !Array.isArray(p.summary) &&
      Object.entries(p.summary).every(([k, v]) => summaryKeys.some((key) => key === k) &&
        typeof v === 'string' && v.trim().length > 0 && v.length <= 64),
    );
  }
  if (p.snapshot !== undefined) {
    const snap = p.snapshot;
    requireValid(
      snap &&
        Object.keys(snap).every((k) => ['at', 'fields'].includes(k)) &&
        typeof snap.at === 'string' &&
        /^\d{4}-\d{2}-\d{2}T/.test(snap.at) &&
        Number.isFinite(Date.parse(snap.at)) &&
        Array.isArray(snap.fields) &&
        snap.fields.length > 0 &&
        snap.fields.length <= 60 &&
        snap.fields.every(
          (f) =>
            f &&
            Object.keys(f).every((k) => ['label', 'value', 'warning'].includes(k)) &&
            typeof f.label === 'string' &&
            f.label.length > 0 &&
            f.label.length <= 64 &&
            typeof f.value === 'string' &&
            f.value.length <= 100 &&
            (f.warning === undefined || typeof f.warning === 'boolean'),
        ),
    );
  }
  if (p.alias !== undefined)
    requireValid(typeof p.alias === 'string' && /^[\p{L}\d -]{3,48}$/u.test(p.alias));
  if (p.json !== undefined || p.newznab !== undefined) {
    requireValid(!p.layout && !p.login && !p.account && !p.marker && !p.snapshot);
    const host = p.host.toLowerCase();
    validateIndexerHost(host);
    requireValid(!integrated.some((d) => d.host === host || siteFor(d.host)?.host === host));
    if (p.newznab !== undefined) {
      requireValid(p.json === undefined && p.quotas === false && !p.summary);
      requireValid(typeof p.newznab === 'string' && p.newznab.length <= 120 &&
        /^(?:\/[a-zA-Z0-9_-]+)*\/api$/.test(p.newznab));
    } else validateJsonProfile(p.json!);
  }
  if (p.layout !== undefined) {
    requireValid(!p.login && !p.account && !p.snapshot);
    validateLayout(p.layout);
  }
  return p;
}

function profileFiles() {
  return fs.readdirSync(profileDir, { withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith('.json'));
}

function profiles() {
  const items: Profile[] = [];
  let invalid = 0;
  if (!fs.existsSync(profileDir)) return { items, invalid };
  try {
    for (const file of profileFiles().slice(0, maxProfiles)) {
      try {
        const path = profileDir + '/' + file.name;
        requireValid(fs.statSync(path).size <= storedBytes);
        items.push(parseProfile(fs.readFileSync(path, 'utf8'), true));
      } catch {
        invalid++;
      }
    }
  } catch {
    invalid++;
  }
  return { items, invalid };
}

function validateIndexerHost(host: string) {
  requireValid(host && host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
    !/\.(?:localhost|local|internal|lan|home|arpa|onion)$/.test(host) &&
    new URL('https://' + host).hostname === host);
}

// Import only generic definitions. Local snapshots may contain account data.
export function importProfile(raw: string) {
  let profile: Profile;
  try {
    profile = parseProfile(raw);
    if (profile.snapshot) return { error: 'snapshot' };
    const host = profile.host.toLowerCase();
    validateIndexerHost(host);
    const layout = profile.layout;
    if (layout) {
      requireValid(Object.keys(layout).every((k) => ['route', 'cookie', 'ready', 'fields'].includes(k)));
      const keys = ['label', 'selector', 'contains', 'optional', 'index', 'minus', 'kind', 'total', 'span'];
      requireValid(layout.fields.every((field) => Object.keys(field).every((k) => keys.includes(k))));
    }
  } catch {
    return { error: 'invalid' };
  }

  const host = profile.host.toLowerCase();
  const id = localId(host);
  try {
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    requireValid(fs.lstatSync(profileDir).isDirectory());
    const path = profileDir + '/' + id + '.json';
    if (fs.existsSync(path) || integrated.some((d) => d.host === host || siteFor(d.host)?.host === host) ||
        personalSites().some((p) => p.host === host) ||
        profiles().items.some((p) => p.host.toLowerCase() === host))
      return { error: 'duplicate' };
    if (profileFiles().length >= maxProfiles) return { error: 'limit' };
    // A replacement may target the same host with different routes or selectors.
    // Never accept the previous installation's authorization, even on an identical upload.
    const contents = JSON.stringify({ ...profile, installationId: randomUUID() });
    requireValid(Buffer.byteLength(contents) <= storedBytes);
    const tmp = profileDir + '/.' + randomUUID() + '.tmp';
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(fd, contents);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      // Publish a complete file exclusively, including when another writer won the race.
      try {
        fs.linkSync(tmp, path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { error: 'duplicate' };
        throw error;
      }
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // A leftover .tmp is never loaded or counted as a profile.
        console.warn('[Usenet] Temporary profile cleanup failed');
      }
    }
    return { ok: true, id };
  } catch {
    return { error: 'storage' };
  }
}

export function maskLocal<T>(data: T): T {
  const items = profiles().items.filter((p) => p.alias);
  if (!items.length) return data;
  const labels = new Map<string, string>();
  for (const p of items) {
    labels.set(p.host.toLowerCase(), p.alias!);
    labels.set(p.name.toLowerCase(), p.alias!);
  }
  for (const c of catalog()) {
    const alias = labels.get(c.host?.toLowerCase() || '');
    if (alias && c.name) labels.set(c.name.toLowerCase(), alias);
  }
  const words = [...labels.keys()]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp('(?<![a-z0-9])(?:' + words.join('|') + ')(?![a-z0-9])', 'gi');
  // The client submits keys, targets and comparison entries verbatim. Only redact display text.
  const text = (value: string) => value.replace(re, (k) => labels.get(k.toLowerCase()) || k);
  const fields = new Set(['name', 'channel', 'host', 'label', 'tracker', 'title', 'collector', 'query', 'app', 'category']);
  const lists = new Set(['alerts', 'aliases', 'tags', 'pausedIndexers']);
  return JSON.parse(JSON.stringify(data, (key, value) => {
    if (typeof value === 'string' && (!key || fields.has(key))) return text(value);
    if (Array.isArray(value) && lists.has(key))
      return value.map((v) => typeof v === 'string' ? text(v) : v);
    return value;
  }));
}
function imported() {
  const list = sources()
    .filter((s) => s.type === 'prowlarr')
    .flatMap((s) => {
      const st = status(s.id);
      return (st.catalog || [])
        .filter((c) => c.protocol.toLowerCase() === 'usenet')
        .map((c) => ({
          ...c,
          // A local Newznab gateway is not the website. Never send credentials to it.
          host: c.name.toLowerCase() === 'nzbking' && ['127.0.0.1', 'localhost', 'nzbking-bridge'].includes(c.host || '')
            ? 'nzbking.com' : c.host,
          standalone: false,
          enabled: s.enabled,
          key: s.id + ':' + c.id,
          source: s.id,
          collector: s.name,
          last: st.last,
          stale:
            !s.enabled ||
            !!st.error ||
            !st.last ||
            Date.now() - st.last > Math.max(3 * s.minutes, 30) * 60000,
        }));
    });
  return list;
}
function definitions(items: Profile[]) {
  const defs = integrated.map((d) => ({ ...d, name: profileFor(items, d.host, d.name)?.alias ?? d.name }));
  for (const p of items) {
    const host = p.host.toLowerCase();
    if (!defs.some((d) => d.host === host) && profileFor(items, host, p.name) && siteFor(host, p))
      defs.push({ host, name: p.alias ?? p.name, id: localId(host) });
  }
  return defs;
}
function enabledIds() {
  return new Set([
    ...getJsonSetting<string[]>('usenet.added', []),
    ...(getJsonSetting('usenet.triboo', false) ? ['triboo'] : []),
  ]);
}
// Personal definitions have their own account keys. Never apply them to Prowlarr imports.
type Personal = Pick<Site, 'host' | 'api' | 'login' | 'account' | 'emailLogin' | 'marker' | 'apiOnly'> & {
  id: string;
  name: string;
};
function personalSites() {
  return getJsonSetting<Personal[]>('usenet.personal', []);
}
export function createIndexer(input: unknown) {
  requireValid(input && typeof input === 'object' && !Array.isArray(input));
  const fields = Object.entries(input);
  requireValid(fields.every(([k, v]) =>
    ['name', 'host', 'api', 'login', 'account', 'marker', 'emailLogin', 'apiOnly'].includes(k) &&
    (['emailLogin', 'apiOnly'].includes(k) ? typeof v === 'boolean' : typeof v === 'string'),
  ));
  const site = Object.fromEntries(fields) as Personal;
  requireValid(site.name && /^[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,59}$/u.test(site.name) && site.name === site.name.trim());
  validateIndexerHost(site.host);
  for (const path of [site.api, site.login, site.account]) {
    if (path !== undefined)
      requireValid(/^\/[a-zA-Z0-9._/-]{0,120}$/.test(path) && !/\.\.|\/\//.test(path) &&
        new URL(path, 'https://' + site.host).pathname === path);
  }
  if (site.marker !== undefined) requireValid(/^[\p{L} -]{2,36}$/u.test(site.marker));
  requireValid(!site.emailLogin || site.login);
  requireValid(!site.apiOnly || (site.api && !site.login && !site.account && !site.marker));
  const saved = personalSites();
  const { items } = profiles();
  requireValid(saved.length < 100 && ![...definitions(items), ...saved, ...imported()].some((d) =>
    d.host === site.host || d.name.toLowerCase() === site.name.toLowerCase() ||
    (d.host && siteFor(d.host)?.host === site.host),
  ) && !items.some((p) => p.host.toLowerCase() === site.host));
  site.id = 'custom-' + randomUUID();
  setJsonSetting('usenet.personal', [...saved, site]);
  return { key: 'web:' + site.id };
}
function capabilities(site?: Site) {
  return site && {
    api: !!site.api, form: !!site.login, cookie: !site.apiOnly, browser: !!site.layout,
    ...(site.json && { json: true }),
  };
}
function catalog(items = profiles().items) {
  const list: (ReturnType<typeof imported>[number] & { personal?: Personal })[] = imported();
  const ids = enabledIds();
  const saved = new Map(personalSites().map((site) => [site.id, site]));
  for (const { id, name, host } of [...definitions(items), ...saved.values()]) {
    const personal = saved.get(id);
    if (personal || ids.has(id))
      list.push({
        id,
        name,
        host,
        personal,
        key: 'web:' + id,
        source: 'web',
        protocol: 'usenet',
        collector: 'Usenet',
        last: undefined,
        enabled: true,
        standalone: true,
        stale: false,
      });
  }
  return list;
}
// Only expose a host, never a configured API URL, credentials or an aliased domain.
function websiteHost(host?: string, profile?: Profile) {
  if (!host || profile?.alias || !/^([a-z0-9-]+\.)+[a-z]{2,63}$/i.test(host)) return;
  return siteFor(host, profile)?.host ?? (host === 'api.dognzb.cr' ? 'dognzb.cr' : host);
}
function iconId(host: string | undefined, items: Profile[]) {
  if (!host || items.some((p) => p.host.toLowerCase() === host && (p.alias || p.logo))) return;
  return integrated.find((d) => d.host === host)?.id;
}
function iconTargets(items: Profile[]) {
  const list = catalog(items);
  return integrated
    .filter(
      (d) =>
        list.some((c) => c.host === d.host && c.enabled && !c.disabled && !(Number(c.until) > Date.now())) &&
        iconId(d.host, items),
    )
    .map((d) => ({ id: d.id, host: siteFor(d.host)!.host }));
}
export function indexerSettings() {
  const { items, invalid } = profiles(),
    ids = enabledIds(),
    list = imported();
  return {
    invalid,
    options: definitions(items).map(({ id, name, host }) => ({
      id,
      name,
      capabilities: capabilities(siteFor(host, profileFor(items, host, name))),
      added: ids.has(id),
      imported: list.some((c) => c.host === host),
    })),
    active: catalog(items).map((c) => {
      const profile = profileFor(items, c.host || '', c.name);
      return {
        name: profile?.alias ?? c.name,
        websiteHost: websiteHost(c.host, profile),
        key: c.key,
        personal: !!c.personal,
        capabilities: capabilities(c.personal ?? siteFor(c.host || '', profile)),
        standalone: c.standalone,
      };
    }),
  };
}
export async function refreshIndexerIcons(force = false) {
  const result = await refreshIcons(iconTargets(profiles().items), force);
  const items = profiles().items;
  return {
    ...result,
    icons: catalog(items)
      .map((c) => ({ key: c.key, icon: cachedIcon(iconId(c.host, items)) }))
      .filter((c) => c.icon),
  };
}
function toggleIndexer(id: string, enabled: boolean) {
  const ids = enabledIds();
  const saved = personalSites();
  const personal = saved.find((site) => site.id === id);
  const d = personal ?? definitions(profiles().items).find((x) => x.id === id);
  requireValid(d && typeof enabled === 'boolean');
  if (enabled) {
    requireValid(!personal && !imported().some((c) => c.host === d.host));
    ids.add(id);
  } else {
    forgetAccount('web:' + id);
    setJsonSetting('usenet.account.web:' + id, {});
    ids.delete(id);
    if (personal) setJsonSetting('usenet.personal', saved.filter((site) => site.id !== id));
  }
  setJsonSetting('usenet.added', [...ids]);
  if (id === 'triboo') setJsonSetting('usenet.triboo', false);
}
function profileFor(items: Profile[], host: string, name: string) {
  const matched = items.filter((p) => p.host.toLowerCase() === host);
  return matched.length === 1 ? matched[0] : matched.find((p) => p.name.toLowerCase() === name.toLowerCase());
}
export async function accountAction(b: any) {
  if (b.action === 'usenetTriboo' || b.action === 'usenetToggle') {
    toggleIndexer(b.action === 'usenetTriboo' ? 'triboo' : b.id, b.enabled);
    return;
  }
  const c = catalog().find((c) => c.key === b.key);
  requireValid(c);
  if (b.action === 'usenetForget') return forgetAccount(c.key);
  const site = c.personal ?? siteFor(c.host || '', profileFor(profiles().items, c.host || '', c.name));
  requireValid(site && c.enabled && !c.disabled && !(Number(c.until) > Date.now()));
  if (b.action === 'usenetSchedule') return changeSchedule(c.key, site, b.auto);
  if (b.action === 'usenetTest' || b.action === 'usenetSave') {
    requireValid(b.host === accountTarget(site));
    if (b.action === 'usenetTest') return testAccount(c.key, site, b.login);
    requireValid(b.login === undefined);
    return saveAccount(c.key, site, b.token, b.auto);
  }
  if (b.action === 'usenetConfigure') {
    requireValid(b.host === accountTarget(site));
    return configureAccount(c.key, site, b.login, b.auto, () => {
      const { items } = profiles();
      const current = catalog(items).find((row) => row.key === c.key);
      if (!current || current.host !== c.host || !current.enabled || current.disabled) return false;
      const host = current.host || '';
      const activeSite = current.personal ?? siteFor(host, profileFor(items, host, current.name));
      return !!activeSite && accountTarget(activeSite) === b.host;
    });
  }
  await syncAccount(c.key, site);
}
export async function scheduledAccounts() {
  const { items } = profiles();
  for (const c of catalog(items)) {
    if (!c.enabled || c.disabled || Number(c.until) > Date.now()) continue;
    const site = c.personal ?? siteFor(c.host || '', profileFor(items, c.host || '', c.name));
    if (site && (await syncAccount(c.key, site, true))) break;
  }
}
export function updateAccount(key: string, account: Account) {
  requireValid(catalog().some((c) => c.key === key));
  validate(account);
  setJsonSetting('usenet.account.' + key, account);
}

function comparisons(keys: Set<string>, from: number) {
  const stats = new Map<string, { samples: number; unique: number; shared: number }>();
  for (const row of sql(
    "SELECT data FROM obs_runs WHERE status='ok' AND at>=? ORDER BY at DESC LIMIT 50",
  ).all(from)) {
    const run = JSON.parse(String(row.data));
    const selected = run.keys.filter((k: string) => keys.has(k));
    if (selected.length < 2) continue;
    for (const key of selected) {
      const metric = stats.get(key) || { samples: 0, unique: 0, shared: 0 };
      metric.samples++;
      for (const group of run.groups) {
        const members = group.entries
          .map((e: { source: string }) => e.source)
          .filter((k: string) => keys.has(k));
        if (members.includes(key)) members.length === 1 ? metric.unique++ : metric.shared++;
      }
      stats.set(key, metric);
    }
  }
  return stats;
}
export function usenet(days: number) {
  requireValid([7, 30, 90, 365].includes(days));
  const now = Date.now(),
    from = Math.floor(now / day) * day - (days - 1) * day;
  const { items, invalid } = profiles(),
    list = catalog(items);
  const stats = comparisons(new Set(list.map((c) => c.key)), from);
  const sab = sources()
    .filter((s) => s.type === 'sab')
    .map((s) => s.id);
  // Only an unambiguous ID can contribute to the price per completion.
  const hosts = new Map<string, string | null>();
  for (const c of list)
    if (c.host) {
      const hash = digest(c.host).slice(0, 12);
      hosts.set(hash, hosts.has(hash) ? null : c.key);
    }
  const done = new Map<string, { confirmed: number; probable: number }>();
  if (sab.length)
    for (const row of sql(`WITH terminal AS MATERIALIZED (
    SELECT json_extract(details,'$.host') host,${correlations} FROM obs_events e
    WHERE kind IN ('done','failed') AND kind='done' AND at>=? AND at<=? AND details IS NOT NULL
    AND source IN (SELECT value FROM json_each(?)))
    SELECT exact,probable,host,count(*) n FROM terminal GROUP BY 1,2,3`).all(
      from,
      now,
      JSON.stringify(sab),
    )) {
      const byHost = hosts.get(String(row.host));
      if (!row.exact && row.probable && byHost && row.probable !== byHost) continue;
      const key = String(row.exact || row.probable || byHost || '');
      if (!key) continue;
      const stats = done.get(key) || { confirmed: 0, probable: 0 };
      stats[row.exact ? 'confirmed' : 'probable'] += Number(row.n);
      done.set(key, stats);
    }
  const activity =
    sql(`SELECT bucket-bucket%86400000 at,sum(calls) calls,sum(searches) searches,sum(grabs) grabs,
    sum(errors) errors,sum(ms) ms,sum(timed) timed FROM obs_hours WHERE bucket>=? AND bucket<=?
    AND source=? AND idx=? GROUP BY 1 ORDER BY 1`);
  const measured = sql(
    'SELECT sum(measured) measured,sum(positive) positive,sum(hits) hits FROM obs_search WHERE bucket>=? AND bucket<=? AND source=? AND idx=?',
  );
  // Read the rolling windows once, including RSS and comparison traffic.
  const usage = list.length
    ? sql(`SELECT source,idx,
    count(*) FILTER(WHERE kind IN ('search','rss')) queries,count(*) FILTER(WHERE kind='grab') grabs,
    count(*) FILTER(WHERE kind IN ('search','rss') AND at>?) hourlyQueries,
    count(*) FILTER(WHERE kind='grab' AND at>?) hourlyGrabs
    FROM obs_events WHERE at>? AND at<=? AND kind IN ('search','rss','grab')
    AND (kind='grab' OR json_extract(details,'$.cached') IS NOT 1) GROUP BY source,idx`).all(
        now - hour,
        now - hour,
        now - day,
        now,
      )
    : [];
  const block = sql('SELECT seen FROM obs_blocks WHERE source=? AND idx=? AND until=?');
  const rows = list.map((c) => {
    const profile = profileFor(items, c.host || '', c.name);
    const site = c.personal ?? siteFor(c.host || '', profile);
    const sync = site ? info(c.key, site) : undefined;
    const account = getJsonSetting<Account>('usenet.account.' + c.key, {});
    const settings = {
      expires: c.vipExpiration,
      ...profile?.defaults,
      plan: sync?.web?.plan ?? profile?.defaults?.plan,
      ...account,
    };
    if (!account.expires && sync?.web?.lifetime) settings.expires = undefined;
    else if (sync?.web?.expires && !account.expires) settings.expires = sync.web.expires;
    const hours = settings.hours ?? c.hours ?? 24;
    const queries = profile?.quotas === false ? undefined : (settings.queries ?? c.limit),
      grabs = profile?.quotas === false ? undefined : (settings.grabs ?? c.grabLimit);
    const used = usage.find((x) => x.source === c.source && x.idx === c.id);
    const remaining = (limit?: number, n?: unknown) =>
      limit && used ? Math.max(0, limit - Number(n)) : null;
    const history = activity.all(from, now, c.source, c.id);
    const origin = done.get(c.key);
    const until = c.until && c.until > now ? c.until : undefined;
    const prolonged = until && Number(block.get(c.source, c.id, until)?.seen) <= now - hour;
    const confirmed = Number(origin?.confirmed) || null;
    const cost = confirmed && settings.annual != null ? (settings.annual * days) / 365 / confirmed : null;
    return {
      key: c.key,
      sync,
      standalone: c.standalone,
      name: profile?.alias ?? c.name,
      websiteHost: websiteHost(c.host, profile),
      collector: c.collector,
      stale: c.stale,
      last: c.last,
      disabled: c.disabled,
      until,
      prolonged,
      local: !!profile,
      quotas: profile?.quotas !== false,
      counters: summarize(profile?.summary, sync?.readings ?? profile?.snapshot?.fields, now),
      snapshot: sync?.readings ? { at: sync.at, fields: sync.readings } : profile?.snapshot,
      logo: profile?.alias ? undefined : profile?.logo,
      icon: cachedIcon(iconId(c.host, items)),
      monogram: profile?.monogram || c.name.slice(0, 2).toUpperCase(),
      account,
      settings,
      hours,
      queries,
      grabs,
      queryLeft: remaining(queries, hours === 1 ? used?.hourlyQueries : used?.queries),
      grabLeft: remaining(grabs, hours === 1 ? used?.hourlyGrabs : used?.grabs),
      history,
      ...measured.get(from, now, c.source, c.id),
      confirmed,
      probable: Number(origin?.probable) || null,
      cost,
      comparison: stats.get(c.key),
    };
  });
  return {
    rows,
    invalid,
    from,
    now,
    sab: sources().some((s) => s.type === 'sab' && s.enabled),
    raw: options().raw,
    summary: options().summary,
  };
}

export function bridgeAccount(key: string, host: string) {
  const row = catalog().find(c => c.key === key);
  const site = siteFor(host);
  if (!row || !site || row.personal || !row.enabled || row.disabled || siteFor(row.host || '')?.host !== site.host)
    return false;
  const s = info(key, site);
  return !!s.auto && !s.webError && !!s.web;
}
