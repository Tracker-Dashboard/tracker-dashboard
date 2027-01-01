import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { type Credentials, type StatSource, type TrackerConfig, type TrackerStats } from './types.js';
import { applyEnginePreset, legacyGuidedEngine } from './trackerTemplates.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string) => Database;
};

const CONFIG_DIR = path.join(process.cwd(), 'config');
const DEFAULT_TRACKERS_DIR = path.join(process.cwd(), 'default-trackers');
const DB_PATH = path.join(CONFIG_DIR, 'tracker-dashboard.sqlite');
const CREDENTIALS_PATH = path.join(CONFIG_DIR, 'credentials.json');

interface Statement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}

interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
}

export interface TrackerSchedule {
  trackerId: string;
  enabled: boolean;
  intervalHours: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
}

export interface TrackerCredentialSummary {
  trackerId: string;
  username: string;
  hasPassword: boolean;
  updatedAt: string | null;
}

export interface TrackerDefinitionSummary {
  id: string;
  name: string;
  baseUrl: string;
  file: string;
  enabled: boolean;
}

export interface StatSnapshotSummary {
  trackerId: string;
  trackerName: string;
  status: string;
  error: string | null;
  fields: Record<string, string | number>;
  capturedAt: string;
}

let db: Database | null = null;

// SQLite CURRENT_TIMESTAMP est en UTC mais renvoie "YYYY-MM-DD HH:MM:SS",
// sans suffixe de fuseau. Les navigateurs l'interprètent alors comme une heure
// locale. Normaliser ce format en ISO UTC avant de l'exposer à l'API.
function dbTimestampToIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const raw = String(value).trim();
  const sqliteUtc = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(raw);
  return sqliteUtc ? `${sqliteUtc[1]}T${sqliteUtc[2]}Z` : raw;
}

export function getDb(): Database {
  if (!db) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    migrate(db);
  }
  return db;
}

