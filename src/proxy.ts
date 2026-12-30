import { AsyncLocalStorage } from 'node:async_hooks';
import { readWireGuard, WireGuardError } from './wireguard.js';
import { ensureWireproxy, retainWireproxies, wireproxyRelay } from './wireproxy.js';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { getJsonSetting, setJsonSetting } from './db.js';
import { ensureSshSocks, getSshLocalEndpoint, type SshProxyConfig } from './sshTunnel.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ProxySettings {
  enabled: boolean;
  /** 'http' | 'https' | 'socks4' | 'socks5' | 'ssh' | 'wireguard' | 'direct' */
  type: string;
  host: string;
  port: string;
  username: string;
  password: string;
  /** SSH uniquement : clé privée PEM (alternative au mot de passe) */
  privateKey?: string;
  /** SSH uniquement : passphrase de la clé privée (optionnel) */
  passphrase?: string;
  encryptedWireguard?: string;
}

/**
 * Surcharge de proxy par tracker — pour tel ou tel site on passe par un autre
 * proxy que le proxy global. Pratique pour des sites qui blacklistent l'IP
 * du proxy principal.
 */
export interface ProxyOverride extends ProxySettings {
  id: string;
  label: string;
  direct: boolean;
  trackers: string[];
}

export interface ProxyAxiosConfig {
  proxy?: false;
  httpAgent?: unknown;
  httpsAgent?: unknown;
}

// ─── Lecture / écriture settings ──────────────────────────────────────────────

export function loadProxySettings(): ProxySettings {
  return getJsonSetting('proxy', defaultProxy());
}

export function saveProxySettings(proxy: ProxySettings): void {
  const keep = activeProfiles(proxy, loadProxyOverrides());
  setJsonSetting('proxy', proxy);
  retainWireproxies(keep);
}

export function loadProxyOverrides(): ProxyOverride[] {
  const raw = getJsonSetting('proxy_overrides', [] as ProxyOverride[]);
  return Array.isArray(raw) ? raw : [];
}

export function saveProxyOverrides(overrides: ProxyOverride[]): void {
  const keep = activeProfiles(loadProxySettings(), overrides);
  setJsonSetting('proxy_overrides', overrides);
  retainWireproxies(keep);
}

export function usesWireGuard(proxy: ProxySettings) {
  return proxy.enabled && proxy.type === 'wireguard';
}

function activeProfiles(global: ProxySettings, overrides: ProxyOverride[]) {
  const peers = new Map<string, string>();
  for (const proxy of [global, ...overrides.filter(o => !o.direct && o.trackers?.length)]) {
    if (!usesWireGuard(proxy)) continue;
    let profile;
    try {
      profile = readWireGuard(proxy.encryptedWireguard);
    } catch (error) {
      // Une clé perdue peut rendre plusieurs profils illisibles à la fois.
      // Laisser réparer les autres sans maintenir le tunnel de celui-ci.
      // Les accès réseau passent toujours par readWireGuard et restent bloqués.
      if (!(error instanceof WireGuardError)) throw error;
      const saved = proxy === global ? loadProxySettings()
        : loadProxyOverrides().find(o => o.id === (proxy as ProxyOverride).id);
      if (saved && usesWireGuard(saved) && saved.encryptedWireguard === proxy.encryptedWireguard) continue;
      throw error;
    }
    const { id, peer } = profile;
    if (peers.has(peer) && peers.get(peer) !== id) {
      throw new WireGuardError('WireGuard · cette clé est déjà utilisée par un autre profil actif');
    }
    peers.set(peer, id);
  }
  return new Set(peers.values());
}

export function publicProxy(proxy: ProxySettings) {
  const { encryptedWireguard, host, port, username, enabled, type } = proxy;
  const override = proxy as Partial<ProxyOverride>;
  return {
    enabled, type, host, port, username,
    id: override.id, label: override.label, direct: override.direct, trackers: override.trackers,
    hasWireguard: Boolean(encryptedWireguard),
    password: proxy.password ? '••••••••' : '',
    privateKey: proxy.privateKey ? '••••••••' : '',
    passphrase: proxy.passphrase ? '••••••••' : '',
  };
}

function defaultProxy(): ProxySettings {
  return {
    enabled: false,
    type: 'socks5',
    host: '',
    port: '',
    username: '',
    password: '',
  };
}

// ─── Résolution proxy pour un tracker donné ───────────────────────────────────

/**
 * Renvoie le proxy effectif pour un tracker :
 *  - s'il existe un override activé qui liste ce trackerId, on l'utilise
 *  - sinon, on retombe sur le proxy global
 *
 * Le retour est un ProxySettings (même forme) pour que les callers s'en
 * fichent : ils ne savent pas si c'est l'override ou le global.
 */
function currentProxy(trackerId?: string): ProxySettings {
  if (trackerId) {
    const override = loadProxyOverrides().find(
      o => o.enabled && Array.isArray(o.trackers) && o.trackers.includes(trackerId),
    );
    if (override?.direct) {
      return {
        enabled: false,
        type: 'direct',
        host: '',
        port: '',
        username: '',
        password: '',
      };
    }
    if (override?.type === 'wireguard') return override;
    if (override && override.host && override.port) {
      return {
        enabled: true,
        type:     override.type,
        host:     override.host,
        port:     override.port,
        username: override.username,
        password: override.password,
        privateKey: override.privateKey,
        passphrase: override.passphrase,
      };
    }
  }
  return loadProxySettings();
}

