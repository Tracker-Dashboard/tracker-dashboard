import { safe } from './compare.js';
import { digest, requireValid, type Client } from './transport.js';

// Keep an explicit allowlist. The IRC and feed APIs also return connection settings.
function row(value: unknown): asserts value is Record<string, unknown> {
  requireValid(value !== null && typeof value === 'object' && !Array.isArray(value));
}
function label(value: unknown) {
  requireValid(typeof value === 'string' && value.trim());
  return safe(value.trim());
}
function flag(value: unknown) {
  requireValid(typeof value === 'boolean');
  return value;
}
function count(value: unknown) {
  requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
  return value;
}
function timestamp(value: unknown) {
  if (value == null || value === '' || (typeof value === 'string' && value.startsWith('0001-01-01'))) return;
  requireValid(typeof value === 'string' && Number.isFinite(Date.parse(value)));
  return Date.parse(value);
}
function channel(c: unknown) {
  row(c);
  requireValid(typeof c.name === 'string' && c.name.trim());
  const name = c.name.trim().split(/\s/)[0];
  const enabled = flag(c.enabled), monitoring = flag(c.monitoring);
  const errors = Array.isArray(c.connection_errors) ? c.connection_errors.length : 0;
  return {
    // Display redaction can give distinct channels the same label.
    key: digest(name),
    name: safe(name),
    state: !enabled ? 'disabled' : monitoring ? 'monitoring' : errors ? 'error' : 'idle',
    since: enabled && monitoring ? timestamp(c.monitoring_since) : undefined,
    last: timestamp(c.last_announce),
    errors,
  };
}
function network(n: unknown) {
  row(n);
  const enabled = flag(n.enabled), connected = flag(n.connected), healthy = flag(n.healthy);
  requireValid(Array.isArray(n.channels));
  return {
    id: count(n.id),
    name: n.name === '' ? 'IRC #' + n.id : label(n.name),
    state: !enabled ? 'disabled' : !connected ? 'offline' : healthy ? 'online' : 'degraded',
    since: enabled && connected ? timestamp(n.connected_since) : undefined,
    errors: Array.isArray(n.connection_errors) ? n.connection_errors.length : 0,
    channels: n.channels.map(channel),
  };
}
function feed(f: unknown) {
  row(f);
  return {
    name: f.name === '' ? '#' + count(f.id) : label(f.name),
    type: typeof f.type === 'string' && ['TORZNAB', 'NEWZNAB', 'RSS'].includes(f.type) ? f.type : '',
    enabled: flag(f.enabled),
    last: timestamp(f.last_run),
    next: timestamp(f.next_run),
  };
}
function stats(s: unknown) {
  row(s);
  return {
    total: count(s.total_count),
    matched: count(s.filtered_count),
    filteredOut: count(s.filter_rejected_count),
    approved: count(s.push_approved_count),
    rejected: count(s.push_rejected_count),
    errors: count(s.push_error_count),
  };
}

// A restricted key can monitor IRC without granting access to feeds or releases.
async function optional(c: Client, path: string): Promise<unknown> {
  try {
    return await c.read(path);
  } catch (e) {
    if (e instanceof Error && /^HTTP (403|404)$/.test(e.message)) return undefined;
    throw e;
  }
}
export async function autobrr(c: Client) {
  const irc = await c.read('/api/irc');
  requireValid(Array.isArray(irc));
  const networks = irc.map(network);
  const releases = await optional(c, '/api/release/stats');
  const feeds = await optional(c, '/api/feeds');
  requireValid(feeds === undefined || Array.isArray(feeds));
  return {
    networks,
    stats: releases === undefined ? undefined : stats(releases),
    feeds: feeds?.map(feed),
  };
}

type Snapshot = Awaited<ReturnType<typeof autobrr>>;
export function ircProblem({ networks }: Snapshot) {
  return networks.some((n) => n.state !== 'disabled' &&
    (n.state !== 'online' || n.errors > 0 ||
      n.channels.some((ch) => ch.state !== 'disabled' && (ch.state !== 'monitoring' || ch.errors > 0))));
}

// Compare successful snapshots only. Missing or disabled entries are not outages.
// A lost network produces one transition, even if all its channels drop with it.
export function ircChanges(before: Snapshot | undefined, after: Snapshot) {
  const changes: { name: string; channel: string; previous: string; state: string }[] = [];
  if (!before) return changes;
  const previous = new Map(before.networks.map((n) => [n.id, n]));
  for (const n of after.networks) {
    const old = previous.get(n.id);
    if (!old || old.state === 'disabled' || n.state === 'disabled') continue;
    if (old.state !== n.state)
      changes.push({ name: n.name, channel: '', previous: old.state, state: n.state });
    if (old.state === 'offline' || n.state === 'offline') continue;
    const channels = new Map(old.channels.map((c) => [c.key, c.state]));
    for (const c of n.channels) {
      const was = channels.get(c.key);
      if (was && was !== c.state && was !== 'disabled' && c.state !== 'disabled')
        changes.push({ name: n.name, channel: c.name, previous: was, state: c.state });
    }
  }
  return changes;
}