function migrate(database: Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tracker_credentials (
      tracker_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      password TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tracker_configs (
      tracker_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      config_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS collection_metrics (
      tracker_id TEXT NOT NULL,
      engine TEXT NOT NULL,
      outcome TEXT NOT NULL,
      attempts INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      PRIMARY KEY (tracker_id, engine, outcome)
    );

    CREATE TABLE IF NOT EXISTS tracker_schedule (
      tracker_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      interval_hours INTEGER NOT NULL DEFAULT 24,
      next_run_at TEXT,
      last_run_at TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS stat_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tracker_id TEXT NOT NULL,
      tracker_name TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      fields_json TEXT NOT NULL,
      captured_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_stat_snapshots_tracker_time
      ON stat_snapshots (tracker_id, captured_at);

    -- Figer l'éligibilité avant que le premier démarrage ne peuple la base.
    INSERT OR IGNORE INTO settings (key, value)
    SELECT 'flaresolverr_smeinecke_notice_v1',
      CASE WHEN EXISTS (SELECT 1 FROM tracker_configs) OR EXISTS (SELECT 1 FROM settings)
        THEN 'true' ELSE 'false' END;
  `);
}

export function getJsonSetting<T>(key: string, fallback: T): T {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row?.value) return fallback;
  try {
    const parsed = JSON.parse(String(row.value));
    // Si fallback est un array : on renvoie parsed tel quel (un spread sur array
    // donné {0:..., 1:...} et casse Array.isArray côté appelant)
    if (Array.isArray(fallback)) return Array.isArray(parsed) ? (parsed as T) : fallback;
    // Si fallback est un objet plain : on merge (préserve les clés par défaut)
    if (fallback && typeof fallback === 'object') return { ...(fallback as object), ...parsed } as T;
    // Sinon (primitif) : on renvoie parsed
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function setJsonSetting(key: string, value: unknown): void {
  getDb()
    .prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = CURRENT_TIMESTAMP
    `)
    .run(key, JSON.stringify(value));
}

// ─── Cookies de session manuels (pour sites à CAPTCHA / Cloudflare Turnstile) ──
// On stocke la chaîne de cookie brute fournie par l'utilisateur, par tracker.
type TrackerCookieMap = Record<string, string>;

export function getTrackerCookie(trackerId: string): string {
  const all = getJsonSetting('tracker_cookies', {} as TrackerCookieMap);
  return all && typeof all[trackerId] === 'string' ? all[trackerId] : '';
}

export function hasTrackerCookie(trackerId: string): boolean {
  return getTrackerCookie(trackerId).trim().length > 0;
}

export function setTrackerCookie(trackerId: string, cookie: string): void {
  const all = getJsonSetting('tracker_cookies', {} as TrackerCookieMap);
  const value = (cookie ?? '').trim();
  if (value) all[trackerId] = value;
  else delete all[trackerId];
  setJsonSetting('tracker_cookies', all);
}

// ─── Clés API par tracker ─────────────────────────────────────────────────────
// Clé API personnelle (lecture seule) servant à lire les stats via l'API officielle
// du tracker, en complément du login. Jamais renvoyée au front (booléen hasApiKey).
type TrackerApiKeyMap = Record<string, string>;

export function getTrackerApiKey(trackerId: string): string {
  const all = getJsonSetting('tracker_apikeys', {} as TrackerApiKeyMap);
  return all && typeof all[trackerId] === 'string' ? all[trackerId] : '';
}

export function hasTrackerApiKey(trackerId: string): boolean {
  return getTrackerApiKey(trackerId).trim().length > 0;
}

export function setTrackerApiKey(trackerId: string, key: string): void {
  const all = getJsonSetting('tracker_apikeys', {} as TrackerApiKeyMap);
  const value = (key ?? '').trim();
  if (value) all[trackerId] = value;
  else delete all[trackerId];
  setJsonSetting('tracker_apikeys', all);
}

// Identifiant API (ex: ApiUser PTP), pour les sites qui l'exigent en plus de la clé.
export function getTrackerApiUser(trackerId: string): string {
  const all = getJsonSetting('tracker_apiusers', {} as Record<string, string>);
  return all && typeof all[trackerId] === 'string' ? all[trackerId] : '';
}

export function hasTrackerApiUser(trackerId: string): boolean {
  return getTrackerApiUser(trackerId).trim().length > 0;
}

export function setTrackerApiUser(trackerId: string, user: string): void {
  const all = getJsonSetting('tracker_apiusers', {} as Record<string, string>);
  const value = (user ?? '').trim();
  if (value) all[trackerId] = value;
  else delete all[trackerId];
  setJsonSetting('tracker_apiusers', all);
}

// Source des stats par tracker ('api' | 'scrape'), absent = 'auto' (réglage global).
export function getTrackerStatSource(trackerId: string): StatSource {
  const all = getJsonSetting('tracker_stat_source', {} as Record<string, string>);
  const value = all?.[trackerId];
  return value === 'api' || value === 'scrape' ? value : 'auto';
}

export function setTrackerStatSource(trackerId: string, source: StatSource): void {
  const all = getJsonSetting('tracker_stat_source', {} as Record<string, string>);
  if (source === 'api' || source === 'scrape') all[trackerId] = source;
  else delete all[trackerId];
  setJsonSetting('tracker_stat_source', all);
}

/** Réglage global : préférer l'API quand elle est disponible (défaut : oui). */
export function isApiPreferred(): boolean {
  return getJsonSetting('api_preferred', true as boolean) !== false;
}

export function setApiPreferred(enabled: boolean): void {
  setJsonSetting('api_preferred', enabled !== false);
}

/**
 * Source effective : l'API n'est utilisée que si le tracker la gère, qu'une clé est
 * enregistrée, et que la source choisie (ou le réglage global en 'auto') est l'API.
 */
export function effectiveStatSource(tracker: TrackerConfig): 'api' | 'scrape' {
  if (!tracker.api || !hasTrackerApiKey(tracker.id)) return 'scrape';
  if (tracker.api.requiresApiUser && !hasTrackerApiUser(tracker.id)) return 'scrape';
  const chosen = getTrackerStatSource(tracker.id);
  if (chosen !== 'auto') return chosen;
  return isApiPreferred() ? 'api' : 'scrape';
}

export function supportsApiWithoutCookie(tracker?: TrackerConfig | null): boolean {
  return Boolean(tracker?.login?.cookieOnly && tracker.api?.allowWithoutCookie);
}

/** Les autres définitions nécessitent toujours leur connexion web habituelle. */
export function hasPasswordlessAccess(tracker: TrackerConfig): boolean {
  return hasTrackerCookie(tracker.id)
    || (supportsApiWithoutCookie(tracker) && effectiveStatSource(tracker) === 'api');
}

// ─── Secrets TOTP (2FA) par tracker ───────────────────────────────────────────
// On stocke le secret base32 (type Google Authenticator) fourni par l'utilisateur.
type TrackerTotpMap = Record<string, string>;

export function getTrackerTotpSecret(trackerId: string): string {
  const all = getJsonSetting('tracker_totp', {} as TrackerTotpMap);
  return all && typeof all[trackerId] === 'string' ? all[trackerId] : '';
}

export function hasTrackerTotpSecret(trackerId: string): boolean {
  return getTrackerTotpSecret(trackerId).trim().length > 0;
}

export function setTrackerTotpSecret(trackerId: string, secret: string): void {
  const all = getJsonSetting('tracker_totp', {} as TrackerTotpMap);
  const value = (secret ?? '').replace(/\s+/g, '').trim();
  if (value) all[trackerId] = value;
  else delete all[trackerId];
  setJsonSetting('tracker_totp', all);
}

export function importLegacySettingsIfNeeded(): void {
  const existing = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('proxy');
  if (existing || !fs.existsSync(path.join(CONFIG_DIR, 'settings.json'))) return;

  try {
    const raw = JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'settings.json'), 'utf-8'));
    if (raw.proxy) setJsonSetting('proxy', raw.proxy);
  } catch {
    // Ignore legacy config parsing errors; defaults will be used.
  }
}