// Une collecte et ses replis restent sur la même route, y compris si les
// paramètres sont modifiés entre deux attentes (login, API, nouvelle tentative).
const operation = new AsyncLocalStorage<{ trackerId: string; proxy: ProxySettings }>();

export function withTrackerProxy<T>(trackerId: string, fn: () => T): T {
  return operation.run({ trackerId, proxy: currentProxy(trackerId) }, fn);
}

export function resolveProxyForTracker(trackerId?: string): ProxySettings {
  const initial = operation.getStore();
  const proxy = currentProxy(trackerId);
  if (initial && initial.trackerId === trackerId && (usesWireGuard(proxy) || usesWireGuard(initial.proxy))
    && (usesWireGuard(proxy) !== usesWireGuard(initial.proxy) ||
      proxy.encryptedWireguard !== initial.proxy.encryptedWireguard)) {
    throw new WireGuardError('WireGuard · configuration modifiée, relancez la collecte');
  }
  return proxy;
}

// ─── Config axios ─────────────────────────────────────────────────────────────

/** Extrait une SshProxyConfig depuis un ProxySettings de type 'ssh' (ou null). */
export function toSshConfig(proxy: ProxySettings): SshProxyConfig | null {
  if (proxy.type !== 'ssh' || !proxy.host || !proxy.port) return null;
  const port = Number.parseInt(proxy.port, 10);
  if (!Number.isFinite(port) || port <= 0) return null;
  return {
    host: proxy.host,
    port,
    username: proxy.username,
    password: proxy.password || undefined,
    privateKey: proxy.privateKey || undefined,
    passphrase: proxy.passphrase || undefined,
  };
}

/**
 * Prépare le tunnel SSH ou WireGuard avant getProxyConfig, synchrone.
 * Une route WireGuard sans relais doit toujours lever une erreur.
 */
export async function ensureProxyReady(trackerId?: string): Promise<void> {
  const proxy = resolveProxyForTracker(trackerId);
  if (usesWireGuard(proxy)) {
    await ensureWireproxy(readWireGuard(proxy.encryptedWireguard));
    return;
  }
  const ssh = toSshConfig(proxy);
  if (!ssh) return;
  try {
    await ensureSshSocks(ssh);
  } catch (err) {
    console.error('[Proxy SSH] Tunnel indisponible :', err instanceof Error ? err.message : err);
  }
}

export function buildProxyConfig(proxy: ProxySettings): ProxyAxiosConfig {
  if (usesWireGuard(proxy)) {
    const { agent } = wireproxyRelay(readWireGuard(proxy.encryptedWireguard));
    return { proxy: false, httpAgent: agent, httpsAgent: agent };
  }
  if (!proxy.enabled || !proxy.host || !proxy.port) return {};

  // Proxy SSH : on relaie via le SOCKS5 local adossé au tunnel SSH (déjà établi
  // par ensureProxyReady). S'il n'est pas prêt, pas de proxy (échec propre côté fetch).
  if (proxy.type === 'ssh') {
    const ssh = toSshConfig(proxy);
    const endpoint = ssh ? getSshLocalEndpoint(ssh) : null;
    if (!endpoint) return {};
    try {
      const agent = new SocksProxyAgent(`socks5://${endpoint.host}:${endpoint.port}`);
      return { httpAgent: agent, httpsAgent: agent };
    } catch (err: unknown) {
      console.error('[Proxy SSH] Erreur agent local :', err instanceof Error ? err.message : err);
      return {};
    }
  }

  const auth     = proxy.username && proxy.password
    ? `${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@`
    : '';
  const proxyUrl = `${proxy.type}://${auth}${proxy.host}:${proxy.port}`;

  try {
    const agent = proxy.type.startsWith('socks')
      ? new SocksProxyAgent(proxyUrl)
      : new HttpsProxyAgent(proxyUrl);
    return { httpAgent: agent, httpsAgent: agent };
  } catch (err: unknown) {
    console.error('[Proxy] Erreur de configuration :', err instanceof Error ? err.message : err);
    return {};
  }
}

export function getProxyConfig(trackerId?: string): ProxyAxiosConfig {
  return buildProxyConfig(resolveProxyForTracker(trackerId));
}

export function logProxyStatus(): void {
  const p = loadProxySettings();
  if (usesWireGuard(p)) {
    console.log('Proxy global · WireGuard (Wireproxy)');
  } else if (p.enabled && p.host && p.port) {
    console.log(`Proxy global : ${p.type}://${p.host}:${p.port}`);
  } else {
    console.log('Proxy global désactivé, connexion directe');
  }
  const overrides = loadProxyOverrides().filter(o => o.enabled);
  if (overrides.length > 0) {
    for (const o of overrides) {
      const target = o.trackers.join(', ') || '(aucun tracker)';
      const route = o.direct ? 'connexion directe' : usesWireGuard(o) ? 'WireGuard' : `${o.type}://${o.host}:${o.port}`;
      console.log(`  Override [${o.label || o.id}] -> ${route} pour ${target}`);
    }
  }
}