export function importLegacyCredentialsIfNeeded(): void {
  const existing = getDb()
    .prepare('SELECT tracker_id FROM tracker_credentials LIMIT 1')
    .get();
  if (existing || !fs.existsSync(CREDENTIALS_PATH)) return;

  try {
    const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf-8')) as Credentials;
    for (const [trackerId, creds] of Object.entries(credentials)) {
      saveTrackerCredentials(trackerId, creds.username, creds.password);
    }
  } catch {
    // Keep startup tolérant; missing credentials are reported per tracker later.
  }
}

export function importLegacyTrackersIfNeeded(): void {
  const existing = getDb()
    .prepare('SELECT tracker_id FROM tracker_configs LIMIT 1')
    .get();
  const trackersDir = path.join(CONFIG_DIR, 'trackers');
  if (existing) {
    syncDefaultTrackerDefinitions();
    removeRetiredBundledTrackers();
    return;
  }
  if (!fs.existsSync(trackersDir)) {
    syncDefaultTrackerDefinitions();
    removeRetiredBundledTrackers();
    return;
  }

  const existingIds = new Set(
    getDb()
      .prepare('SELECT tracker_id FROM tracker_configs')
      .all()
      .map(row => String(row.tracker_id)),
  );

  const files = fs.readdirSync(trackersDir)
    .filter(f => f.endsWith('.json') && !f.endsWith('.example.json'));
  for (const file of files) {
    try {
      const config = JSON.parse(
        fs.readFileSync(path.join(trackersDir, file), 'utf-8'),
      ) as TrackerConfig;
      if (existingIds.has(config.id)) continue;
      saveTrackerConfig(config);
    } catch {
      // Invalid tracker files are still reported by the old loader during local debugging.
    }
  }
  syncDefaultTrackerDefinitions();
  removeRetiredBundledTrackers();
}

// Les définitions retirées restent sinon présentes dans le volume et dans SQLite
// après une mise à jour d'image. Les supprimer explicitement évite qu'un tracker
// fermé continue d'apparaître ou d'être rafraîchi sur les installations existantes.
const RETIRED_BUNDLED_TRACKER_IDS = new Set(['nexum', 'torr9']);

function removeRetiredDefinitionFiles(trackersDir: string): void {
  if (!fs.existsSync(trackersDir)) return;
  for (const file of fs.readdirSync(trackersDir).filter(name => name.endsWith('.json'))) {
    const target = path.join(trackersDir, file);
    try {
      const config = JSON.parse(fs.readFileSync(target, 'utf-8')) as TrackerConfig;
      if (RETIRED_BUNDLED_TRACKER_IDS.has(config.id)) fs.unlinkSync(target);
    } catch {
      // Une définition locale invalide reste diagnostiquée par le chargeur habituel.
    }
  }
}

export function removeRetiredBundledTrackers(): void {
  const retired = loadRawTrackerConfigsFromDb().filter(config => (
    RETIRED_BUNDLED_TRACKER_IDS.has(config.id)
    || Boolean(config.baseId && RETIRED_BUNDLED_TRACKER_IDS.has(config.baseId))
  ));
  const retiredIds = new Set([...RETIRED_BUNDLED_TRACKER_IDS, ...retired.map(config => config.id)]);
  for (const config of retired) {
    deleteTrackerConfig(config.id);
    setTrackerCookie(config.id, '');
    setTrackerTotpSecret(config.id, '');
    setTrackerApiKey(config.id, '');
    setTrackerApiUser(config.id, '');
    setTrackerStatSource(config.id, 'auto');
  }

  const trackerOrder = getJsonSetting<unknown>('trackerOrder', null);
  if (Array.isArray(trackerOrder)) {
    setJsonSetting('trackerOrder', trackerOrder.filter(id => !retiredIds.has(String(id))));
  } else if (trackerOrder && typeof trackerOrder === 'object') {
    const value = trackerOrder as { ids?: unknown[] };
    if (Array.isArray(value.ids)) {
      setJsonSetting('trackerOrder', { ...value, ids: value.ids.filter(id => !retiredIds.has(String(id))) });
    }
  }

  const proxyOverrides = getJsonSetting<unknown>('proxy_overrides', []);
  if (Array.isArray(proxyOverrides)) {
    setJsonSetting('proxy_overrides', proxyOverrides.map(raw => {
      if (!raw || typeof raw !== 'object') return raw;
      const override = raw as { trackers?: unknown[] };
      return Array.isArray(override.trackers)
        ? { ...override, trackers: override.trackers.filter(id => !retiredIds.has(String(id))) }
        : override;
    }));
  }

  const beta = getJsonSetting<unknown>('beta_settings', null);
  if (beta && typeof beta === 'object' && !Array.isArray(beta)) {
    const settings = beta as Record<string, unknown>;
    const withoutRetired = (value: unknown, key = 'trackerId'): unknown => Array.isArray(value)
      ? value.filter(item => !item || typeof item !== 'object'
        || !retiredIds.has(String((item as Record<string, unknown>)[key] ?? '')))
      : value;
    const trackerAlerts = settings.trackerAlerts && typeof settings.trackerAlerts === 'object'
      ? Object.fromEntries(Object.entries(settings.trackerAlerts as Record<string, unknown>)
        .filter(([trackerId]) => !retiredIds.has(trackerId)))
      : settings.trackerAlerts;
    const schedule = settings.schedule && typeof settings.schedule === 'object'
      ? {
          ...(settings.schedule as Record<string, unknown>),
          lastFailedTrackerIds: Array.isArray((settings.schedule as Record<string, unknown>).lastFailedTrackerIds)
            ? ((settings.schedule as Record<string, unknown>).lastFailedTrackerIds as unknown[])
                .filter(id => !retiredIds.has(String(id)))
            : (settings.schedule as Record<string, unknown>).lastFailedTrackerIds,
        }
      : settings.schedule;
    setJsonSetting('beta_settings', {
      ...settings,
      announceMappings: withoutRetired(settings.announceMappings),
      accountAnnounceMappings: withoutRetired(settings.accountAnnounceMappings),
      scheduleOverrides: withoutRetired(settings.scheduleOverrides),
      trackerAlerts,
      schedule,
    });
  }
  removeRetiredDefinitionFiles(path.join(CONFIG_DIR, 'trackers'));
}

// Migration corrective unique. L'import legacy (importLegacyTrackersIfNeeded) inscrit en
// base TOUS les fichiers de trackers livres avec l'image, avec enabled=true, y compris ceux
// que l'utilisateur n'a jamais configurés. Résultat : des trackers sans aucun identifiant
// apparaissaient comme « actifs » dans le menu « Configurer les actifs » et dans les
// tableaux de graphiques, et manquaient dans « Ajouter un tracker ». On les remet une seule
// fois en « disponibles » (enabled=false). On ne touche jamais :
//   - un tracker perso (non livre dans l'image, isDefaultTracker === false) ;
//   - un tracker réellement configuré (mot de passe, cookie de session ou secret 2FA).
const DISABLE_UNCREDENTIALED_DEFAULTS_KEY = 'migration_disable_uncredentialed_default_trackers_v1';

export function disableUncredentialedDefaultTrackersOnce(): void {
  if (getJsonSetting(DISABLE_UNCREDENTIALED_DEFAULTS_KEY, { done: false }).done) return;

  const withPassword = new Set(
    listTrackerCredentialSummaries()
      .filter(credential => credential.hasPassword)
      .map(credential => credential.trackerId),
  );
  const hasAnyCredential = (tracker: TrackerConfig): boolean =>
    withPassword.has(tracker.id)
    || hasPasswordlessAccess(tracker)
    || hasTrackerTotpSecret(tracker.id);

  for (const config of loadTrackerConfigsFromDb()) {
    if (config.enabled === false) continue;        // déjà disponible
    if (!isDefaultTracker(config.id)) continue;    // tracker perso : on n'y touche pas
    if (hasAnyCredential(config)) continue;        // réellement configuré : reste actif
    saveTrackerConfig({ ...config, enabled: false });
  }

  setJsonSetting(DISABLE_UNCREDENTIALED_DEFAULTS_KEY, { done: true });
}

// Les définitions embarquées ne changent pas pendant la vie du process : les recopier
// une seule fois suffit. Avant ce garde-fou, chaque lecture de définition recopiait
// toutes les définitions puis relisait tout config/trackers. Une page de config
// pouvait déclencher plusieurs dizaines de milliers d'opérations fichier synchrones.
// Sur un bind mount Docker Desktop (Windows/macOS), ça bloquait le serveur près
// d'une minute.
let defaultDefinitionsSynced = false;

// Cache des définitions lues dans config/trackers, invalidé quand le dossier
// change (ajout, suppression ou renommage d'un fichier). Seul ce module écrit dans
// ce dossier pendant l'exécution.
interface DefinitionFileEntry { file: string; config: TrackerConfig }
let definitionFilesCache: { mtimeMs: number; entries: DefinitionFileEntry[] } | null = null;

function readTrackerDefinitionEntries(): DefinitionFileEntry[] {
  syncDefaultTrackerDefinitions();
  const trackersDir = path.join(CONFIG_DIR, 'trackers');
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(trackersDir).mtimeMs;
  } catch {
    definitionFilesCache = null;
    return [];
  }
  if (definitionFilesCache && definitionFilesCache.mtimeMs === mtimeMs) {
    return definitionFilesCache.entries;
  }
  const entries: DefinitionFileEntry[] = [];
  for (const file of fs.readdirSync(trackersDir)) {
    if (!file.endsWith('.json') || file.endsWith('.example.json')) continue;
    try {
      const config = JSON.parse(
        fs.readFileSync(path.join(trackersDir, file), 'utf-8'),
      ) as TrackerConfig;
      entries.push({ file, config });
    } catch {
      // Ignore invalid definition files.
    }
  }
  definitionFilesCache = { mtimeMs, entries };
  return entries;
}

export function syncDefaultTrackerDefinitions(): void {
  if (defaultDefinitionsSynced) return;
  if (!fs.existsSync(DEFAULT_TRACKERS_DIR)) return;
  const trackersDir = path.join(CONFIG_DIR, 'trackers');
  fs.mkdirSync(trackersDir, { recursive: true });
  removeRetiredDefinitionFiles(trackersDir);

  const files = fs.readdirSync(DEFAULT_TRACKERS_DIR)
    .filter(file => file.endsWith('.json') && !file.endsWith('.example.json'));
  for (const file of files) {
    const source = path.join(DEFAULT_TRACKERS_DIR, file);
    const target = path.join(trackersDir, file);

    // Les définitions intégrées livrées dans l'image font autorité et doivent être
    // rafraîchies à chaque démarrage. Sans cela, une ancienne copie persistée sur le
    // volume reste figée indéfiniment (ex: V3X ajouté ensuite avec enabled=false).
    // Les trackers personnels ne sont pas concernés : seuls les noms de fichiers
    // présents dans DEFAULT_TRACKERS_DIR sont synchronisés ici.
    fs.copyFileSync(source, target);
  }
  defaultDefinitionsSynced = true;
  definitionFilesCache = null;
}

export function listTrackerDefinitionFiles(): TrackerDefinitionSummary[] {
  return readTrackerDefinitionEntries()
    .filter(({ config }) => Boolean(config?.id))
    .map(({ file, config }) => ({
      id: config.id,
      name: config.name,
      baseUrl: config.baseUrl,
      file,
      enabled: config.enabled !== false,
    }));
}

export function loadTrackerDefinitionFile(trackerId: string): TrackerConfig | null {
  const entry = readTrackerDefinitionEntries().find(({ config }) => config?.id === trackerId);
  // Copie : les appelants peuvent modifier l'objet sans altérer le cache.
  return entry ? structuredClone(entry.config) : null;
}

// Lit la définition par défaut EMBARQUÉE DANS L'IMAGE (default-trackers/), donc toujours
// à jour avec la version déployée — contrairement à loadTrackerDefinitionFile qui lit la
// copie sur le volume (config/trackers/), jamais rafraîchie une fois écrite. À utiliser
// pour les trackers embarques dont la définition fait autorité côté application.
export function loadDefaultTrackerDefinition(trackerId: string): TrackerConfig | null {
  if (!fs.existsSync(DEFAULT_TRACKERS_DIR)) return null;
  const target = path.join(DEFAULT_TRACKERS_DIR, `${trackerId}.json`);
  if (!fs.existsSync(target)) return null;
  try {
    return JSON.parse(fs.readFileSync(target, 'utf-8')) as TrackerConfig;
  } catch {
    return null;
  }
}

/**
 * Lecture BRUTE des configs : exactement ce qui est stocké en base (surcharges du
 * JSON, sans le preset moteur). Réservé à la synchro base↔image (normalizeTrackerConfigs)
 * et à l'édition. Pour consommer une config (login, fetch, scraping), utiliser
 * loadTrackerConfigsFromDb qui applique le preset moteur.
 */
export function loadRawTrackerConfigsFromDb(): TrackerConfig[] {
  return getDb()
    .prepare('SELECT config_json FROM tracker_configs ORDER BY name')
    .all()
    .map(row => JSON.parse(String(row.config_json)) as TrackerConfig);
}

/**
 * Lecture des configs prêtes à l'emploi : le preset moteur (engine) est appliqué à la
 * volée (applyEnginePreset), jamais persisté. La base ne contient que les surcharges ;
 * le tronc commun moteur vit dans ENGINE_TEMPLATES (source unique).
 */
export function loadTrackerConfigsFromDb(): TrackerConfig[] {
  return loadRawTrackerConfigsFromDb().map(config => {
    const engine = legacyGuidedEngine(config);
    if (engine) {
      const source = config.baseId ?? config.id;
      if (!isDefaultTracker(source) && !loadTrackerDefinitionFile(source)) {
        return applyEnginePreset({ ...config, engine });
      }
    }
    return applyEnginePreset(config);
  });
}

export function saveTrackerConfig(config: TrackerConfig): void {
  getDb()
    .prepare(`
      INSERT INTO tracker_configs (tracker_id, name, enabled, config_json, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(tracker_id) DO UPDATE SET
        name = excluded.name,
        enabled = excluded.enabled,
        config_json = excluded.config_json,
        updated_at = CURRENT_TIMESTAMP
    `)
    .run(
      config.id,
      config.name,
      config.enabled === false ? 0 : 1,
      JSON.stringify(config, null, 2),
    );
}

export function loadCredentialsFromDb(): Credentials {
  const rows = getDb()
    .prepare('SELECT tracker_id, username, password FROM tracker_credentials')
    .all();
  const credentials: Credentials = {};
  for (const row of rows) {
    credentials[String(row.tracker_id)] = {
      username: String(row.username),
      password: String(row.password),
    };
  }
  return credentials;
}

export function listTrackerCredentialSummaries(): TrackerCredentialSummary[] {
  return getDb()
    .prepare(`
      SELECT tracker_id, username, password, updated_at
      FROM tracker_credentials
      ORDER BY tracker_id
    `)
    .all()
    .map(row => ({
      trackerId: String(row.tracker_id),
      username: String(row.username),
      hasPassword: Boolean(row.password),
      updatedAt: dbTimestampToIso(row.updated_at),
    }));
}

export function getTrackerCredentials(
  trackerId: string,
): { username: string; password: string } | null {
  const row = getDb()
    .prepare('SELECT username, password FROM tracker_credentials WHERE tracker_id = ?')
    .get(trackerId);
  if (!row) return null;
  return {
    username: String(row.username),
    password: String(row.password),
  };
}

export function saveTrackerCredentials(
  trackerId: string,
  username: string,
  password: string,
): void {
  getDb()
    .prepare(`
      INSERT INTO tracker_credentials (tracker_id, username, password, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(tracker_id) DO UPDATE SET
        username = excluded.username,
        password = excluded.password,
        updated_at = CURRENT_TIMESTAMP
    `)
    .run(trackerId, username, password);
}

export function deleteTrackerCredentials(trackerId: string): void {
  getDb()
    .prepare('DELETE FROM tracker_credentials WHERE tracker_id = ?')
    .run(trackerId);
}

// Un identifiant de copie peut être réutilisé après suppression. Les collectes
// en cours gardent leur jeton, même si une autre copie reprend le même nom.
const trackerInstances = new Map<string, symbol>();

export function trackerInstanceGuard(id: string): () => boolean {
  const token = trackerInstances.get(id) ?? Symbol();
  trackerInstances.set(id, token);
  return () => trackerInstances.get(id) === token;
}

/**
 * Supprime entièrement un tracker custom : config, identifiants, planning et
 * historique de snapshots. L'appelant peut nettoyer les réglages associés
 * dans la même transaction, sauf lors d'un test temporaire.
 * À réserver aux trackers ajoutes par l'utilisateur (absents de default-trackers/),
 * car syncDefaultTrackerDefinitions() reseederait un tracker embarque au prochain boot.
 */
export function deleteTrackerConfig(trackerId: string, cleanupSettings?: () => void): void {
  const db = getDb();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM collection_metrics WHERE tracker_id = ?').run(trackerId);
    db.prepare('DELETE FROM settings WHERE key = ?').run('collection_engine.' + trackerId);
    db.prepare('DELETE FROM tracker_configs WHERE tracker_id = ?').run(trackerId);
    db.prepare('DELETE FROM tracker_credentials WHERE tracker_id = ?').run(trackerId);
    db.prepare('DELETE FROM tracker_schedule WHERE tracker_id = ?').run(trackerId);
    db.prepare('DELETE FROM stat_snapshots WHERE tracker_id = ?').run(trackerId);
    cleanupSettings?.();
    db.exec('COMMIT');
    trackerInstances.delete(trackerId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** True si une définition embarquée (default-trackers/) existe pour cet id. */
export function isDefaultTracker(trackerId: string): boolean {
  if (!fs.existsSync(DEFAULT_TRACKERS_DIR)) return false;
  return fs.existsSync(path.join(DEFAULT_TRACKERS_DIR, `${trackerId}.json`));
}

export function ensureTrackerSchedules(trackers: TrackerConfig[]): void {
  const stmt = getDb().prepare(`
    INSERT INTO tracker_schedule (tracker_id, enabled, interval_hours, next_run_at)
    VALUES (?, 0, 24, NULL)
    ON CONFLICT(tracker_id) DO NOTHING
  `);
  for (const tracker of trackers) stmt.run(tracker.id);
}

export function listTrackerSchedules(): TrackerSchedule[] {
  return getDb()
    .prepare(`
      SELECT tracker_id, enabled, interval_hours, next_run_at, last_run_at
      FROM tracker_schedule
      ORDER BY tracker_id
    `)
    .all()
    .map(row => ({
      trackerId: String(row.tracker_id),
      enabled: Boolean(row.enabled),
      intervalHours: Number(row.interval_hours),
      nextRunAt: dbTimestampToIso(row.next_run_at),
      lastRunAt: dbTimestampToIso(row.last_run_at),
    }));
}

export function getTrackerSchedule(trackerId: string): TrackerSchedule | null {
  const row = getDb()
    .prepare(`
      SELECT tracker_id, enabled, interval_hours, next_run_at, last_run_at
      FROM tracker_schedule
      WHERE tracker_id = ?
    `)
    .get(trackerId);
  if (!row) return null;
  return {
    trackerId: String(row.tracker_id),
    enabled: Boolean(row.enabled),
    intervalHours: Number(row.interval_hours),
    nextRunAt: dbTimestampToIso(row.next_run_at),
    lastRunAt: dbTimestampToIso(row.last_run_at),
  };
}

export function saveTrackerSchedule(
  trackerId: string,
  enabled: boolean,
  intervalHours: number,
  nextRunAt: string | null,
): void {
  getDb()
    .prepare(`
      INSERT INTO tracker_schedule (tracker_id, enabled, interval_hours, next_run_at, updated_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(tracker_id) DO UPDATE SET
        enabled = excluded.enabled,
        interval_hours = excluded.interval_hours,
        next_run_at = excluded.next_run_at,
        updated_at = CURRENT_TIMESTAMP
    `)
    .run(trackerId, enabled ? 1 : 0, intervalHours, nextRunAt);
}

export function markTrackerScheduleRun(trackerId: string, nextRunAt: string): void {
  getDb()
    .prepare(`
      UPDATE tracker_schedule
      SET last_run_at = CURRENT_TIMESTAMP,
          next_run_at = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE tracker_id = ?
    `)
    .run(nextRunAt, trackerId);
}

// Préfixe de la colonne error pour un login en échec dont les stats viennent de l'API.
const LOGIN_ERROR_SNAPSHOT_PREFIX = 'Login en échec (stats lues via API) : ';
// Forme sans accent écrite par les versions précédentes, encore présente en base.
const LEGACY_LOGIN_ERROR_SNAPSHOT_PREFIX = 'Login en echec (stats lues via API) : ';

export function saveStatSnapshots(stats: TrackerStats[]): void {
  const stmt = getDb().prepare(`
    INSERT INTO stat_snapshots (
      tracker_id,
      tracker_name,
      status,
      error,
      fields_json,
      captured_at
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const stat of stats) {
    stmt.run(
      stat.id,
      stat.name,
      stat.status,
      stat.error ?? (stat.loginError ? `${LOGIN_ERROR_SNAPSHOT_PREFIX}${stat.loginError}` : null),
      JSON.stringify(stat.fields),
      stat.lastUpdated,
    );
  }
}

export function getLatestOkStatSnapshot(tracker: TrackerConfig): TrackerStats | null {
  const row = getDb()
    .prepare(`
      SELECT tracker_name, error, fields_json, captured_at
      FROM stat_snapshots
      WHERE tracker_id = ? AND status = 'ok'
      ORDER BY captured_at DESC, id DESC
      LIMIT 1
    `)
    .get(tracker.id);
  if (!row) return null;
  try {
    const fields = JSON.parse(String(row.fields_json)) as Record<string, string | number>;
    // Un login en échec avec stats lues via l'API est enregistré en status 'ok'
    // avec ce préfixe dans error (voir saveStatSnapshots) : on le restaure pour
    // que la carte reste en erreur après un redémarrage.
    const storedError = typeof row.error === 'string' ? row.error : '';
    const prefix = [LOGIN_ERROR_SNAPSHOT_PREFIX, LEGACY_LOGIN_ERROR_SNAPSHOT_PREFIX]
      .find(candidate => storedError.startsWith(candidate));
    const loginError = prefix ? storedError.slice(prefix.length) : undefined;
    return {
      id: tracker.id,
      name: String(row.tracker_name || tracker.name),
      trackerUrl: tracker.baseUrl,
      status: 'ok',
      lastUpdated: dbTimestampToIso(row.captured_at) ?? String(row.captured_at),
      byteUnit: tracker.dashboard?.byteUnit ?? 'binary',
      fields,
      ...(loginError ? { loginError } : {}),
    };
  } catch {
    return null;
  }
}

// Un point par jour UTC et par compte, même si les fréquences de collecte diffèrent.
export function dailyDashboardSnapshots(ids: string[]) {
  if (!ids.length) return [];
  const start = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  return getDb().prepare(`
    WITH ranked AS (
      SELECT id, row_number() OVER (
        PARTITION BY tracker_id, substr(captured_at, 1, 10)
        ORDER BY captured_at DESC, id DESC
      ) AS position
      FROM stat_snapshots
      WHERE tracker_id IN (SELECT value FROM json_each(?))
        AND captured_at >= ? AND status = 'ok'
    )
    SELECT tracker_id, captured_at, fields_json
    FROM ranked JOIN stat_snapshots USING (id)
    WHERE position = 1 ORDER BY captured_at
  `).all(JSON.stringify(ids), start).flatMap(row => {
    try {
      return [{
        id: String(row.tracker_id),
        day: String(row.captured_at).slice(0, 10),
        fields: JSON.parse(String(row.fields_json)) as TrackerStats['fields'],
      }];
    } catch {
      return [];
    }
  });
}

export function listStatSnapshots(trackerId: string | null, limit = 500): StatSnapshotSummary[] {
  const max = Math.max(1, Math.min(Math.floor(limit), 20000));
  const rows = trackerId
    ? getDb()
        .prepare(`
          SELECT tracker_id, tracker_name, status, error, fields_json, captured_at
          FROM stat_snapshots
          WHERE tracker_id = ?
          ORDER BY captured_at DESC, id DESC
          LIMIT ?
        `)
        .all(trackerId, max)
    : getDb()
        .prepare(`
          SELECT tracker_id, tracker_name, status, error, fields_json, captured_at
          FROM stat_snapshots
          ORDER BY captured_at DESC, id DESC
          LIMIT ?
        `)
        .all(max);

  return rows
    .map(row => {
      try {
        return {
          trackerId: String(row.tracker_id),
          trackerName: String(row.tracker_name),
          status: String(row.status),
          error: row.error === null || row.error === undefined ? null : String(row.error),
          fields: JSON.parse(String(row.fields_json)) as Record<string, string | number>,
          capturedAt: dbTimestampToIso(row.captured_at) ?? String(row.captured_at),
        };
      } catch {
        return null;
      }
    })
    .filter((row): row is StatSnapshotSummary => row !== null)
    .reverse();
}
