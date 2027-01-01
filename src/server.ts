import { installNewznab } from './observe/newznab.js';
import { seal, open as openSecret } from './observe/transport.js';
import { forgetQbit, qbitSession, QbitAuthError, normalizeApiKey, type QbitAuthMode } from './qbitSession.js';
import { hydranosEndpoint, engineHashes } from './hydranos.js';
import { trackerHost, announceAccountKey } from './observe/announce.js';
import { receiveResults } from './observe/hook.js';
import { install as installObservability } from './observe/api.js';
import express from 'express';
import { migrateLegacyBaseUrl, migrateLegacyTrackerName } from './catalogMigrations.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { fetchTracker, resolveSeedpoolLogin, invalidateAllSessions, invalidateSession, normalizeNumberString } from './fetcher.js';
import { resetBrowserProfile, closeBrowserSession, fetchRawHtmlWithBrowser, getBrowserRuntimeStatus } from './browserBackend.js';
import { SingleFlight } from './singleFlight.js';
import { collectionMetrics, getCollectionEngine, isEngineChoice, setCollectionEngine } from './collectionEngines.js';
import { getFlareSolverrStatus, getTrawlStatus } from './flareSolverr.js';
import {
  cleanCrossSeedBaseUrl,
  detectCrossSeed,
  normalizeCrossSeedClientIds,
  normalizeCrossSeedMarkers,
  type CrossSeedInstanceConfig,
} from './crossSeed.js';
import { type FieldExtractor, type TrackerConfig, type TrackerStats } from './types.js';
import {
  listEngines,
  getEngineTemplate,
  detectEngineFromHtml,
  applyEnginePreset,
} from './trackerTemplates.js';
import {
  loadProxySettings, saveProxySettings, buildProxyConfig, logProxyStatus, resolveProxyForTracker, ensureProxyReady,
  loadProxyOverrides, saveProxyOverrides, toSshConfig, publicProxy, usesWireGuard,
  type ProxySettings, type ProxyOverride,
} from './proxy.js';
import { isIP } from 'node:net';
import { importWireGuard, parseWireGuard, readWireGuard, WireGuardError } from './wireguard.js';
import { installationError, testWireproxy } from './wireproxy.js';
import { ensureSshSocks } from './sshTunnel.js';
import { serverLanguage, setServerLanguage, t } from './i18n.js';
import crypto from 'crypto';
import {
  loadIncidents, setIncident, getIncident, clearIncident,
} from './incidents.js';
import {
  resolveLogoPath, refreshAllLogos, listTrackersWithoutLogo,
} from './logos.js';
import {
  deleteTrackerCredentials,
  deleteTrackerConfig,
  isDefaultTracker,
  getTrackerCredentials,
  disableUncredentialedDefaultTrackersOnce,
  importLegacyCredentialsIfNeeded,
  importLegacySettingsIfNeeded,
  importLegacyTrackersIfNeeded,
  getJsonSetting,
  getLatestOkStatSnapshot,
  listStatSnapshots,
  dailyDashboardSnapshots,
  listTrackerCredentialSummaries,
  listTrackerDefinitionFiles,
  listTrackerSchedules,
  loadCredentialsFromDb,
  loadTrackerConfigsFromDb,
  loadRawTrackerConfigsFromDb,
  loadTrackerDefinitionFile,
  loadDefaultTrackerDefinition,
  saveStatSnapshots,
  saveTrackerCredentials,
  saveTrackerConfig,
  setJsonSetting,
  hasTrackerCookie,
  hasPasswordlessAccess,
  supportsApiWithoutCookie,
  getTrackerCookie,
  setTrackerCookie,
  hasTrackerTotpSecret,
  hasTrackerApiKey,
  setTrackerApiKey,
  hasTrackerApiUser,
  setTrackerApiUser,
  getTrackerStatSource,
  setTrackerStatSource,
  isApiPreferred,
  setApiPreferred,
  getTrackerTotpSecret,
  setTrackerTotpSecret,
} from './db.js';
import {
  createSessionCookie,
  isAuthConfigured,
  readCookie,
  saveAuthSettings,
  verifyLogin,
  verifySessionCookie,
} from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_COOKIE = 'tracker_dashboard_session';
const TRACKER_DEFINITIONS_SEEN_KEY = 'trackerDefinitionsSeen';
const PRESENTATION_MODE_KEY = 'presentationMode';
const TRACKER_ORDER_KEY = 'trackerOrder';

function readAppVersion(): string {
  try {
    const packageJsonPath = path.join(__dirname, '..', 'package.json');
    const raw = fs.readFileSync(packageJsonPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.trim()
      ? parsed.version.trim()
      : 'unknown';
  } catch {
    return 'unknown';
  }
}

function shortRevision(revision: string): string {
  return /^[0-9a-f]{7,40}$/i.test(revision) ? revision.slice(0, 7) : revision;
}

function startupBanner(port: number): string {
  const imageSource = process.env.APP_IMAGE_SOURCE?.trim() || 'local';
  const imageVersion = process.env.APP_IMAGE_VERSION?.trim() || 'dev';
  const imageRevision = process.env.APP_IMAGE_REVISION?.trim() || 'unknown';
  const imageRef = process.env.APP_IMAGE_REF?.trim() || 'local';
  const revisionShort = shortRevision(imageRevision);
  const comparableTag = /^[0-9a-f]{7,40}$/i.test(imageRevision)
    ? `sha-${revisionShort}`
    : 'unknown';

  return [
    '',
    'Tracker Dashboard',
    `Image: ${imageSource}:${imageVersion}`,
    `Build ref: ${imageRef}`,
    `Build revision: ${revisionShort}`,
    `Comparable GHCR tag: ${comparableTag}`,
    'GHCR: https://github.com/Tracker-Dashboard/tracker-dashboard/pkgs/container/tracker-dashboard',
    `🚀  Dashboard → http://localhost:${port}`,
    '',
  ].join('\n');
}

// ─── Chargement trackers / credentials ───────────────────────────────────────

// ─── State ────────────────────────────────────────────────────────────────────

let cachedStats: TrackerStats[] = [];
let lastRefresh: string | null  = null;

function appTimeZone(): string {
  const configured = String(process.env.TZ || '').trim();
  if (configured) {
    try {
      new Intl.DateTimeFormat('fr-FR', { timeZone: configured }).format();
      return configured;
    } catch {
      console.warn(`[Fuseau horaire] TZ invalide: ${configured}`);
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
let isRefreshing                = false;
const pendingScheduledRuns = new Set<string>();

interface BetaQbitClient {
  authMode?: QbitAuthMode;
  encryptedApiKey?: string;
  id: string;
  type?: 'qbittorrent' | 'rutorrent';
  label: string;
  baseUrl: string;
  username?: string;
  password?: string;
  enabled: boolean;
  // Intervalle de rafraîchissement automatique en minutes (par client), saisi
  // côté WebUI en jours et/ou heures (combinables). 0 (ou absent) = pas de rescan
  // automatique ; sinon le scheduler rescanne ce client toutes les N minutes.
  // Plafonné à 43200 (30 jours) à l'enregistrement.
  refreshMinutes?: number;
}

interface BetaNotificationTarget {
  id: string;
  type: 'discord' | 'apprise' | 'mail' | 'ntfy';
  label: string;
  url: string;       // webhook Discord, URL serveur Apprise ou ntfy ; vide pour mail (résolu auto)
  urls?: string[];   // URLs Apprise (type apprise)
  enabled: boolean;
  // Champs spécifiques au type mail (construits en mailtos:// au moment de l'envoi)
  mailFrom?: string;    // ex. user@gmail.com ou user1@example.com
  mailPass?: string;    // mot de passe / app password
  mailTo?: string;      // destinataire (défaut = mailFrom)
  mailSmtp?: string;    // serveur SMTP custom (optionnel, ex. mail.example.com)
  mailPort?: number;    // port custom (optionnel, défaut 587)
  // Champs spécifiques au type ntfy (publication JSON sur la racine du serveur)
  ntfyTopic?: string;     // sujet (topic)
  ntfyUser?: string;      // authentification Basic (optionnel)
  ntfyPass?: string;
  ntfyToken?: string;     // jeton d'accès tk_... (optionnel, prioritaire sur Basic)
  ntfyPriority?: number;  // 1 à 5 (défaut 4)
  ntfyTags?: string[];    // tags / emojis (défaut ["warning"])
}

interface BetaScheduleSettings {
  enabled: boolean;
  mode: 'hours' | 'days' | 'weekdays';
  intervalHours: number;
  intervalDays: number;
  hour: number;
  minute: number;
  jitterMinutes: number;
  weekdays: number[];
  nextRunAt: string | null;
  nextNominalRunAt: string | null;
  lastRunAt: string | null;
  lastFailedTrackerIds: string[];
}

interface BetaNotificationPreferences {
  notifyError: boolean;
  notifySuccess: boolean;
  notifySuccessAfterFailure: boolean;
  notifyStats: boolean;
  notifyMp: boolean;
  notifyManualError: boolean;
  notifyManualSuccess: boolean;
  notifyManualStats: boolean;
  notifyManualMp: boolean;
}

interface BetaTrackerScheduleOverride {
  trackerId: string;
  mode: 'global' | 'disabled' | 'interval';
  intervalHours: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
}

// Alertes par tracker : mêmes options que les réglages globaux (Echec/Succes/Stats/MP
// en mode auto+manuel, + seuils ratio/buffer/session). Système ADDITIF et INDÉPENDANT
// du global : un tracker présent ici déclenche sa propre notification, en plus de là
// notif globale. Pas d'override. Stockage : Record<trackerId, BetaTrackerAlert>.
// Un tracker est "spécifique" dès qu'au moins une option est active.
interface BetaTrackerAlert {
  notifyError: boolean;
  notifyManualError: boolean;
  notifySuccess: boolean;
  notifyManualSuccess: boolean;
  notifyStats: boolean;
  notifyManualStats: boolean;
  notifyMp: boolean;
  notifyManualMp: boolean;
  ratioEnabled: boolean;
  ratioThreshold: number;
  bufferEnabled: boolean;
  bufferThresholdGo: number;
  sessionEnabled: boolean;
  sessionDays: number;
}

// Alertes globales numériques communes aux deux modes (auto et manuel).
// Échec et MP sont gérés par les préférences (notifyError/notifyMp).
interface BetaGlobalAlerts {
  ratioEnabled: boolean;
  ratioThreshold: number;
  bufferEnabled: boolean;
  bufferThresholdGo: number;
  sessionEnabled: boolean;
  sessionDays: number;
}

interface BetaAnnounceMapping {
  announceHost: string;
  trackerId: string;
}

// Attribution d'une annonce précise (identifiée par sa passkey, via un hash stable)
// à un compte, pour ventiler les torrents entre plusieurs comptes d'un même site.
interface BetaAccountAnnounceMapping {
  key: string;
  trackerId: string;
}

interface BetaSettings {
  qbitClients: BetaQbitClient[];
  crossSeedInstances: CrossSeedInstanceConfig[];
  announceMappings: BetaAnnounceMapping[];
  accountAnnounceMappings: BetaAccountAnnounceMapping[];
  notificationTargets: BetaNotificationTarget[];
  features: {
    graphsEnabled: boolean;
    calendarEnabled: boolean;
    usenetVisible: boolean;
    cardWidthPct: number;
  };
  schedule: BetaScheduleSettings;
  scheduleOverrides: BetaTrackerScheduleOverride[];
  notificationPreferences: BetaNotificationPreferences;
  trackerAlerts: Record<string, BetaTrackerAlert>;
  globalAlerts: BetaGlobalAlerts;
  defaults: {
    ratioEnabled: boolean;
    ratioThreshold: number;
    cookieDays: number;
    siteDownEnabled: boolean;
  };
}

interface QbitTrackerAggregate {
  clientId: string;
  clientLabel: string;
  clientBaseUrl: string;
  trackerHost: string;
  announceKey?: string;
  announceLabel?: string;
  torrentCount: number;
  seedingCount: number;
  leechingCount: number;
  uploadedBytes: number;
  downloadedBytes: number;
  ratio: number | null;
  totalSizeBytes: number;
  torrents: Array<{
    hash: string;
    name: string;
    state: string;
    progress: number;
    sizeBytes: number;
    uploadedBytes: number;
    downloadedBytes: number;
    ratio: number | null;
    addedAt: string | null;
    seedTimeSeconds: number | null;
    category: string;
    tags: string[];
    isCrossSeed: boolean;
    crossSeedInstanceIds: string[];
  }>;
}

const BETA_SETTINGS_KEY = 'beta_settings';
let betaQbitStats: QbitTrackerAggregate[] = [];
let betaQbitLastRefresh: string | null = null;
// Horodatage (epoch ms) du dernier scan par client, pour piloter le
// rafraîchissement automatique par intervalle (en mémoire, comme betaQbitStats).
const qbitClientLastScan = new Map<string, number>();




function normalizeTrackerConfigs(): TrackerConfig[] {
  // Synchro base/image sur les configs BRUTES (sans preset moteur). Le preset moteur
  // est appliqué ensuite, à la lecture finale (loadTrackerConfigsFromDb).
  const trackers = loadRawTrackerConfigsFromDb();
  for (const tracker of trackers) {
    let changed = false;
    // Les champs techniques (login, fetch, curlBinary) font autorité côté image :
    // on les relit depuis la définition embarquée dans l'image (default-trackers/,
    // toujours à jour avec la version déployée) et on réinjecte en base si différents.
    // La copie sur le volume (config/trackers/) n'est jamais rafraîchie après la 1re
    // écriture, donc on ne s'y fie pas. Un tracker absent de l'image (purement local)
    // n'est pas touché : loadDefaultTrackerDefinition renvoie null.
    // Sans ce mécanisme, une install déployée garde éternellement les vieilles
    // définitions en base, même après une mise à jour d'image qui les corrige.
    // Un duplicata (baseId défini) hérite de la définition de son tracker source,
    // donc des mêmes corrections de login que l'original.
    const definition = loadDefaultTrackerDefinition(tracker.baseId ?? tracker.id);
    if (definition) {
      if (migrateLegacyBaseUrl(tracker, definition)) changed = true;
      if (migrateLegacyTrackerName(tracker, definition)) changed = true;
      if (JSON.stringify(tracker.login) !== JSON.stringify(definition.login)) {
        tracker.login = definition.login;
        changed = true;
      }
      if (JSON.stringify(tracker.fetch) !== JSON.stringify(definition.fetch)) {
        tracker.fetch = definition.fetch;
        changed = true;
      }
      if (tracker.curlBinary !== definition.curlBinary) {
        tracker.curlBinary = definition.curlBinary;
        changed = true;
      }
      // `engine` fait aussi autorité côté image : sans cette synchro, une base
      // existante ne recevrait jamais la bascule vers le mécanisme engine (le tracker
      // resterait sans engine, donc sans preset appliqué, fetch/login incomplets).
      if (tracker.engine !== definition.engine) {
        tracker.engine = definition.engine;
        changed = true;
      }
      // dashboard / ratioless : surcharges déclarées dans le JSON image, à refléter.
      if (JSON.stringify(tracker.dashboard) !== JSON.stringify(definition.dashboard)) {
        tracker.dashboard = definition.dashboard;
        changed = true;
      }
      // api : bloc technique (endpoint + chemins JSON), fait autorité cote image.
      if (JSON.stringify(tracker.api) !== JSON.stringify(definition.api)) {
        if (definition.api) tracker.api = definition.api;
        else delete tracker.api;
        changed = true;
      }
      if (Boolean(tracker.ratioless) !== Boolean(definition.ratioless)) {
        tracker.ratioless = definition.ratioless;
        changed = true;
      }
    }
    if (changed) saveTrackerConfig(tracker);
  }
  return loadTrackerConfigsFromDb();
}

function loadEffectiveTrackerDefinition(trackerId: string): TrackerConfig | null {
  const definition = loadTrackerDefinitionFile(trackerId);
  return definition ? applyEnginePreset(definition) : null;
}

/**
 * Valide et normalise une définition de tracker reçue depuis le formulaire UI
 * (ou /api/trackers). Renvoie une config typée propre, ou un message d'erreur FR.
 * Tolère les champs optionnels absents ; rejette les formes manifestement cassées
 * (id invalide, body de login vide, aucun champ à extraire, regex/path manquant).
 */
export function sanitizeTrackerConfigInput(
  raw: unknown,
  opts: { isNew?: boolean } = {},
): { config: TrackerConfig | null; error?: string } {
  const fail = (error: string) => ({ config: null, error });
  if (!raw || typeof raw !== 'object') return fail('Config tracker absente ou invalide.');
  const input = raw as Record<string, any>;

  const id = String(input.id ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(id)) {
    return fail('Identifiant invalide : 2 à 40 caractères, minuscules/chiffres/tiret/underscore, commençant par une lettre ou un chiffre.');
  }
  const name = String(input.name ?? '').trim();
  if (!name) return fail('Nom du tracker requis.');

  let baseUrl = String(input.baseUrl ?? '').trim();
  if (!/^https?:\/\//i.test(baseUrl)) return fail('URL de base invalide : doit commencer par http:// ou https://');
  baseUrl = baseUrl.replace(/\/+$/, '');

  const login = input.login;
  if (!login || typeof login !== 'object') return fail('Bloc « login » manquant.');
  const loginUrl = String(login.url ?? '').trim();
  if (!loginUrl) return fail('URL de login requise.');

  const cookieOnly = Boolean(login.cookieOnly);
  const body = login.body && typeof login.body === 'object' ? login.body as Record<string, string> : {};
  const bodyEntries = Object.entries(body).filter(([k]) => k.trim());
  if (!cookieOnly && bodyEntries.length === 0) {
    return fail('Corps du login vide : ajoute au moins un champ (ex: username = {{username}}).');
  }

  const failurePatterns = Array.isArray(login.failurePatterns)
    ? login.failurePatterns.map((p: unknown) => String(p)).filter((p: string) => p.length > 0)
    : [];

  const loginOut: TrackerConfig['login'] = {
    url: loginUrl,
    method: login.method === 'GET' ? 'GET' : 'POST',
    contentType: login.contentType === 'json' ? 'json' : 'form',
    body: Object.fromEntries(bodyEntries.map(([k, v]) => [k.trim(), String(v)])),
    failurePatterns,
  };
  if (cookieOnly) loginOut.cookieOnly = true;
  if (String(login.cookieInstructions ?? '').trim()) {
    loginOut.cookieInstructions = String(login.cookieInstructions).trim().slice(0, 1_000);
  }
  if (String(login.postUrl ?? '').trim()) loginOut.postUrl = String(login.postUrl).trim();
  if (String(login.otpField ?? '').trim()) loginOut.otpField = String(login.otpField).trim();
  if (String(login.csrfHeader ?? '').trim()) loginOut.csrfHeader = String(login.csrfHeader).trim();
  if (String(login.tokenField ?? '').trim()) loginOut.tokenField = String(login.tokenField).trim();
  if (String(login.successField ?? '').trim()) loginOut.successField = String(login.successField).trim();
  if (Array.isArray(login.preVisitUrls)) {
    const urls = login.preVisitUrls.map((u: unknown) => String(u).trim()).filter(Boolean);
    if (urls.length) loginOut.preVisitUrls = urls;
  }
  // preStep (CSRF) : optionnel.
  if (login.preStep && typeof login.preStep === 'object' && String(login.preStep.url ?? '').trim()) {
    const extractRaw = login.preStep.extract && typeof login.preStep.extract === 'object' ? login.preStep.extract : {};
    const extract: Record<string, { regex: string }> = {};
    for (const [k, v] of Object.entries(extractRaw)) {
      const regex = String((v as any)?.regex ?? '').trim();
      if (k.trim() && regex) extract[k.trim()] = { regex };
    }
    loginOut.preStep = {
      url: String(login.preStep.url).trim(),
      extract,
      ...(login.preStep.includeHiddenInputs ? { includeHiddenInputs: true } : {}),
    };
  }
  // otpStep (2FA via une page dédiée après le formulaire principal).
  if (login.otpStep && typeof login.otpStep === 'object'
      && String(login.otpStep.urlContains ?? '').trim() && String(login.otpStep.field ?? '').trim()) {
    loginOut.otpStep = {
      urlContains: String(login.otpStep.urlContains).trim(),
      field: String(login.otpStep.field).trim(),
    };
  }
  // mfaStep (login API JSON en 2 étapes, ex: C411).
  if (login.mfaStep && typeof login.mfaStep === 'object'
      && String(login.mfaStep.url ?? '').trim()
      && String(login.mfaStep.triggerField ?? '').trim()
      && String(login.mfaStep.codeField ?? '').trim()) {
    loginOut.mfaStep = {
      url: String(login.mfaStep.url).trim(),
      triggerField: String(login.mfaStep.triggerField).trim(),
      codeField: String(login.mfaStep.codeField).trim(),
      ...(String(login.mfaStep.successField ?? '').trim() ? { successField: String(login.mfaStep.successField).trim() } : {}),
    };
  }

  // ── fetch ──────────────────────────────────────────────────────────────────
  const fetchIn = input.fetch;
  if (!fetchIn || typeof fetchIn !== 'object') return fail('Bloc « fetch » manquant.');
  const fetchUrl = String(fetchIn.url ?? '').trim();
  if (!fetchUrl) return fail('URL de lecture (fetch) requise.');
  const responseType = fetchIn.responseType === 'json' ? 'json' : 'html';
  const mode = fetchIn.mode === 'http' ? 'http' : 'browser';

  const fieldsIn = fetchIn.fields && typeof fetchIn.fields === 'object' ? fetchIn.fields : {};
  const fields: Record<string, FieldExtractor> = {};
  const allowedTransforms = new Set(['bytes', 'bytesBinary', 'number', 'integer', 'string']);
  for (const [key, val] of Object.entries(fieldsIn)) {
    const name = key.trim();
    if (!name) continue;
    const v = (val ?? {}) as Record<string, any>;
    const path = String(v.path ?? '').trim();
    const regex = String(v.regex ?? '').trim();
    if (responseType === 'json' && !path) {
      return fail(`Champ « ${name} » : un chemin JSON (path) est requis en mode JSON.`);
    }
    if (responseType === 'html' && !regex) {
      return fail(`Champ « ${name} » : une regex est requise en mode HTML.`);
    }
    if (regex) {
      try { new RegExp(regex); } catch { return fail(`Champ « ${name} » : regex invalide.`); }
      if (!/\(\?<value>/.test(regex)) {
        return fail(`Champ « ${name} » : la regex doit capturer un groupe nommé (?<value>...).`);
      }
    }
    const extractor: FieldExtractor = {};
    if (path) extractor.path = path;
    if (regex) extractor.regex = regex;
    if (typeof v.transform === 'string' && allowedTransforms.has(v.transform)) extractor.transform = v.transform as FieldExtractor['transform'];
    fields[name] = extractor;
  }
  if (Object.keys(fields).length === 0) {
    return fail('Ajoute au moins un champ à extraire (ex: uploadedBytes, ratio...).');
  }

  const fetchOut: TrackerConfig['fetch'] = {
    url: fetchUrl,
    mode,
    responseType,
    fields,
  };
  // unreadFetch (compteur de MP secondaire).
  if (fetchIn.unreadFetch && typeof fetchIn.unreadFetch === 'object' && String(fetchIn.unreadFetch.url ?? '').trim()) {
    const uf = fetchIn.unreadFetch as Record<string, any>;
    const ufPath = String(uf.path ?? '').trim();
    const ufRegex = String(uf.regex ?? '').trim();
    if (ufRegex) { try { new RegExp(ufRegex); } catch { return fail('unreadFetch : regex invalide.'); } }
    const ufTransform = allowedTransforms.has(uf.transform) ? (uf.transform as FieldExtractor['transform']) : undefined;
    fetchOut.unreadFetch = {
      url: String(uf.url).trim(),
      ...(uf.responseType === 'html' || uf.responseType === 'json' ? { responseType: uf.responseType } : {}),
      ...(ufPath ? { path: ufPath } : {}),
      ...(ufRegex ? { regex: ufRegex } : {}),
      ...(ufTransform ? { transform: ufTransform } : {}),
    };
  }

  const config: TrackerConfig = {
    id,
    name,
    baseUrl,
    enabled: input.enabled === false ? false : true,
    login: loginOut,
    fetch: fetchOut,
  };
  if (input.ratioless) config.ratioless = true;
  if (input.curlBinary === 'curl_firefox133' || input.curlBinary === 'curl_firefox135') {
    config.curlBinary = input.curlBinary;
  }
  // engine (famille de moteur) : optionnel, doit correspondre à un preset connu.
  if (input.engine != null && String(input.engine).trim()) {
    const eng = String(input.engine).trim();
    if (!getEngineTemplate(eng)) {
      return fail(`Moteur « ${eng} » inconnu (valeurs : unit3d, gazelle, torrentleech, mam, jsonapi, other).`);
    }
    config.engine = eng as TrackerConfig['engine'];
    if (input.explicitForm === true) config.explicitForm = true;
  }
  const byteUnit = input.dashboard?.byteUnit;
  if (byteUnit === 'binary' || byteUnit === 'decimal') {
    config.dashboard = { byteUnit };
  }
  const bonusUnit = typeof input.dashboard?.bonusUnit === 'string' ? input.dashboard.bonusUnit.trim() : '';
  if (bonusUnit && bonusUnit.length <= 12) {
    config.dashboard = { ...(config.dashboard ?? {}), bonusUnit };
  }

  void opts; // isNew réservé pour de futures règles différenciées creation/edition
  return { config };
}

/**
 * Liste de toutes les définitions visibles dans l'UI : celles posées en fichier
 * (default-trackers seedees dans config/trackers/) PLUS les trackers custom qui
 * n'existent qu'en base (ajoutes via le formulaire, sans fichier sur le volume).
 * Sans ce merge, un tracker perso enregistré via /api/trackers serait invisible
 * dans « Configurer les actifs » et n'aurait jamais d'identifiants.
 */
function listAllTrackerSummaries(): Array<{ id: string; name: string; baseUrl: string; file: string; enabled: boolean; baseId?: string }> {
  const fromFiles = listTrackerDefinitionFiles();
  const seen = new Set(fromFiles.map(d => d.id));
  const dbOnly = loadTrackerConfigsFromDb()
    .filter(cfg => !seen.has(cfg.id))
    .map(cfg => ({
      id: cfg.id,
      name: cfg.name,
      baseUrl: cfg.baseUrl,
      file: cfg.baseId ? `${cfg.id} (copie de ${cfg.baseId})` : `${cfg.id} (perso)`,
      enabled: cfg.enabled !== false,
      baseId: cfg.baseId,
    }));
  return [...fromFiles, ...dbOnly];
}


// Compteur de OK consécutifs par tracker (en mémoire) pour l'auto-lever d'incident.
// Reset au redémarrage = conservateur (on garde l'incident plus longtemps), ce qui est voulu.
const incidentOkStreaks = new Map<string, number>();
const INCIDENT_AUTO_CLEAR_AFTER = 2; // nb de fetchs OK consécutifs avant auto-lever

interface RetryState {
  attempts: number;
  nextRunAt: number;
}

const retryStates = new Map<string, RetryState>();
const RETRY_DELAYS_MS = [
  10 * 60_000,
  10 * 60_000,
  10 * 60_000,
  60 * 60_000,
  60 * 60_000,
  60 * 60_000,
];

/**
 * Effet de bord : gère le compteur de OK consécutifs et lève l'incident après
 * INCIDENT_AUTO_CLEAR_AFTER fetchs OK d'affilée. Toute erreur remet le compteur à zero.
 * À appeler EXACTEMENT UNE FOIS par tracker et par cycle de refresh (sinon le compteur
 * monte trop vite et lève un incident sur un seul vrai OK).
 */
function processIncidentStreak(stat: TrackerStats): void {
  const incident = getIncident(stat.id);
  if (!incident) {
    incidentOkStreaks.delete(stat.id);
    return;
  }
  if (stat.status === 'ok' && !stat.loginError) {
    const streak = (incidentOkStreaks.get(stat.id) ?? 0) + 1;
    if (streak >= INCIDENT_AUTO_CLEAR_AFTER) {
      clearIncident(stat.id);
      incidentOkStreaks.delete(stat.id);
      console.log(`[Incident] ${stat.name} : ${INCIDENT_AUTO_CLEAR_AFTER} OK consécutifs -> incident leve automatiquement`);
    } else {
      incidentOkStreaks.set(stat.id, streak);
    }
  } else {
    // Une erreur casse la série : on repart de zero
    incidentOkStreaks.delete(stat.id);
  }
}

/**
 * Pur (aucun effet de bord) : attache l'incident à la stat pour l'affichage.
 * Sur une stat OK, on n'attache rien (la carte verte n'affiche pas de badge incident).
 */
function attachIncident(stat: TrackerStats): TrackerStats {
  if (stat.status === 'ok' && !stat.stale && !stat.loginError) return stat;
  const incident = getIncident(stat.id);
  if (!incident) return stat;
  return { ...stat, incident: { acknowledged: incident.acknowledged, note: incident.note } };
}

function isTimeoutStat(stat: TrackerStats): boolean {
  const error = stat.error?.toLowerCase() ?? '';
  return error.includes('timeout') || error.includes('timed out') || error.includes('45000ms');
}

function latestKnownOkStat(tracker: TrackerConfig): TrackerStats | null {
  const cached = cachedStats.find(stat => stat.id === tracker.id && stat.status === 'ok' && !stat.stale);
  if (cached) return { ...cached, stale: undefined, incident: undefined };
  return getLatestOkStatSnapshot(tracker);
}

function preserveLastKnownOnTimeout(tracker: TrackerConfig, stat: TrackerStats): TrackerStats {
  if (stat.status !== 'error' || !isTimeoutStat(stat) || stat.siteReachability?.maintenance) return stat;
  const incident = getIncident(stat.id);
  if (incident?.acknowledged) return stat;
  const previous = latestKnownOkStat(tracker);
  if (!previous) return stat;
  return {
    ...previous,
    name: tracker.name,
    trackerUrl: tracker.baseUrl,
    byteUnit: tracker.dashboard?.byteUnit ?? previous.byteUnit,
    stale: {
      reason: 'timeout',
      error: stat.error ?? 'Timeout lors du refresh',
      failedAt: stat.lastUpdated,
      siteReachability: stat.siteReachability,
    },
  };
}

function updateRetryState(tracker: TrackerConfig, fetched: TrackerStats, displayed: TrackerStats): void {
  if (fetched.status === 'ok') {
    retryStates.delete(tracker.id);
    return;
  }

  const incident = getIncident(tracker.id);
  if (incident?.acknowledged || !displayed.stale) {
    retryStates.delete(tracker.id);
    return;
  }

  const current = retryStates.get(tracker.id);
  const attempts = current ? current.attempts + 1 : 0;
  if (attempts >= RETRY_DELAYS_MS.length) {
    retryStates.delete(tracker.id);
    return;
  }

  retryStates.set(tracker.id, {
    attempts,
    nextRunAt: Date.now() + RETRY_DELAYS_MS[attempts],
  });
}

function upsertCachedStat(stat: TrackerStats): void {
  const annotated = attachIncident(stat);
  cachedStats = [
    ...cachedStats.filter(existing => existing.id !== annotated.id),
    annotated,
  ];
  lastRefresh = new Date().toISOString();
}

// Applique l'ordre de tuiles personnalisé par l'utilisateur (drag & drop sur le
// dashboard). Les trackers absents de l'ordre enregistré conservent leur position
// relative et sont places après ceux présents dans l'ordre.
function applyTrackerOrder(stats: TrackerStats[]): TrackerStats[] {
  const order = getJsonSetting<string[]>(TRACKER_ORDER_KEY, []);
  if (!order.length) return stats;
  const rank = new Map(order.map((id, i) => [id, i]));
  return stats
    .map((stat, index) => ({ stat, index }))
    .sort((a, b) => {
      const ra = rank.get(a.stat.id);
      const rb = rank.get(b.stat.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return a.index - b.index;
    })
    .map(({ stat }) => stat);
}

function visibleStats(trackers: TrackerConfig[]): TrackerStats[] {
  const cached = new Map(cachedStats.map(stat => [stat.id, stat]));
  const savedOrder = getJsonSetting(TRACKER_ORDER_KEY, { ids: [] as string[] });
  const order = new Map(
    (Array.isArray(savedOrder.ids) ? savedOrder.ids : [])
      .filter((id): id is string => typeof id === 'string')
      .map((id, index) => [id, index]),
  );

  return trackers
    .filter(tracker => tracker.enabled !== false)
    .map<TrackerStats>(tracker => cached.get(tracker.id) ?? ({
      id:          tracker.id,
      name:        tracker.name,
      trackerUrl:  tracker.baseUrl,
      status:      'error',
      error:       'En attente du premier rafraîchissement',
      lastUpdated: new Date().toISOString(),
      byteUnit:    tracker.dashboard?.byteUnit ?? 'binary',
      fields:      {},
    }))
    .sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER)
      - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER));
}

// Un tracker "non configuré" = aucun credential en base : ce n'est pas un suivi
// actif, juste un tracker du catalogue auquel on n'a pas (encore) de compte. On ne
// le persiste pas en historique, on ne le compte pas en erreur et on ne notifie pas.
function isUnconfiguredStat(stat: TrackerStats): boolean {
  return stat.status === 'error' && typeof stat.error === 'string'
    && stat.error.startsWith('Credentials manquants');
}

// Tracker à signaler en échec : erreur franche, OU login/scrap en échec alors que
// l'API a fourni les stats (status 'ok' + loginError). Le login garantit l'activité
// sur le site : son échec doit toujours remonter (notif, incident, relance).
function isFailedStat(stat: TrackerStats): boolean {
  return stat.status === 'error' || Boolean(stat.loginError);
}

// Lecture en échec avec page de maintenance reconnue (siteReachability.maintenance).
// Comme dans Tracker-autovisit : jamais notifiée seule, seulement ajoutée à une
// notification déjà envoyée.
function isMaintenanceStat(stat: TrackerStats): boolean {
  return isFailedStat(stat) && stat.siteReachability?.maintenance === true;
}

function failureMessage(stat: TrackerStats): string {
  if (stat.loginError) return `LOGIN EN ÉCHEC (stats lues via l'API) : ${stat.loginError}`;
  return stat.error || 'erreur inconnue';
}

function logStatResult(stat: TrackerStats): void {
  if (stat.stale) {
    console.log(`  [${stat.name}] Stats anciennes conservées - ${stat.stale.error}`);
    return;
  }
  if (stat.loginError) {
    console.log(`  [${stat.name}] ${failureMessage(stat)}`);
    return;
  }
  if (stat.status === 'ok') {
    const fields = Object.entries(stat.fields)
      .filter(([, value]) => value !== '' && value !== undefined && value !== null)
      .map(([key, value]) => `${key}=${value}`);
    console.log(`  [${stat.name}] Stats OK${fields.length ? ` (${fields.join(', ')})` : ' (aucune donnée extraite)'}`);
    return;
  }

  if (isUnconfiguredStat(stat)) return;
  console.log(`  [${stat.name}] Stats ERREUR - ${stat.error ?? 'Erreur inconnue'}`);
}

function isPresentationMode(): boolean {
  return Boolean(getJsonSetting(PRESENTATION_MODE_KEY, { enabled: false }).enabled);
}

function fakeNumber(seed: number, min: number, max: number): number {
  const value = Math.sin(seed * 9301 + 49297) * 233280;
  const normalized = value - Math.floor(value);
  return min + normalized * (max - min);
}

function fakeStatsForPresentation(): TrackerStats[] {
  const now = new Date();
  const ratiolessIds = new Set(['hdonly', 'nostradamus']);
  return listTrackerDefinitionFiles()
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))
    .map((tracker, index) => {
      const uploadedBytes = Math.round(fakeNumber(index + 1, 80, 8200) * 1024 ** 3);
      const ratio = Number(fakeNumber(index + 7, 1.35, 38).toFixed(2));
      const downloadedBytes = Math.max(1, Math.round(uploadedBytes / ratio));
      const bufferBytes = uploadedBytes - downloadedBytes;
      const lastLoginAt = new Date(now.getTime() - fakeNumber(index + 11, 1, 96) * 3600_000).toISOString();
      const isRatioless = ratiolessIds.has(tracker.id);

      const fields: Record<string, string | number> = {
        uploadedBytes,
        downloadedBytes,
        ratio,
        bufferBytes,
      };

      if (isRatioless) {
        fields.points = Math.round(fakeNumber(index + 17, 50, 5200));
        fields.rate = Number(fakeNumber(index + 23, 0, 320).toFixed(1));
      } else {
        fields.seeding = Math.round(fakeNumber(index + 17, 0, 42));
        fields.seedBonus = index % 4 === 1
          ? ''
          : Math.round(fakeNumber(index + 23, 250, 185000)).toLocaleString('fr-FR');
      }

      return {
        id: tracker.id,
        name: tracker.name,
        trackerUrl: tracker.baseUrl,
        status: 'ok',
        lastUpdated: now.toISOString(),
        lastLoginAt,
        byteUnit: 'binary',
        fields,
      };
    });
}

// Nombre de trackers rafraîchis en parallèle. Au-delà, le navigateur headless sature
// (chaque tracker en mode browser lance un Chromium). 3 = bon compromis vitesse/charge.
// Surchargeable via la variable d'env REFRESH_CONCURRENCY.
const REFRESH_CONCURRENCY = Math.max(1, Number(process.env.REFRESH_CONCURRENCY) || 3);

/**
 * Applique `fn` à tous les items avec au plus `limit` exécutions simultanées.
 * Préserve l'ordre des résultats. Ne rejette jamais (fn doit gérer ses erreurs).
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]);
    }
  };
  const pool = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(pool);
  return results;
}

// Timeout dur par tracker : au-delà, on libère le slot de concurrence et on TUE le
// contexte Chromium bloqué (sinon un seul tracker qui pendouille fige tout le refresh).
const TRACKER_FETCH_TIMEOUT_MS = Math.max(30_000, Number(process.env.TRACKER_FETCH_TIMEOUT_MS) || 90_000);
const trackerFetchSingleFlight = new SingleFlight<TrackerStats>();

async function fetchTrackerBoundedOnce(
  tracker: TrackerConfig,
  creds: { username: string; password: string },
): Promise<TrackerStats> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const timeout = new Promise<TrackerStats>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      // Tuer le Chromium reste bloqué pour libérer CPU/RAM immédiatement
      closeBrowserSession(tracker.id).catch(() => {});
      invalidateSession(tracker.id);
      resolve({
        id:          tracker.id,
        name:        tracker.name,
        trackerUrl:  tracker.baseUrl,
        status:      'error',
        error:       `Delai depasse (${Math.round(TRACKER_FETCH_TIMEOUT_MS / 1000)}s) - fetch interrompu`,
        lastUpdated: new Date().toISOString(),
        byteUnit:    tracker.dashboard?.byteUnit ?? 'binary',
        fields:      {},
      });
    }, TRACKER_FETCH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([fetchTracker(tracker, creds, { signal: controller.signal }), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchTrackerBounded(
  tracker: TrackerConfig,
  creds: { username: string; password: string },
): Promise<TrackerStats> {
  // Une sauvegarde de cookie, un refresh individuel et une synchronisation globale
  // peuvent viser le même tracker au même moment. Un seul navigateur persistant peut
  // utiliser son profil : partager la lecture évite qu'un timeout ferme le contexte
  // encore utilisé par un autre appel.
  return trackerFetchSingleFlight.run(tracker.id, () => fetchTrackerBoundedOnce(tracker, creds));
}

// Fenêtre de fraîcheur au boot : en dessous, on ressert la base sans re-scraper.
const BOOT_FRESH_HOURS = Math.max(0, Number(process.env.BOOT_FRESH_HOURS) || 24);
const browserBootWaitValue = Number(process.env.BROWSER_RUNTIME_BOOT_WAIT_MS ?? 30_000);
const BROWSER_RUNTIME_BOOT_WAIT_MS = Number.isFinite(browserBootWaitValue)
  ? Math.max(0, browserBootWaitValue)
  : 30_000;

async function waitForBrowserRuntimeAtBoot(): Promise<boolean> {
  const deadline = Date.now() + BROWSER_RUNTIME_BOOT_WAIT_MS;
  let firstAttempt = true;
  while (firstAttempt || Date.now() < deadline) {
    firstAttempt = false;
    const status = await getBrowserRuntimeStatus();
    if (status.available) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(1_000, remaining)));
  }
  return false;
}

/**
 * Au démarrage : remplit cachedStats avec le dernier snapshot OK de chaque tracker
 * (s'il a moins de BOOT_FRESH_HOURS). Renvoie la liste des trackers à rafraîchir
 * (pas de snapshot, ou snapshot trop vieux). Si BOOT_FRESH_HOURS=0, tout est obsolète.
 */
function hydrateFromSnapshots(trackers: TrackerConfig[]): TrackerConfig[] {
  if (isPresentationMode()) return []; // mode démo : pas d'hydratation, données factices
  const now = Date.now();
  const freshMs = BOOT_FRESH_HOURS * 3600_000;
  const hydrated: TrackerStats[] = [];
  const stale: TrackerConfig[] = [];
  for (const tracker of trackers) {
    if (tracker.enabled === false) continue;
    const snap = freshMs > 0 ? getLatestOkStatSnapshot(tracker) : null;
    const age = snap ? now - Date.parse(snap.lastUpdated) : Infinity;
    if (snap && Number.isFinite(age) && age < freshMs) {
      hydrated.push(attachIncident(snap));
    } else {
      stale.push(tracker);
    }
  }
  if (hydrated.length > 0) {
    cachedStats = hydrated;
    lastRefresh = new Date().toISOString();
  }
  return stale;
}

const EMPTY_CREDENTIALS = { username: '', password: '' };

export function needsBrowser(tracker?: TrackerConfig | null): boolean {
  if (!tracker) return false;
  if (supportsApiWithoutCookie(tracker) && !hasTrackerCookie(tracker.id)) return false;
  const engine = getCollectionEngine(tracker.id);
  if (engine !== 'auto') return engine === 'browser';
  if ((tracker.baseId ?? tracker.id) !== 'seedpool') return tracker.fetch.mode === 'browser';
  const creds = getTrackerCredentials(tracker.id) ?? EMPTY_CREDENTIALS;
  return resolveSeedpoolLogin(tracker, creds).fetch.mode === 'browser';
}

async function refresh(trackers: TrackerConfig[]): Promise<TrackerStats[]> {
  if (isRefreshing) return [];
  isRefreshing = true;
  console.log(`\n[${new Date().toISOString()}] Refresh...`);
  try {
    if (isPresentationMode()) {
      cachedStats = fakeStatsForPresentation();
      lastRefresh = new Date().toISOString();
      console.log('  Mode presentation actif - données factices');
      return cachedStats;
    }

    const credentials = loadCredentialsFromDb();
    const enabledTrackers = trackers.filter(t => t.enabled !== false);
    const results = await mapWithConcurrency(enabledTrackers, REFRESH_CONCURRENCY, async tracker => {
      const creds = credentials[tracker.id];
      if (!creds && !hasPasswordlessAccess(tracker)) {
        const stat: TrackerStats = {
          id:          tracker.id,
          name:        tracker.name,
          trackerUrl:  tracker.baseUrl,
          status:      'error',
          error:       `Credentials manquants pour "${tracker.id}"`,
          lastUpdated: new Date().toISOString(),
          byteUnit:    tracker.dashboard?.byteUnit ?? 'binary',
          fields:      {},
        };
        upsertCachedStat(stat);
        logStatResult(stat);
        return stat;
      }

      const fetched = await fetchTrackerBounded(tracker, creds ?? EMPTY_CREDENTIALS);
      processIncidentStreak(fetched); // une fois par tracker par cycle
      const stat = preserveLastKnownOnTimeout(tracker, fetched);
      updateRetryState(tracker, fetched, stat);
      upsertCachedStat(stat);
      logStatResult(stat);
      return stat;
    });
    // Fusion (pas de remplacement global) : on garde en cache les trackers NON
    // rafraîchis dans ce cycle (ex: hydrates depuis la base au boot) et on remplace
    // uniquement ceux qu'on vient de refetcher. Permet refresh(sous-ensemble).
    const refreshedIds = new Set(results.map(r => r.id));
    cachedStats = [
      ...cachedStats.filter(s => !refreshedIds.has(s.id)),
      ...results.map(attachIncident),
    ];
    lastRefresh = new Date().toISOString();
    saveStatSnapshots(results.filter(stat => !stat.stale && !isUnconfiguredStat(stat)));
    const ok           = results.filter(s => !isFailedStat(s)).length;
    const unconfigured = results.filter(isUnconfiguredStat).length;
    const err          = results.filter(isFailedStat).length - unconfigured;
    const unconfiguredSuffix = unconfigured ? `  ⚙️  ${unconfigured} non configuré(s)` : '';
    console.log(`  ✅ ${ok} ok  ❌ ${err} erreur(s)${unconfiguredSuffix}`);
    results.filter(s => isFailedStat(s) && !isUnconfiguredStat(s))
      .forEach(s => console.log(`  ⚠️  ${s.name}: ${failureMessage(s)}`));
    return results;
  } finally {
    isRefreshing = false;
  }
}

async function refreshOneTracker(
  tracker: TrackerConfig,
): Promise<TrackerStats> {
  if (isPresentationMode()) {
    const stat = fakeStatsForPresentation().find(item => item.id === tracker.id);
    if (stat) return stat;
  }

  const creds = loadCredentialsFromDb()[tracker.id];
  if (!creds && !hasPasswordlessAccess(tracker)) {
    const stat: TrackerStats = {
      id:          tracker.id,
      name:        tracker.name,
      trackerUrl:  tracker.baseUrl,
      status:      'error',
      error:       `Credentials manquants pour "${tracker.id}"`,
      lastUpdated: new Date().toISOString(),
      byteUnit:    tracker.dashboard?.byteUnit ?? 'binary',
      fields:      {},
    };
    upsertCachedStat(stat);
    logStatResult(stat);
    return stat;
  }

  const fetched = await fetchTrackerBounded(tracker, creds ?? EMPTY_CREDENTIALS);
  processIncidentStreak(fetched); // une fois par tracker par cycle
  const stat = preserveLastKnownOnTimeout(tracker, fetched);
  updateRetryState(tracker, fetched, stat);
  upsertCachedStat(stat);
  logStatResult(stat);
  if (!stat.stale) saveStatSnapshots([stat]);
  return stat;
}


// ─── Serveur ──────────────────────────────────────────────────────────────────

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function randomSpacingMs(): number {
  return (10 + Math.floor(Math.random() * 81)) * 1000;
}

async function refreshScheduledTracker(
  tracker: TrackerConfig,
): Promise<void> {
  if (isRefreshing) return;
  const creds = loadCredentialsFromDb()[tracker.id];
  if (!creds && !hasPasswordlessAccess(tracker)) {
    console.warn(`  [${tracker.name}] Refresh planifie ignore : credentials manquants`);
    return;
  }

  const fetched = await fetchTrackerBounded(tracker, creds ?? EMPTY_CREDENTIALS);
  processIncidentStreak(fetched);
  const stat = preserveLastKnownOnTimeout(tracker, fetched);
  updateRetryState(tracker, fetched, stat);
  upsertCachedStat(stat);
  logStatResult(stat);
  if (!stat.stale) saveStatSnapshots([stat]);
}

function clampJitterMinutes(value: unknown): number {
  return Math.min(60, Math.max(0, Math.round(Number(value) || 0)));
}

function applyScheduleJitter(date: Date, jitterMinutes: number): Date {
  const maxJitter = clampJitterMinutes(jitterMinutes);
  if (maxJitter <= 0) return date;
  const offsetMinutes = Math.floor(Math.random() * (maxJitter + 1));
  return new Date(date.getTime() + offsetMinutes * 60_000);
}

function nominalScheduleTimeAtOrBefore(reference: Date, hour: number, minute: number): Date {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  let day = reference.getDate();
  let nominal = new Date(year, month, day, hour, minute, 0, 0);
  if (nominal > reference) {
    day -= 1;
    nominal = new Date(year, month, day, hour, minute, 0, 0);
  }
  return nominal;
}

function computeNextBetaScheduleRun(
  schedule: BetaScheduleSettings,
  from = new Date(),
  previousNominalRunAt: string | null = null,
): { nextRunAt: string | null; nextNominalRunAt: string | null } {
  if (!schedule.enabled) return { nextRunAt: null, nextNominalRunAt: null };

  let nominal: Date | null = null;
  if (schedule.mode === 'hours') {
    const stepMs = Math.max(1, Number(schedule.intervalHours) || 6) * 3600_000;
    nominal = new Date(from.getTime() + stepMs);
  } else {
    const fromYear = from.getFullYear();
    const fromMonth = from.getMonth();
    const fromDay = from.getDate();

    if (schedule.mode === 'days') {
      const stepDays = Math.max(1, Math.round(Number(schedule.intervalDays) || 1));
      const prevMs = previousNominalRunAt ? Date.parse(previousNominalRunAt) : NaN;
      if (Number.isFinite(prevMs) && prevMs <= from.getTime()) {
        const baseNominal = nominalScheduleTimeAtOrBefore(new Date(prevMs), schedule.hour, schedule.minute);
        const baseYear = baseNominal.getFullYear();
        const baseMonth = baseNominal.getMonth();
        let targetDay = baseNominal.getDate();
        let candidate = baseNominal;
        while (candidate <= from) {
          targetDay += stepDays;
          candidate = new Date(baseYear, baseMonth, targetDay, schedule.hour, schedule.minute, 0, 0);
        }
        nominal = candidate;
      } else {
        let candidate = new Date(fromYear, fromMonth, fromDay, schedule.hour, schedule.minute, 0, 0);
        if (candidate <= from) {
          candidate = new Date(fromYear, fromMonth, fromDay + stepDays, schedule.hour, schedule.minute, 0, 0);
        }
        nominal = candidate;
      }
    } else {
      const weekdays = new Set(schedule.weekdays);
      if (weekdays.size > 0) {
        for (let offset = 0; offset < 8; offset += 1) {
          const candidate = new Date(fromYear, fromMonth, fromDay + offset, schedule.hour, schedule.minute, 0, 0);
          if (weekdays.has(candidate.getDay()) && candidate > from) {
            nominal = candidate;
            break;
          }
        }
      }
    }
  }

  if (!nominal) return { nextRunAt: null, nextNominalRunAt: null };
  return {
    nextNominalRunAt: nominal.toISOString(),
    nextRunAt: applyScheduleJitter(nominal, schedule.jitterMinutes).toISOString(),
  };
}

function unreadMessagesCount(stat: TrackerStats): number {
  const raw = (stat.fields ?? {}).unreadMessages;
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  if (Number.isFinite(n)) return n > 0 ? n : 0;
  return String(raw).trim().length > 0 ? 1 : 0;
}

function formatBytesForNotif(bytes: number | string, byteUnit: 'binary' | 'decimal' = 'binary'): string {
  const b = Number(bytes);
  if (!Number.isFinite(b)) return String(bytes);
  const sign = b < 0 ? '-' : '';
  const abs = Math.abs(b);
  // Unités françaises (Go, Gio…) traduites dans la langue du serveur.
  const size = (value: number, unit: string) => `${sign}${value.toFixed(2)} ${t(unit)}`;
  if (byteUnit === 'decimal') {
    if (abs >= 1e12) return size(abs / 1e12, 'To');
    if (abs >= 1e9) return size(abs / 1e9, 'Go');
    if (abs >= 1e6) return size(abs / 1e6, 'Mo');
    if (abs >= 1e3) return size(abs / 1e3, 'Ko');
  } else {
    if (abs >= 1024 ** 4) return size(abs / 1024 ** 4, 'Tio');
    if (abs >= 1024 ** 3) return size(abs / 1024 ** 3, 'Gio');
    if (abs >= 1024 ** 2) return size(abs / 1024 ** 2, 'Mio');
    if (abs >= 1024) return size(abs / 1024, 'Kio');
  }
  return `${sign}${abs.toFixed(0)} ${serverLanguage() === 'fr' ? 'o' : 'B'}`;
}

function formatStatLine(stat: TrackerStats): string {
  const fields = stat.fields ?? {};
  const byteUnit = stat.byteUnit ?? 'binary';
  const parts: string[] = [];
  let ratioDisplay: string | null = null;
  if (fields.ratio !== undefined && fields.ratio !== null && fields.ratio !== '') {
    const n = Number(fields.ratio);
    ratioDisplay = Number.isFinite(n) ? n.toFixed(2) : String(fields.ratio);
  } else if (fields.uploadedBytes !== undefined && fields.downloadedBytes !== undefined) {
    const up = Number(fields.uploadedBytes);
    const down = Number(fields.downloadedBytes);
    if (!Number.isNaN(up) && !Number.isNaN(down)) {
      ratioDisplay = down === 0 ? (up > 0 ? '∞' : null) : (up / down).toFixed(2);
    }
  }
  if (ratioDisplay !== null) parts.push(`Ratio ${ratioDisplay}`);
  if (fields.uploadedBytes !== undefined && fields.uploadedBytes !== '') {
    parts.push(`Up ${formatBytesForNotif(fields.uploadedBytes, byteUnit)}`);
  }
  if (fields.downloadedBytes !== undefined && fields.downloadedBytes !== '') {
    parts.push(`Down ${formatBytesForNotif(fields.downloadedBytes, byteUnit)}`);
  }
  return parts.join(' - ');
}

function computeRatio(stat: Pick<TrackerStats, 'fields'>): number | null {
  const fields = stat.fields ?? {};
  if (fields.ratio !== undefined && fields.ratio !== null && fields.ratio !== '') {
    if (fields.ratio === '∞' || fields.ratio === Infinity) return Infinity;
    const n = Number(fields.ratio);
    if (Number.isFinite(n)) return n;
  }
  if ([fields.uploadedBytes, fields.downloadedBytes].some(v => v == null || String(v).trim() === '')) return null;
  const up = Number(fields.uploadedBytes);
  const down = Number(fields.downloadedBytes);
  if (Number.isNaN(up) || Number.isNaN(down)) return null;
  if (down === 0) return up > 0 ? Infinity : null;
  return up / down;
}

// Construit les lignes d'une notification (échecs + succes/stats/mp + alertes
// ratio/buffer/session) pour un sous-ensemble de trackers, selon un jeu de réglages
// donné (global OU spécifique à un tracker). Réutilise pour les deux notifications.
interface AlertConfig {
  notifyError: boolean; notifyManualError: boolean;
  notifySuccess: boolean; notifyManualSuccess: boolean;
  notifyStats: boolean; notifyManualStats: boolean;
  notifyMp: boolean; notifyManualMp: boolean;
  ratioEnabled: boolean; ratioThreshold: number;
  bufferEnabled: boolean; bufferThresholdGo: number;
  sessionEnabled: boolean; sessionDays: number;
}

// Évalué les seuils ratio/buffer/session d'un tracker selon une config donnée.
function evaluateThresholds(stat: TrackerStats, cfg: AlertConfig): string[] {
  if (isMaintenanceStat(stat)) return [];
  const out: string[] = [];
  if (cfg.ratioEnabled && stat.status === 'ok') {
    const ratio = computeRatio(stat);
    if (ratio !== null && Number.isFinite(ratio) && ratio < cfg.ratioThreshold) {
      out.push(`${stat.name} : ratio ${ratio.toFixed(2)} < ${cfg.ratioThreshold}`);
    }
  }
  if (cfg.bufferEnabled && stat.status === 'ok') {
    const up = Number((stat.fields ?? {}).uploadedBytes);
    const down = Number((stat.fields ?? {}).downloadedBytes);
    if (!Number.isNaN(up) && !Number.isNaN(down) && (up - down) < cfg.bufferThresholdGo * 1e9) {
      out.push(`${stat.name} : buffer ${formatBytesForNotif(up - down, stat.byteUnit)} < ${cfg.bufferThresholdGo} Go`);
    }
  }
  if (cfg.sessionEnabled && stat.lastLoginAt) {
    const ageDays = (Date.now() - Date.parse(stat.lastLoginAt)) / 86_400_000;
    if (Number.isFinite(ageDays) && ageDays > cfg.sessionDays) {
      out.push(`${stat.name} : session ancienne (${Math.floor(ageDays)} j, seuil ${cfg.sessionDays} j)`);
    }
  }
  return out;
}

const plural = (n: number, word: string) => t(`${n} ${word}${n > 1 ? 's' : ''}`);

// Construit jusqu'à 3 notifications (échecs / succès / alertes) à partir d'une liste
// de trackers et d'une config. Le titre est partagé : "TD : X succès - Y échecs - Z MP".
function buildNotifications(
  relevant: TrackerStats[],
  cfg: AlertConfig,
  previousFailures: Set<string>,
  manual: boolean,
): Array<{ title: string; lines: string[] }> {
  const wantError = manual ? cfg.notifyManualError : cfg.notifyError;
  const wantSuccess = manual ? cfg.notifyManualSuccess : cfg.notifySuccess;
  const wantStats = manual ? cfg.notifyManualStats : cfg.notifyStats;
  const wantMp = manual ? cfg.notifyManualMp : cfg.notifyMp;

  const errors = wantError ? relevant.filter(r => isFailedStat(r) && !isMaintenanceStat(r)) : [];
  const ok = wantSuccess ? relevant.filter(r => !isFailedStat(r)) : [];
  const recovered = ok.filter(r => previousFailures.has(r.id));
  const totalMp = wantMp ? relevant.filter(r => r.status === 'ok').reduce((s, r) => s + unreadMessagesCount(r), 0) : 0;

  const titleParts: string[] = [];
  if (ok.length > 0) titleParts.push(t(`${ok.length} succès`));
  if (errors.length > 0) titleParts.push(plural(errors.length, 'échec'));
  if (totalMp > 0) titleParts.push(plural(totalMp, 'MP'));
  const sharedTitle = titleParts.length ? `TD : ${titleParts.join(' - ')}` : 'TD';

  const notifications: Array<{ title: string; lines: string[] }> = [];

  if (errors.length > 0) {
    notifications.push({
      title: sharedTitle,
      lines: errors.map(r => `- ${r.name} : ${t(failureMessage(r))}`),
    });
  }

  if (ok.length > 0) {
    const lines: string[] = [];
    if (recovered.length > 0) {
      lines.push(t(`Sites rétablis : ${recovered.map(r => r.name).join(', ')}`), '');
    }
    if (wantStats) {
      ok.forEach((r, index) => {
        const mp = wantMp ? unreadMessagesCount(r) : 0;
        const mpSuffix = mp > 0 ? ` - ${t(`${mp} MP non lu${mp > 1 ? 's' : ''}`)}` : '';
        lines.push(`- ${r.name}${mpSuffix}`);
        lines.push(formatStatLine(r) || 'OK');
        if (index < ok.length - 1) lines.push('');
      });
    } else {
      ok.forEach(r => {
        const mp = wantMp ? unreadMessagesCount(r) : 0;
        const mpSuffix = mp > 0 ? ` - ${t(`${mp} MP non lu${mp > 1 ? 's' : ''}`)}` : '';
        lines.push(`- ${r.name}${mpSuffix}`);
      });
    }
    notifications.push({ title: sharedTitle, lines });
  }

  // Alertes seuils ratio/buffer/session
  const alertMessages = relevant.flatMap(stat => evaluateThresholds(stat, cfg));
  if (alertMessages.length > 0) {
    notifications.push({
      title: `TD : ${plural(alertMessages.length, 'alerte')}`,
      lines: alertMessages.map(m => `- ${t(m)}`),
    });
  }

  return notifications;
}

async function notifyScheduledResult(
  settings: BetaSettings,
  results: TrackerStats[],
  previousFailures: Set<string>,
  manual = false,
): Promise<void> {
  const targets = settings.notificationTargets.filter(target => target.enabled && target.url);
  if (targets.length === 0 || results.length === 0) return;

  const relevant = results.filter(result => !isUnconfiguredStat(result));
  if (relevant.length === 0) return;

  const p = settings.notificationPreferences;
  const g = settings.globalAlerts;
  const trackerAlerts = settings.trackerAlerts || {};

  // 1) NOTIF GLOBALE : tous les trackers, selon les réglages globaux.
  const globalCfg: AlertConfig = {
    notifyError: p.notifyError, notifyManualError: p.notifyManualError,
    notifySuccess: p.notifySuccess, notifyManualSuccess: p.notifyManualSuccess,
    notifyStats: p.notifyStats, notifyManualStats: p.notifyManualStats,
    notifyMp: p.notifyMp, notifyManualMp: p.notifyManualMp,
    ratioEnabled: g.ratioEnabled, ratioThreshold: g.ratioThreshold,
    bufferEnabled: g.bufferEnabled, bufferThresholdGo: g.bufferThresholdGo,
    sessionEnabled: g.sessionEnabled, sessionDays: g.sessionDays,
  };
  const notifications = buildNotifications(relevant, globalCfg, previousFailures, manual);

  // 2) NOTIF PAR TRACKER : conserver uniquement les informations supplémentaires
  // par rapport à la notification globale de ce même rafraîchissement.
  const specificStats = relevant.filter(stat => trackerAlerts[stat.id]);
  if (specificStats.length > 0) {
    // Regrouper les compléments par catégorie : échecs, succès et seuils.
    const errLines: string[] = [];
    const okLines: string[] = [];
    const alertLines: string[] = [];
    let okCount = 0, errCount = 0, mpCount = 0, alertCount = 0;
    for (const stat of specificStats) {
      const cfg = trackerAlerts[stat.id] as AlertConfig;
      const wantError = manual ? cfg.notifyManualError : cfg.notifyError;
      const wantSuccess = manual ? cfg.notifyManualSuccess : cfg.notifySuccess;
      const wantStats = manual ? cfg.notifyManualStats : cfg.notifyStats;
      const wantMp = manual ? cfg.notifyManualMp : cfg.notifyMp;
      const globalError = manual ? globalCfg.notifyManualError : globalCfg.notifyError;
      const globalSuccess = manual ? globalCfg.notifyManualSuccess : globalCfg.notifySuccess;
      const globalStats = manual ? globalCfg.notifyManualStats : globalCfg.notifyStats;
      const globalMp = manual ? globalCfg.notifyManualMp : globalCfg.notifyMp;
      if (wantError && !globalError && isFailedStat(stat) && !isMaintenanceStat(stat)) {
        errLines.push(`- ${stat.name} : ${t(failureMessage(stat))}`);
        errCount += 1;
      }
      const addsStats = wantStats && !globalStats && Boolean(formatStatLine(stat));
      const addsMp = wantMp && !globalMp && unreadMessagesCount(stat) > 0;
      if (wantSuccess && !isFailedStat(stat) && (!globalSuccess || addsStats || addsMp)) {
        const mp = wantMp ? unreadMessagesCount(stat) : 0;
        const mpSuffix = mp > 0 ? ` - ${t(`${mp} MP non lu${mp > 1 ? 's' : ''}`)}` : '';
        okLines.push(`- ${stat.name}${mpSuffix}`);
        if (wantStats) okLines.push(formatStatLine(stat) || 'OK');
        okCount += 1;
        mpCount += mp;
      }
      const globalThresholds = new Set(evaluateThresholds(stat, globalCfg));
      const thr = evaluateThresholds(stat, cfg).filter(message => !globalThresholds.has(message));
      alertLines.push(...thr.map(m => `- ${t(m)}`));
      alertCount += thr.length;
    }
    const titleParts: string[] = [];
    if (okCount > 0) titleParts.push(t(`${okCount} succès`));
    if (errCount > 0) titleParts.push(plural(errCount, 'échec'));
    if (mpCount > 0) titleParts.push(plural(mpCount, 'MP'));
    const trackerTitle = titleParts.length ? `TD : ${titleParts.join(' - ')}` : 'TD';
    if (errLines.length > 0) notifications.push({ title: trackerTitle, lines: errLines });
    if (okLines.length > 0) notifications.push({ title: trackerTitle, lines: okLines });
    if (alertLines.length > 0) notifications.push({ title: `TD : ${plural(alertCount, 'alerte')}`, lines: alertLines });
  }

  // Attendre aussi les compléments par tracker avant d'ajouter la maintenance.
  // Les préférences du mode courant s'appliquent aux réglages globaux et locaux.
  const maintenance = relevant.filter(stat => isMaintenanceStat(stat) && (manual
    ? (p.notifyManualError || trackerAlerts[stat.id]?.notifyManualError)
    : (p.notifyError || trackerAlerts[stat.id]?.notifyError)));
  if (maintenance.length > 0 && notifications.length > 0) {
    notifications[0].lines.push('', t(`En maintenance : ${maintenance.map(stat => stat.name).join(', ')}`));
  }

  for (const { title, lines } of notifications) {
    const deliveries = await Promise.allSettled(targets.map(target => sendBetaNotification(target, lines.join('\n'), title, targets)));
    deliveries.forEach((delivery, index) => {
      if (delivery.status === 'rejected') {
        console.error(`[Beta Notifications] ${targets[index].label}:`, delivery.reason);
      }
    });
  }
}

async function runBetaScheduledCycle(): Promise<void> {
  if (isRefreshing || pendingScheduledRuns.has('__global__')) return;
  const settings = loadBetaSettings();
  if (!settings.schedule.enabled) return;

  const credentials = loadCredentialsFromDb();
  const overridden = new Set(settings.scheduleOverrides.map(override => override.trackerId));
  const trackers = loadTrackerConfigsFromDb().filter(tracker => (
    tracker.enabled !== false
    && (credentials[tracker.id] || hasPasswordlessAccess(tracker))
    && !overridden.has(tracker.id)
  ));
  const startedNextRunAt = settings.schedule.nextRunAt;
  const startedNominalRunAt = settings.schedule.nextNominalRunAt ?? settings.schedule.nextRunAt;
  const previousFailures = new Set(settings.schedule.lastFailedTrackerIds);
  pendingScheduledRuns.add('__global__');
  try {
    const results = await refresh(trackers);
    await notifyScheduledResult(settings, results, previousFailures);
    settings.schedule.lastFailedTrackerIds = results.filter(isFailedStat).map(result => result.id);
  } finally {
    const current = loadBetaSettings();
    const completedRunAt = new Date();
    current.schedule.lastRunAt = completedRunAt.toISOString();
    if (current.schedule.nextRunAt === startedNextRunAt) {
      Object.assign(
        current.schedule,
        computeNextBetaScheduleRun(current.schedule, completedRunAt, startedNominalRunAt),
      );
    }
    current.schedule.lastFailedTrackerIds = settings.schedule.lastFailedTrackerIds;
    setJsonSetting(BETA_SETTINGS_KEY, current);
    pendingScheduledRuns.delete('__global__');
  }
}

async function runBetaTrackerSchedule(override: BetaTrackerScheduleOverride): Promise<void> {
  if (isRefreshing || pendingScheduledRuns.has(override.trackerId)) return;
  const settings = loadBetaSettings();
  const tracker = loadTrackerConfigsFromDb().find(item => item.id === override.trackerId && item.enabled !== false);
  if (!tracker || (!loadCredentialsFromDb()[tracker.id] && !hasPasswordlessAccess(tracker))) return;
  const previousFailures = new Set(cachedStats.filter(isFailedStat).map(stat => stat.id));
  pendingScheduledRuns.add(tracker.id);
  try {
    const result = await refreshOneTracker(tracker);
    await notifyScheduledResult(settings, [result], previousFailures);
  } finally {
    const current = loadBetaSettings();
    const saved = current.scheduleOverrides.find(item => item.trackerId === override.trackerId);
    if (saved?.mode === 'interval') {
      saved.lastRunAt = new Date().toISOString();
      saved.nextRunAt = new Date(Date.now() + saved.intervalHours * 3600_000).toISOString();
      setJsonSetting(BETA_SETTINGS_KEY, current);
    }
    pendingScheduledRuns.delete(tracker.id);
  }
}

function startScheduler(): void {
  const tick = () => {
    const settings = loadBetaSettings();
    if (settings.schedule.enabled) {
      if (!settings.schedule.nextRunAt) {
        Object.assign(settings.schedule, computeNextBetaScheduleRun(settings.schedule));
        setJsonSetting(BETA_SETTINGS_KEY, settings);
      } else if (Date.parse(settings.schedule.nextRunAt) <= Date.now()) {
        void runBetaScheduledCycle().catch(err => console.error('[Beta Scheduler] cycle en erreur :', err));
      }
    }

    for (const override of settings.scheduleOverrides) {
      if (override.mode === 'interval' && override.nextRunAt && Date.parse(override.nextRunAt) <= Date.now()) {
        void runBetaTrackerSchedule(override).catch(err => {
          console.error(`[Beta Scheduler] ${override.trackerId} en erreur :`, err);
        });
      }
    }

    // Rafraîchissement automatique des clients BitTorrent, par client et selon
    // l'intervalle configuré (refreshMinutes). Granularité = ce tick (60 s).
    const nowQbit = Date.now();
    for (const client of settings.qbitClients) {
      if (!client.enabled) continue;
      const minutes = Math.floor(Number(client.refreshMinutes) || 0);
      if (minutes < 1) continue;
      const last = qbitClientLastScan.get(client.id) ?? 0;
      if (nowQbit - last < minutes * 60_000) continue;
      // Marquer l'échéance immédiatement pour éviter un double déclenchement
      // pendant que le scan (asynchrone) est en cours.
      qbitClientLastScan.set(client.id, nowQbit);
      void refreshSingleQbitClient(client);
    }

    const trackers = loadTrackerConfigsFromDb();
    const now = Date.now();
    let delay = 0;
    const retries = [...retryStates.entries()].filter(([, state]) => state.nextRunAt <= now);
    for (const [trackerId] of shuffled(retries)) {
      if (pendingScheduledRuns.has(trackerId)) continue;
      if (getIncident(trackerId)?.acknowledged) {
        retryStates.delete(trackerId);
        continue;
      }
      const tracker = trackers.find(item => item.id === trackerId && item.enabled !== false);
      if (!tracker) continue;
      pendingScheduledRuns.add(trackerId);
      delay += randomSpacingMs();
      setTimeout(() => {
        refreshScheduledTracker(tracker)
          .catch(err => console.error(`[${tracker.name}] Retry timeout en erreur :`, err))
          .finally(() => pendingScheduledRuns.delete(trackerId));
      }, delay);
    }
  };

  tick();
  setInterval(tick, 60_000);
}

// ─── Prometheus metrics ───────────────────────────────────────────────────────

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = parseFloat(normalizeNumberString(value));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

// Même convention que parseLocalizedPoints dans le dashboard, réservée aux points.
// Un groupe final de trois chiffres désigne des milliers ; les nombres natifs
// conservent leur précision (12.345 reste 12.345).
function pointsToNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const raw = value.replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').trim();
  if (!/^[+-]?[\d\s.,]+$/.test(raw)) return null;
  const compact = raw.replace(/\s/g, '');
  const separators = [...compact.matchAll(/[.,]/g)];
  let normalized = compact;
  if (separators.length) {
    const last = separators[separators.length - 1];
    const index = last.index!;
    const grouped = separators.every(match => match[0] === last[0])
      && compact.split(last[0]).slice(1).every(group => group.length === 3);
    normalized = grouped ? compact.replace(/[.,]/g, '')
      : compact.slice(0, index).replace(/[.,]/g, '') + '.' + compact.slice(index + 1);
  }
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function renderPrometheusMetrics(stats: TrackerStats[]): string {
  const definitions: Array<{ name: string; help: string; type: 'gauge' | 'counter'; pick: (s: TrackerStats) => number | null }> = [
    { name: 'tracker_uploaded_bytes_total',   help: 'Cumulative uploaded bytes', type: 'counter', pick: s => toNumber(s.fields.uploadedBytes) },
    { name: 'tracker_downloaded_bytes_total', help: 'Cumulative downloaded bytes', type: 'counter', pick: s => toNumber(s.fields.downloadedBytes) },
    { name: 'tracker_ratio',            help: 'Ratio (scraped or computed up/down)', type: 'gauge', pick: s => {
        const r = toNumber(s.fields.ratio);
        if (r !== null) return r;
        const up = toNumber(s.fields.uploadedBytes);
        const down = toNumber(s.fields.downloadedBytes);
        if (up === null || down === null) return null;
        if (down === 0) return up > 0 ? Number.POSITIVE_INFINITY : 0;
        return up / down;
      } },
    { name: 'tracker_buffer_bytes', help: 'Buffer = uploaded - downloaded (scraped if present)', type: 'gauge', pick: s => {
        const b = toNumber(s.fields.bufferBytes);
        if (b !== null) return b;
        const up = toNumber(s.fields.uploadedBytes);
        const down = toNumber(s.fields.downloadedBytes);
        if (up === null || down === null) return null;
        return up - down;
      } },
    { name: 'tracker_seed_bonus',     help: 'Bonus points', type: 'gauge', pick: s => pointsToNumber(s.fields.seedBonus) },
    { name: 'tracker_seed_time_days', help: 'Average seed time in days', type: 'gauge', pick: s => toNumber(s.fields.seedTimeDays) },
    { name: 'tracker_seeding_count',  help: 'Active seeding torrents', type: 'gauge', pick: s => toNumber(s.fields.seeding) },
    { name: 'tracker_leeching_count', help: 'Active leeching torrents', type: 'gauge', pick: s => toNumber(s.fields.leeching) },
    { name: 'tracker_points',         help: 'Points (ratioless trackers)', type: 'gauge', pick: s => pointsToNumber(s.fields.points) },
    { name: 'tracker_rate_per_day',   help: 'Points earned per day (ratioless)', type: 'gauge', pick: s => toNumber(s.fields.rate) },
    { name: 'tracker_tokens',         help: 'Freeleech tokens', type: 'gauge', pick: s => toNumber(s.fields.tokens) },
    { name: 'tracker_up',             help: '1 if last fetch (login included) succeeded, 0 if error', type: 'gauge', pick: s => s.status === 'ok' && !s.stale && !s.loginError ? 1 : 0 },
    { name: 'tracker_api_up',         help: '1 if last API read succeeded, 0 if failed, absent if no API key', type: 'gauge', pick: s => s.apiStatus ? (s.apiStatus === 'ok' ? 1 : 0) : null },
    { name: 'tracker_site_reachable', help: '1 if last ping succeeded, 0 if failed, absent if not measured', type: 'gauge', pick: s => {
        const reachability = s.stale?.siteReachability ?? s.siteReachability;
        return reachability ? (reachability.reachable ? 1 : 0) : null;
      } },
    { name: 'tracker_last_update_timestamp_seconds', help: 'Unix timestamp of last refresh', type: 'gauge', pick: s => {
        const t = Date.parse(s.lastUpdated);
        return Number.isFinite(t) ? Math.floor(t / 1000) : null;
      } },
  ];

  const lines: string[] = [];
  for (const def of definitions) {
    lines.push(`# HELP ${def.name} ${def.help}`);
    lines.push(`# TYPE ${def.name} ${def.type}`);
    for (const stat of stats) {
      const value = def.pick(stat);
      if (value === null) continue;
      const labels = `tracker="${escapeLabel(stat.id)}",name="${escapeLabel(stat.name)}"`;
      const printable = Number.isFinite(value) ? value : (value > 0 ? '+Inf' : '-Inf');
      lines.push(`${def.name}{${labels}} ${printable}`);
    }
  }
  if (betaQbitStats.length > 0) {
    const qbitDefinitions: Array<{ name: string; help: string; type: 'gauge' | 'counter'; pick: (s: QbitTrackerAggregate) => number | null }> = [
      { name: 'tracker_qbit_torrents', help: 'qBittorrent torrents grouped by tracker host', type: 'gauge', pick: s => s.torrentCount },
      { name: 'tracker_qbit_seeding_torrents', help: 'qBittorrent seeding torrents grouped by tracker host', type: 'gauge', pick: s => s.seedingCount },
      { name: 'tracker_qbit_leeching_torrents', help: 'qBittorrent leeching torrents grouped by tracker host', type: 'gauge', pick: s => s.leechingCount },
      { name: 'tracker_qbit_uploaded_bytes_total', help: 'qBittorrent uploaded bytes grouped by tracker host', type: 'counter', pick: s => s.uploadedBytes },
      { name: 'tracker_qbit_downloaded_bytes_total', help: 'qBittorrent downloaded bytes grouped by tracker host', type: 'counter', pick: s => s.downloadedBytes },
      { name: 'tracker_qbit_ratio', help: 'qBittorrent ratio grouped by tracker host', type: 'gauge', pick: s => s.ratio },
      { name: 'tracker_qbit_shared_size_bytes', help: 'qBittorrent total torrent size grouped by tracker host', type: 'gauge', pick: s => s.totalSizeBytes },
    ];
    for (const def of qbitDefinitions) {
      lines.push(`# HELP ${def.name} ${def.help}`);
      lines.push(`# TYPE ${def.name} ${def.type}`);
      for (const stat of betaQbitStats) {
        const value = def.pick(stat);
        if (value === null) continue;
        const labels = `client="${escapeLabel(stat.clientId)}",client_name="${escapeLabel(stat.clientLabel)}",tracker_host="${escapeLabel(stat.trackerHost)}"`;
        lines.push(`${def.name}{${labels}} ${value}`);
      }
    }
    if (betaQbitLastRefresh) {
      const t = Date.parse(betaQbitLastRefresh);
      if (Number.isFinite(t)) {
        lines.push('# HELP tracker_qbit_last_refresh_timestamp_seconds Unix timestamp of last qBittorrent beta refresh');
        lines.push('# TYPE tracker_qbit_last_refresh_timestamp_seconds gauge');
        lines.push(`tracker_qbit_last_refresh_timestamp_seconds ${Math.floor(t / 1000)}`);
      }
    }
  }
  return lines.join('\n') + '\n';
}

function defaultBetaSettings(): BetaSettings {
  return {
    qbitClients: [],
    crossSeedInstances: [],
    announceMappings: [],
    accountAnnounceMappings: [],
    notificationTargets: [],
    features: {
      graphsEnabled: true,
      calendarEnabled: true,
      usenetVisible: true,
      cardWidthPct: 100,
    },
    scheduleOverrides: [],
    schedule: {
      enabled: false,
      mode: 'days',
      intervalHours: 6,
      intervalDays: 1,
      hour: 3,
      minute: 0,
      jitterMinutes: 0,
      weekdays: [],
      nextRunAt: null,
      nextNominalRunAt: null,
      lastRunAt: null,
      lastFailedTrackerIds: [],
    },
    notificationPreferences: {
      notifyError: true,
      notifySuccess: false,
      notifySuccessAfterFailure: true,
      notifyStats: false,
      notifyMp: true,
      notifyManualError: true,
      notifyManualSuccess: false,
      notifyManualStats: false,
      notifyManualMp: true,
    },
    trackerAlerts: {},
    globalAlerts: {
      ratioEnabled: false,
      ratioThreshold: 1,
      bufferEnabled: false,
      bufferThresholdGo: 100,
      sessionEnabled: false,
      sessionDays: 30,
    },
    defaults: {
      ratioEnabled: true,
      ratioThreshold: 1,
      cookieDays: 7,
      siteDownEnabled: true,
    },
  };
}

function loadBetaSettings(): BetaSettings {
  const settings = getJsonSetting(BETA_SETTINGS_KEY, defaultBetaSettings());
  return {
    ...defaultBetaSettings(),
    ...settings,
    defaults: { ...defaultBetaSettings().defaults, ...(settings.defaults ?? {}) },
    features: { ...defaultBetaSettings().features, ...(settings.features ?? {}) },
    qbitClients: Array.isArray(settings.qbitClients) ? settings.qbitClients : [],
    crossSeedInstances: Array.isArray(settings.crossSeedInstances) ? settings.crossSeedInstances.map(rawInstance => {
      const instance = rawInstance as CrossSeedInstanceConfig;
      const { clientId: _legacyClientId, ...current } = instance;
      return { ...current, clientIds: normalizeCrossSeedClientIds(instance) };
    }) : [],
    announceMappings: Array.isArray(settings.announceMappings) ? settings.announceMappings : [],
    accountAnnounceMappings: Array.isArray(settings.accountAnnounceMappings) ? settings.accountAnnounceMappings : [],
    notificationTargets: Array.isArray(settings.notificationTargets) ? settings.notificationTargets : [],
    scheduleOverrides: Array.isArray(settings.scheduleOverrides) ? settings.scheduleOverrides : [],
    schedule: { ...defaultBetaSettings().schedule, ...(settings.schedule ?? {}) },
    notificationPreferences: {
      ...defaultBetaSettings().notificationPreferences,
      ...(settings.notificationPreferences ?? {}),
    },
    trackerAlerts: (settings.trackerAlerts && typeof settings.trackerAlerts === "object") ? settings.trackerAlerts : {},
    globalAlerts: { ...defaultBetaSettings().globalAlerts, ...(settings.globalAlerts ?? {}) },
  };
}

export function sanitizeBetaSettings(settings: BetaSettings): BetaSettings {
  return {
    ...settings,
    qbitClients: settings.qbitClients.map(({ encryptedApiKey, ...client }) => ({
      ...client,
      password: encryptedApiKey || client.password ? '••••••••' : '',
    })),
    crossSeedInstances: settings.crossSeedInstances,
    announceMappings: settings.announceMappings,
    notificationTargets: settings.notificationTargets.map(target => ({
      ...target,
      urls: target.urls?.map(() => '********'),
      url: target.url ? '••••••••' : '',
      ...(target.type === 'ntfy' ? {
        ntfyTopic: target.ntfyTopic ? '••••••••' : '',
        ntfyPass: target.ntfyPass ? '••••••••' : '',
        ntfyToken: target.ntfyToken ? '••••••••' : '',
      } : {}),
    })),
  };
}

// Both the test button and persisted settings must resolve the same masked secret.
function clientAuth(client: Partial<BetaQbitClient>, previous?: BetaQbitClient) {
  const masked = client.password === '••••••••';
  const authMode = client.authMode ?? previous?.authMode ?? 'webui';
  if (!['apiKey', 'webui'].includes(authMode)) throw new QbitAuthError('qBittorrent · mode inconnu');
  const base = cleanClientBaseUrl(client.baseUrl || '');
  if (masked && (!previous || authMode !== (previous.authMode || 'webui') ||
      base !== cleanClientBaseUrl(previous.baseUrl) || (client.type === 'rutorrent') !== (previous.type === 'rutorrent')))
    throw new QbitAuthError('Saisissez à nouveau le secret après un changement de serveur ou de mode');
  if (authMode === 'apiKey') {
    if (client.type === 'rutorrent' || hydranosEndpoint(base) || !/^https?:\/\//i.test(base) || new URL(base).username || new URL(base).password)
      throw new QbitAuthError('qBittorrent · accès par clé API indisponible');
    const encryptedApiKey = masked ? previous?.encryptedApiKey : seal(normalizeApiKey(client.password));
    if (!encryptedApiKey) throw new QbitAuthError('qBittorrent · clé API manquante');
    return { authMode, encryptedApiKey, username: '', password: '' };
  }
  return { authMode, username: String(client.username || '').trim(), password: masked ? previous?.password || '' : client.password || '' };
}

export function saveBetaSettingsPayload(raw: unknown): BetaSettings {
  const current = loadBetaSettings();
  const body = (raw && typeof raw === 'object' ? raw : {}) as Partial<BetaSettings>;
  const previousClients = new Map(current.qbitClients.map(client => [client.id, client]));
  const previousTargets = new Map(current.notificationTargets.map(target => [target.id, target]));

  const qbitClients: BetaQbitClient[] = Array.isArray(body.qbitClients) ? body.qbitClients.map(rawClient => {
    const client = rawClient as Partial<BetaQbitClient>;
    const id = typeof client.id === 'string' && client.id ? client.id : crypto.randomUUID();
    const previous = previousClients.get(id);

    const type: BetaQbitClient['type'] = client.type === 'rutorrent' ? 'rutorrent' : 'qbittorrent';
    return {
      id,
      type,
      label: String(client.label || (type === 'rutorrent' ? 'ruTorrent' : 'qBittorrent')).trim().slice(0, 80),
      baseUrl: cleanClientBaseUrl(String(client.baseUrl || '')),
      ...clientAuth(client, previous),
      enabled: client.enabled !== false,
      refreshMinutes: Math.max(0, Math.min(43200, Math.floor(Number(client.refreshMinutes) || 0))),
    };
  }).filter(client => client.baseUrl) : current.qbitClients;

  const validClientIds = new Set(qbitClients.map(client => client.id));
  const crossSeedInstances: CrossSeedInstanceConfig[] = Array.isArray(body.crossSeedInstances)
    ? body.crossSeedInstances.map(rawInstance => {
      const instance = rawInstance as Partial<CrossSeedInstanceConfig>;
      const clientIds = normalizeCrossSeedClientIds(instance).filter(clientId => validClientIds.has(clientId));
      return {
        id: typeof instance.id === 'string' && instance.id ? instance.id : crypto.randomUUID(),
        provider: instance.provider === 'qui' ? 'qui' as const : 'cross-seed' as const,
        label: String(instance.label || (instance.provider === 'qui' ? 'qui' : 'cross-seed')).trim().slice(0, 80),
        baseUrl: cleanCrossSeedBaseUrl(instance.baseUrl, instance.provider === 'qui'),
        clientIds,
        markers: normalizeCrossSeedMarkers(instance.markers, instance.provider),
        enabled: instance.enabled !== false,
      };
    }).filter(instance => instance.baseUrl && instance.clientIds.length > 0)
    : current.crossSeedInstances;

  const notificationTargets: BetaNotificationTarget[] = Array.isArray(body.notificationTargets) ? body.notificationTargets.map(rawTarget => {
    const target = rawTarget as Partial<BetaNotificationTarget>;
    const id = typeof target.id === 'string' && target.id ? target.id : crypto.randomUUID();
    const previous = previousTargets.get(id);
    const url = target.url === '••••••••' ? (previous?.url ?? '') : (target.url ?? '');
    const type: BetaNotificationTarget['type'] = target.type === 'apprise' ? 'apprise' : target.type === 'mail' ? 'mail' : target.type === 'ntfy' ? 'ntfy' : 'discord';
    const base = {
      id,
      type,
      label: String(target.label || (type === 'discord' ? 'Discord' : type === 'mail' ? 'Mail' : type === 'ntfy' ? 'ntfy' : 'Apprise')).trim().slice(0, 80),
      url: String(url || '').trim(),
      urls: Array.isArray(target.urls)
        ? (target.urls.every(value => value === '********')
          ? (previous?.urls ?? [])
          : target.urls.map(value => String(value).trim()).filter(Boolean))
        : (previous?.urls ?? []),
      enabled: target.enabled !== false,
    };
    if (type === 'mail') {
      const resolveSecret = (val: string | undefined, prev: string | undefined) =>
        val === '••••••••' ? (prev ?? '') : (val ?? '');
      return {
        ...base,
        mailFrom: String(target.mailFrom || '').trim().toLowerCase(),
        mailPass: resolveSecret(target.mailPass, previous?.mailPass),
        mailTo: String(target.mailTo || '').trim().toLowerCase() || undefined,
        mailSmtp: String(target.mailSmtp || '').trim() || undefined,
        mailPort: target.mailPort ? Number(target.mailPort) : undefined,
      };
    }
    if (type === 'ntfy') {
      const resolveSecret = (val: string | undefined, prev: string | undefined) =>
        val === '••••••••' ? (prev ?? '') : (val ?? '');
      const priority = Math.round(Number(target.ntfyPriority));
      const tags = Array.isArray(target.ntfyTags)
        ? target.ntfyTags.map(tag => String(tag).trim()).filter(Boolean).slice(0, 10)
        : undefined;
      return {
        ...base,
        ntfyTopic: resolveSecret(target.ntfyTopic, previous?.ntfyTopic).trim(),
        ntfyUser: String(target.ntfyUser || '').trim() || undefined,
        ntfyPass: resolveSecret(target.ntfyPass, previous?.ntfyPass) || undefined,
        ntfyToken: resolveSecret(target.ntfyToken, previous?.ntfyToken).trim() || undefined,
        ntfyPriority: priority >= 1 && priority <= 5 ? priority : undefined,
        ntfyTags: tags,
      };
    }
    return base;
  }).filter(target => target.type === 'mail'
    ? Boolean((target as BetaNotificationTarget).mailFrom)
    : target.type === 'ntfy'
      ? Boolean(target.url && (target as BetaNotificationTarget).ntfyTopic)
      : target.url) : current.notificationTargets;

  const announceMappings: BetaAnnounceMapping[] = Array.isArray(body.announceMappings) ? body.announceMappings.map(rawMapping => {
    const mapping = rawMapping as Partial<BetaAnnounceMapping>;
    return {
      announceHost: trackerHost(mapping.announceHost),
      trackerId: String(mapping.trackerId || '').trim(),
    };
  }).filter(mapping => mapping.announceHost && mapping.announceHost !== 'unknown' && mapping.trackerId) : current.announceMappings;

  const accountAnnounceMappings: BetaAccountAnnounceMapping[] = Array.isArray(body.accountAnnounceMappings) ? body.accountAnnounceMappings.map(rawMapping => {
    const mapping = rawMapping as Partial<BetaAccountAnnounceMapping>;
    return {
      key: String(mapping.key || '').trim(),
      trackerId: String(mapping.trackerId || '').trim(),
    };
  }).filter(mapping => mapping.key && mapping.trackerId) : current.accountAnnounceMappings;

  const rawTrackerAlerts = (body.trackerAlerts && typeof body.trackerAlerts === 'object') ? body.trackerAlerts as Record<string, Partial<BetaTrackerAlert>> : current.trackerAlerts;
  const trackerAlerts: Record<string, BetaTrackerAlert> = {};
  for (const [trackerId, raw] of Object.entries(rawTrackerAlerts || {})) {
    if (!trackerId || !raw || typeof raw !== 'object') continue;
    const a = raw as Partial<BetaTrackerAlert>;
    const entry: BetaTrackerAlert = {
      notifyError: a.notifyError === true,
      notifyManualError: a.notifyManualError === true,
      notifySuccess: a.notifySuccess === true,
      notifyManualSuccess: a.notifyManualSuccess === true,
      notifyStats: a.notifyStats === true,
      notifyManualStats: a.notifyManualStats === true,
      notifyMp: a.notifyMp === true,
      notifyManualMp: a.notifyManualMp === true,
      ratioEnabled: a.ratioEnabled === true,
      ratioThreshold: Number.isFinite(Number(a.ratioThreshold)) ? Number(a.ratioThreshold) : 1,
      bufferEnabled: a.bufferEnabled === true,
      bufferThresholdGo: Number.isFinite(Number(a.bufferThresholdGo)) ? Number(a.bufferThresholdGo) : 100,
      sessionEnabled: a.sessionEnabled === true,
      sessionDays: Number.isFinite(Number(a.sessionDays)) ? Number(a.sessionDays) : 30,
    };
    // Ne conserver que les trackers ayant au moins une option active.
    const hasAny = entry.notifyError || entry.notifyManualError || entry.notifySuccess || entry.notifyManualSuccess
      || entry.notifyStats || entry.notifyManualStats || entry.notifyMp || entry.notifyManualMp
      || entry.ratioEnabled || entry.bufferEnabled || entry.sessionEnabled;
    if (hasAny) trackerAlerts[trackerId] = entry;
  }

  const defaults = {
    ...current.defaults,
    ...(body.defaults ?? {}),
    ratioThreshold: Number.isFinite(Number(body.defaults?.ratioThreshold)) ? Number(body.defaults?.ratioThreshold) : current.defaults.ratioThreshold,
    cookieDays: Number.isFinite(Number(body.defaults?.cookieDays)) ? Number(body.defaults?.cookieDays) : current.defaults.cookieDays,
    ratioEnabled: body.defaults?.ratioEnabled !== false,
    siteDownEnabled: body.defaults?.siteDownEnabled !== false,
  };

  const rawFeatures = body.features ?? current.features;
  const features = {
    graphsEnabled: rawFeatures.graphsEnabled !== false,
    calendarEnabled: rawFeatures.calendarEnabled !== false,
    usenetVisible: typeof rawFeatures.usenetVisible === 'boolean' ? rawFeatures.usenetVisible : current.features.usenetVisible,
    cardWidthPct: Math.min(160, Math.max(80, Math.round(Number(rawFeatures.cardWidthPct)) || 100)),
  };

  const rawSchedule = body.schedule ?? current.schedule;
  const mode: BetaScheduleSettings['mode'] = ['hours', 'weekdays'].includes(String(rawSchedule.mode))
    ? rawSchedule.mode as BetaScheduleSettings['mode']
    : 'days';
  const schedule: BetaScheduleSettings = {
    enabled: rawSchedule.enabled === true,
    mode,
    intervalHours: Math.min(168, Math.max(1, Number(rawSchedule.intervalHours) || 6)),
    intervalDays: Math.min(30, Math.max(1, Number(rawSchedule.intervalDays) || 1)),
    hour: Math.min(23, Math.max(0, Number(rawSchedule.hour) || 0)),
    minute: Math.min(59, Math.max(0, Number(rawSchedule.minute) || 0)),
    jitterMinutes: clampJitterMinutes(rawSchedule.jitterMinutes),
    weekdays: Array.isArray(rawSchedule.weekdays)
      ? [...new Set(rawSchedule.weekdays.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))]
      : [],
    nextRunAt: current.schedule.nextRunAt,
    nextNominalRunAt: current.schedule.nextNominalRunAt,
    lastRunAt: current.schedule.lastRunAt,
    lastFailedTrackerIds: Array.isArray(current.schedule.lastFailedTrackerIds)
      ? current.schedule.lastFailedTrackerIds
      : [],
  };
  const cadenceChanged = schedule.enabled !== current.schedule.enabled
    || schedule.mode !== current.schedule.mode
    || schedule.intervalHours !== current.schedule.intervalHours
    || schedule.intervalDays !== current.schedule.intervalDays
    || schedule.hour !== current.schedule.hour
    || schedule.minute !== current.schedule.minute
    || schedule.weekdays.join(',') !== current.schedule.weekdays.join(',');
  const jitterChanged = schedule.jitterMinutes !== current.schedule.jitterMinutes;
  if (cadenceChanged || (schedule.enabled && !schedule.nextRunAt)) {
    Object.assign(schedule, computeNextBetaScheduleRun(schedule));
  } else if (jitterChanged && schedule.enabled && current.schedule.nextRunAt) {
    const nowMs = Date.now();
    const pendingMs = Date.parse(current.schedule.nextRunAt);
    if (Number.isFinite(pendingMs) && pendingMs > nowMs) {
      const storedNominalMs = current.schedule.nextNominalRunAt ? Date.parse(current.schedule.nextNominalRunAt) : NaN;
      let nominal: Date | null = null;
      if (Number.isFinite(storedNominalMs)) {
        nominal = new Date(storedNominalMs);
      } else if (schedule.mode !== 'hours') {
        nominal = nominalScheduleTimeAtOrBefore(new Date(pendingMs), schedule.hour, schedule.minute);
      } else if (clampJitterMinutes(current.schedule.jitterMinutes) === 0) {
        nominal = new Date(pendingMs);
      }
      if (nominal) {
        schedule.nextNominalRunAt = nominal.toISOString();
        schedule.nextRunAt = applyScheduleJitter(nominal, schedule.jitterMinutes).toISOString();
      }
    }
  }
  if (!schedule.enabled) {
    schedule.nextRunAt = null;
    schedule.nextNominalRunAt = null;
  }

  const previousOverrides = new Map(current.scheduleOverrides.map(override => [override.trackerId, override]));
  const scheduleOverrides: BetaTrackerScheduleOverride[] = Array.isArray(body.scheduleOverrides)
    ? body.scheduleOverrides.map(rawOverride => {
      const override = rawOverride as Partial<BetaTrackerScheduleOverride>;
      const trackerId = String(override.trackerId || '').trim();
      const previous = previousOverrides.get(trackerId);
      const overrideMode: BetaTrackerScheduleOverride['mode'] = ['disabled', 'interval'].includes(String(override.mode))
        ? override.mode as BetaTrackerScheduleOverride['mode']
        : 'global';
      const intervalHours = [6, 12, 24, 48, 168, 504].includes(Number(override.intervalHours))
        ? Number(override.intervalHours)
        : 24;
      const changed = !previous || previous.mode !== overrideMode || previous.intervalHours !== intervalHours;
      return {
        trackerId,
        mode: overrideMode,
        intervalHours,
        nextRunAt: overrideMode === 'interval'
          ? (changed || !previous?.nextRunAt ? new Date(Date.now() + intervalHours * 3600_000).toISOString() : previous.nextRunAt)
          : null,
        lastRunAt: previous?.lastRunAt ?? null,
      };
    }).filter(override => override.trackerId && override.mode !== 'global')
    : current.scheduleOverrides;

  const rawPreferences = body.notificationPreferences ?? current.notificationPreferences;
  const notificationPreferences: BetaNotificationPreferences = {
    notifyError: rawPreferences.notifyError !== false,
    notifySuccess: rawPreferences.notifySuccess === true,
    notifySuccessAfterFailure: rawPreferences.notifySuccessAfterFailure !== false,
    notifyStats: rawPreferences.notifyStats === true,
    notifyMp: rawPreferences.notifyMp !== false,
    notifyManualError: rawPreferences.notifyManualError !== false,
    notifyManualSuccess: rawPreferences.notifyManualSuccess === true,
    notifyManualStats: rawPreferences.notifyManualStats === true,
    notifyManualMp: rawPreferences.notifyManualMp !== false,
  };

  const rawGlobal = (body.globalAlerts ?? current.globalAlerts) as Partial<BetaGlobalAlerts>;
  const globalAlerts: BetaGlobalAlerts = {
    ratioEnabled: rawGlobal.ratioEnabled === true,
    ratioThreshold: Number.isFinite(Number(rawGlobal.ratioThreshold)) ? Number(rawGlobal.ratioThreshold) : 1,
    bufferEnabled: rawGlobal.bufferEnabled === true,
    bufferThresholdGo: Number.isFinite(Number(rawGlobal.bufferThresholdGo)) ? Number(rawGlobal.bufferThresholdGo) : 100,
    sessionEnabled: rawGlobal.sessionEnabled === true,
    sessionDays: Number.isFinite(Number(rawGlobal.sessionDays)) ? Number(rawGlobal.sessionDays) : 30,
  };

  const next = { qbitClients, crossSeedInstances, announceMappings, accountAnnounceMappings, notificationTargets, features, schedule, scheduleOverrides, notificationPreferences, trackerAlerts, globalAlerts, defaults };
  for (const old of current.qbitClients) {
    if (old.type === 'rutorrent' || old.authMode === 'apiKey') continue;
    const updated = qbitClients.find(c => c.id === old.id);
    if (!updated || updated.type !== old.type || updated.authMode === 'apiKey' || updated.username !== old.username ||
        updated.password !== old.password || updated.baseUrl !== old.baseUrl) {
      const base = cleanClientBaseUrl(old.baseUrl);
      forgetQbit(hydranosEndpoint(base)?.base ?? base, old.username, old.password);
    }
  }
  setJsonSetting(BETA_SETTINGS_KEY, next);
  return next;
}

function hostDomainKey(host: string): string {
  const clean = trackerHost(host);
  if (clean === 'unknown') return clean;
  const parts = clean.split('.').filter(Boolean);
  return parts.length <= 2 ? clean : parts.slice(-2).join('.');
}

function matchTokens(value: string): string[] {
  return trackerHost(value)
    .split(/[^a-z0-9]+/i)
    .map(token => token.toLowerCase())
    .filter(token => token.length >= 3 && !['www', 'net', 'org', 'com', 'lol', 'cc'].includes(token));
}

function betaTrackerMatchScore(announceHost: string, tracker: TrackerConfig): number {
  const announce = trackerHost(announceHost);
  const base = trackerHost(tracker.baseUrl);
  if (announce === 'unknown' || base === 'unknown') return 0;
  let score = 0;
  const aliases = (tracker.announceHosts ?? []).map(trackerHost);
  if (aliases.includes(announce) || aliases.map(hostDomainKey).includes(hostDomainKey(announce))) score += 120;
  if (announce === base) score += 120;
  if (hostDomainKey(announce) === hostDomainKey(base)) score += 90;
  if (announce.includes(base) || base.includes(announce)) score += 45;
  const announceTokens = new Set(matchTokens(announce));
  const trackerTokens = new Set([
    ...matchTokens(base),
    ...String(tracker.name || '').toLowerCase().split(/[^a-z0-9]+/i).filter(token => token.length >= 3),
    ...String(tracker.id || '').toLowerCase().split(/[^a-z0-9]+/i).filter(token => token.length >= 3),
  ]);
  for (const token of announceTokens) {
    if (trackerTokens.has(token)) score += 25;
  }
  return score;
}

function betaTrackerIdForAnnounceHost(announceHost: string, trackerHosts: Map<string, string>, activeTrackers: TrackerConfig[]): string | null {
  const host = trackerHost(announceHost);
  const direct = trackerHosts.get(host) ?? trackerHosts.get(hostDomainKey(host));
  if (direct) return direct;
  const best = activeTrackers
    .map(tracker => ({ tracker, score: betaTrackerMatchScore(host, tracker) }))
    .sort((a, b) => b.score - a.score)[0];
  return best && best.score >= 45 ? best.tracker.id : null;
}

// Résout le compte (trackerId) d'un agrégat de torrents : d'abord par attribution
// manuelle de la passkey à un compte, sinon par l'heuristique host -> tracker.
function resolveTorrentTrackerId(
  item: QbitTrackerAggregate,
  trackerHosts: Map<string, string>,
  accountByKey: Map<string, string>,
  trackers: TrackerConfig[],
): string | null {
  if (item.announceKey) {
    const mapped = accountByKey.get(item.announceKey);
    if (mapped && trackers.some(tracker => tracker.id === mapped)) return mapped;
  }
  return betaTrackerIdForAnnounceHost(item.trackerHost, trackerHosts, trackers);
}

function qbitStatsWithTrackerIds(settings: BetaSettings, activeTrackers: TrackerConfig[]) {
  const trackerHosts = new Map<string, string>();
  for (const tracker of activeTrackers) {
    const host = trackerHost(tracker.baseUrl);
    trackerHosts.set(host, tracker.id);
    trackerHosts.set(hostDomainKey(host), tracker.id);
    for (const alias of tracker.announceHosts ?? []) {
      const aliasHost = trackerHost(alias);
      trackerHosts.set(aliasHost, tracker.id);
      trackerHosts.set(hostDomainKey(aliasHost), tracker.id);
    }
  }
  for (const mapping of settings.announceMappings) {
    const host = trackerHost(mapping.announceHost);
    trackerHosts.set(host, mapping.trackerId);
    trackerHosts.set(hostDomainKey(host), mapping.trackerId);
  }
  const accountByKey = new Map(settings.accountAnnounceMappings.map(mapping => [mapping.key, mapping.trackerId]));
  return betaQbitStats.map(item => ({
    ...item,
    trackerId: resolveTorrentTrackerId(item, trackerHosts, accountByKey, activeTrackers),
  }));
}

function betaClientLogName(client: BetaQbitClient): string {
  return `${client.label || client.id || 'Client BitTorrent'} (${client.type === 'rutorrent' ? 'ruTorrent/rTorrent' : 'qBittorrent'})`;
}

// Agrège le nombre de torrents en seed remonté par les clients BitTorrent, par trackerId, en
// sommant tous les clients (qBittorrent et/ou rTorrent). On collecte aussi l'ensemble des types
// de clients ayant contribue, pour l'étiquette (qBit / Rto / qBit Rto). On réutilise le même
// matching host d'annonce -> tracker que l'onglet beta (mappings manuels + heuristique).
// Retourne une map vide si aucune synchro BitTorrent n'a encore tourne (betaQbitStats en mémoire).
// lastAddedAt : date d'ajout au client du torrent le plus récent, hors torrents injectés par une
// instance cross-seed déclarée (ils ne correspondent pas à un téléchargement choisi).
export function qbitSeedingByTrackerId(trackers: TrackerConfig[], groups: QbitTrackerAggregate[]): Map<string, { count: number; types: Set<string>; lastAddedAt: string | null }> {
  const result = new Map<string, { count: number; types: Set<string>; lastAddedAt: string | null }>();
  if (groups.length === 0) return result;
  const settings = loadBetaSettings();
  const clientType = new Map(settings.qbitClients.map(client => [client.id, client.type === 'rutorrent' ? 'rutorrent' : 'qbittorrent']));
  const trackerHosts = new Map<string, string>();
  for (const tracker of trackers) {
    const host = trackerHost(tracker.baseUrl);
    trackerHosts.set(host, tracker.id);
    trackerHosts.set(hostDomainKey(host), tracker.id);
    for (const alias of tracker.announceHosts ?? []) {
      const aliasHost = trackerHost(alias);
      trackerHosts.set(aliasHost, tracker.id);
      trackerHosts.set(hostDomainKey(aliasHost), tracker.id);
    }
  }
  for (const mapping of settings.announceMappings) {
    const host = trackerHost(mapping.announceHost);
    trackerHosts.set(host, mapping.trackerId);
    trackerHosts.set(hostDomainKey(host), mapping.trackerId);
  }
  const accountByKey = new Map(settings.accountAnnounceMappings.map(mapping => [mapping.key, mapping.trackerId]));
  for (const item of groups) {
    const trackerId = resolveTorrentTrackerId(item, trackerHosts, accountByKey, trackers);
    if (!trackerId) continue;
    const entry = result.get(trackerId) ?? { count: 0, types: new Set<string>(), lastAddedAt: null };
    entry.count += item.seedingCount;
    for (const torrent of item.torrents) {
      if (!torrent.addedAt || torrent.isCrossSeed) continue;
      if (!entry.lastAddedAt || Date.parse(torrent.addedAt) > Date.parse(entry.lastAddedAt)) entry.lastAddedAt = torrent.addedAt;
    }
    const type = clientType.get(item.clientId);
    if (type) entry.types.add(type);
    result.set(trackerId, entry);
  }
  return result;
}

function betaLog(message: string): void {
  console.log(`[Beta BitTorrent] ${t(message)}`);
}

function betaWarn(message: string): void {
  console.warn(`[Beta BitTorrent] ${t(message)}`);
}

function redactedAnnounceForLog(value: string): string {
  const host = trackerHost(value);
  if (host === 'unknown') return 'unknown';
  try {
    const url = new URL(value);
    return `${url.protocol}//${host}${url.pathname ? url.pathname.replace(/\/[^/]{8,}(?=\/|$)/g, '/***') : ''}`;
  } catch {
    return host;
  }
}

function responsePreview(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return String(text || '').replace(/\s+/g, ' ').slice(0, 160);
}

function cleanClientBaseUrl(value: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    url.search = '';
    const pathname = url.pathname.replace(/\/+$/, '');
    if (/\/api\/v2$/i.test(pathname)) url.pathname = pathname.replace(/\/api\/v2$/i, '') || '/';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return raw.replace(/[#?].*$/, '').replace(/\/api\/v2\/?$/i, '').replace(/\/+$/, '');
  }
}

function unixSecondsToIso(value: unknown): string | null {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function finiteSeconds(value: unknown): number | null {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

export async function fetchQbitClient(client: BetaQbitClient): Promise<QbitTrackerAggregate[]> {
  const configured = cleanClientBaseUrl(client.baseUrl);
  const engine = hydranosEndpoint(configured);
  const baseUrl = engine?.base ?? configured;
  const crossSeedInstances = loadBetaSettings().crossSeedInstances;
  const direct = { proxy: false as const, maxRedirects: 0, validateStatus: () => true };
  const secret = client.authMode === 'apiKey' ? openSecret(client.encryptedApiKey || '') : client.password || '';
  const get = await qbitSession(baseUrl, client.username || '', secret, async (form) => {
    const result = await axios.post(baseUrl + '/api/v2/auth/login', form, {
      ...direct, timeout: 8000, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: baseUrl + '/' },
    });
    return { status: result.status, data: result.data, cookies: result.headers['set-cookie'] };
  }, client.authMode);
  const read = (path: string, params = {}, timeout = 12000) =>
    get(path, (cookie, authorization) => axios.get(baseUrl + path, {
      ...direct, timeout, params, headers: { Referer: baseUrl + '/', ...(authorization ? { Authorization: authorization } : cookie ? { Cookie: cookie } : {}) },
    }));
  try {
    const version = await read('/api/v2/app/version', {}, 6000);
    betaLog(`${betaClientLogName(client)}: app/version HTTP ${version.status}`);
  } catch (error) {
    if (error instanceof QbitAuthError) throw error;
    betaWarn(`${betaClientLogName(client)}: version WebUI indisponible`);
  }
  const response = await read('/api/v2/torrents/info', { filter: 'all' });
  if (!Array.isArray(response.data)) {
    betaWarn(`${betaClientLogName(client)}: /torrents/info réponse non attendue`);
  }
  let torrents = Array.isArray(response.data) ? response.data as Array<Record<string, unknown>> : [];
  betaLog(`${betaClientLogName(client)}: /torrents/info HTTP ${response.status}, ${torrents.length} torrent(s), type réponse ${Array.isArray(response.data) ? 'array' : typeof response.data}`);
  if (!torrents.length) {
    try {
      betaLog(`${betaClientLogName(client)}: /torrents/info vide, essai fallback /sync/maindata`);
      const syncResponse = await read('/api/v2/sync/maindata', { rid: 0 });
      const syncTorrents = (syncResponse.data as { torrents?: Record<string, Record<string, unknown>> })?.torrents;
      if (!syncTorrents || typeof syncTorrents !== 'object') {
        betaWarn(`${betaClientLogName(client)}: /sync/maindata sans objet torrents`);
      }
      torrents = syncTorrents && typeof syncTorrents === 'object'
        ? Object.entries(syncTorrents).map(([hash, torrent]) => ({ hash, ...torrent }))
        : torrents;
      betaLog(`${betaClientLogName(client)}: /sync/maindata HTTP ${syncResponse.status}, ${torrents.length} torrent(s)`);
    } catch (err: unknown) {
      if (err instanceof QbitAuthError) throw err;
      betaWarn(`${betaClientLogName(client)}: fallback /sync/maindata KO - ${err instanceof Error ? err.message : String(err)}`);
      // Keep the regular torrents/info result when sync/maindata is unavailable.
    }
  }
  const groups = new Map<string, QbitTrackerAggregate>();
  if (engine) {
    const native = await read(engine.path);
    const hashes = engineHashes(native.data);
    torrents = torrents.filter(row => hashes.has(String(row.hash).toLowerCase()));
    if (torrents.length !== hashes.size) throw Error('Incomplete Hydranos inventory');
  }
  let missingAnnounce = 0;
  let trackerDetailCalls = 0;
  let unknownSkipped = 0;
  for (const torrent of torrents) {
    let announce = String(torrent.tracker || '');
    if (!announce || trackerHost(announce) === 'unknown') {
      missingAnnounce += 1;
      const hash = String(torrent.hash || '');
      if (hash) {
        try {
          trackerDetailCalls += 1;
          const trackersResponse = await read('/api/v2/torrents/trackers', { hash }, 6000);
          const trackers = Array.isArray(trackersResponse.data) ? trackersResponse.data as Array<Record<string, unknown>> : [];
          const preferred = trackers.find(item => {
            const url = String(item.url || '');
            return /^https?:\/\//i.test(url);
          });
          announce = String(preferred?.url || trackers[0]?.url || '');
        } catch (err: unknown) {
          if (err instanceof QbitAuthError) throw err;
          betaWarn(`${betaClientLogName(client)}: trackers detail KO - ${err instanceof Error ? err.message : String(err)}`);
          // Best effort: qBittorrent peut refuser le detail trackers selon permissions/version.
        }
      }
    }
    const host = trackerHost(announce || String(torrent.magnet_uri || 'unknown'));
    if (host === 'unknown') {
      unknownSkipped += 1;
      continue;
    }
    // Groupe par hôte + passkey : deux comptes d'un même site (mêmes hôte mais
    // passkeys différentes) forment deux agrégats distincts, ventilables par compte.
    const account = announceAccountKey(announce);
    const groupKey = account.key ? `${host}|${account.key}` : host;
    const existing = groups.get(groupKey) ?? {
      clientId: client.id,
      clientLabel: client.label,
      clientBaseUrl: baseUrl,
      trackerHost: host,
      announceKey: account.key || undefined,
      announceLabel: account.label || undefined,
      torrentCount: 0,
      seedingCount: 0,
      leechingCount: 0,
      uploadedBytes: 0,
      downloadedBytes: 0,
      ratio: null,
      totalSizeBytes: 0,
      torrents: [],
    };
    const state = String(torrent.state || '');
    const category = String(torrent.category || '');
    const tags = String(torrent.tags || '').split(',').map(tag => tag.trim()).filter(Boolean);
    const up = Number(torrent.uploaded ?? torrent.uploaded_session ?? 0);
    const down = Number(torrent.downloaded ?? torrent.downloaded_session ?? 0);
    existing.torrentCount += 1;
    existing.seedingCount += state.toLowerCase().includes('up') || state.toLowerCase().includes('seed') ? 1 : 0;
    existing.leechingCount += state.toLowerCase().includes('down') || state.toLowerCase().includes('meta') ? 1 : 0;
    existing.uploadedBytes += Number.isFinite(up) ? up : 0;
    existing.downloadedBytes += Number.isFinite(down) ? down : 0;
    existing.totalSizeBytes += Number(torrent.size ?? 0) || 0;
    existing.torrents.push({
      hash: String(torrent.hash || ''),
      name: String(torrent.name || ''),
      state,
      progress: Number(torrent.progress ?? 0) || 0,
      sizeBytes: Number(torrent.size ?? 0) || 0,
      uploadedBytes: Number.isFinite(up) ? up : 0,
      downloadedBytes: Number.isFinite(down) ? down : 0,
      ratio: Number.isFinite(Number(torrent.ratio)) ? Number(torrent.ratio) : null,
      addedAt: unixSecondsToIso(torrent.added_on),
      seedTimeSeconds: finiteSeconds(torrent.seeding_time),
      category,
      tags,
      ...detectCrossSeed(crossSeedInstances, client.id, category, tags),
    });
    groups.set(groupKey, existing);
  }
  if (missingAnnounce || trackerDetailCalls || unknownSkipped) {
    betaLog(`${betaClientLogName(client)}: annonces absentes dans torrents/info ${missingAnnounce}, appels détail trackers ${trackerDetailCalls}, torrents sans hôte ${unknownSkipped}`);
  }
  for (const item of groups.values()) {
    item.ratio = item.downloadedBytes > 0
      ? item.uploadedBytes / item.downloadedBytes
      : (item.uploadedBytes > 0 ? Number.POSITIVE_INFINITY : 0);
  }
  const result = [...groups.values()].sort((a, b) => a.trackerHost.localeCompare(b.trackerHost));
  betaLog(`${betaClientLogName(client)}: ${result.reduce((sum, item) => sum + item.torrentCount, 0)} torrent(s), ${result.length} hôte(s) d'annonce${result.length ? `: ${result.map(item => `${item.trackerHost}=${item.torrentCount}`).join(', ')}` : ''}`);
  if (!result.length && torrents.length > 0) {
    betaWarn(`${betaClientLogName(client)}: ${torrents.length} torrent(s) reçus mais aucun hôte d'annonce exploitable`);
  }
  if (!torrents.length) {
    betaWarn(`${betaClientLogName(client)}: aucun torrent récupéré depuis l'API qBittorrent. Vérifier URL API, identifiants, instance cible et droits WebUI.`);
  }
  return result;
}

function xmlRpcValue(value: string): string {
  return `<value><string>${value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</string></value>`;
}

async function rtorrentRpc(client: BetaQbitClient, method: string, params: string[] = []): Promise<string> {
  const body = `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${params.map(value => `<param>${xmlRpcValue(value)}</param>`).join('')}</params></methodCall>`;
  const response = await axios.post(cleanClientBaseUrl(client.baseUrl), body, {
    timeout: 12000,
    auth: client.username || client.password ? { username: client.username ?? '', password: client.password ?? '' } : undefined,
    headers: { 'Content-Type': 'text/xml' },
    proxy: false,
  });
  return String(response.data || '');
}

function parseXmlRpcScalars(xml: string): string[] {
  const values: string[] = [];
  const re = /<(?:string|i4|i8|int|double|boolean)>([\s\S]*?)<\/(?:string|i4|i8|int|double|boolean)>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    values.push(match[1]
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .trim());
  }
  return values;
}

function xmlRpcHasFault(xml: string): boolean {
  return /<fault>/i.test(xml);
}

export async function fetchRutorrentClient(client: BetaQbitClient): Promise<QbitTrackerAggregate[]> {
  const baseUrl = cleanClientBaseUrl(client.baseUrl);
  const crossSeedInstances = loadBetaSettings().crossSeedInstances;
  betaLog(`${betaClientLogName(client)}: scan ruTorrent/rTorrent sur ${baseUrl}`);
  await rtorrentRpc(client, 'download_list', ['main']);
  const baseFields = [
    '',
    'main',
    'd.hash=',
    'd.name=',
    'd.state=',
    'd.size_bytes=',
    'd.up.total=',
    'd.down.total=',
    'd.ratio=',
    'd.complete=',
    'd.custom1=',
  ];
  let fieldCount = 11;
  let xml: string;
  try {
    xml = await rtorrentRpc(client, 'd.multicall2', [
      ...baseFields,
      // Le plugin seedingtime de ruTorrent enregistre addtime à l’insertion.
      // Sans cette valeur, la date d’ajout reste inconnue.
      'd.custom=addtime',
      'd.timestamp.finished=',
    ]);
    if (xmlRpcHasFault(xml)) throw new Error(responsePreview(xml));
  } catch (err: unknown) {
    betaWarn(`${betaClientLogName(client)}: d.multicall2 avec dates KO - ${err instanceof Error ? err.message : String(err)}; repli sans dates/seedtime`);
    fieldCount = 9;
    xml = await rtorrentRpc(client, 'd.multicall2', baseFields);
  }
  const scalars = parseXmlRpcScalars(xml);
  betaLog(`${betaClientLogName(client)}: d.multicall2 a retourne ${scalars.length} valeur(s), ${Math.floor(scalars.length / fieldCount)} torrent(s) potentiel(s)`);
  const groups = new Map<string, QbitTrackerAggregate>();
  let trackerDetailCalls = 0;
  let unknownSkipped = 0;
  for (let i = 0; i + fieldCount - 1 < scalars.length; i += fieldCount) {
    const [hash, name, stateRaw, sizeRaw, upRaw, downRaw, ratioRaw, completeRaw, labelRaw, addedRaw, finishedRaw] = scalars.slice(i, i + fieldCount);
    let announce = '';
    try {
      trackerDetailCalls += 1;
      const trackersXml = await rtorrentRpc(client, 't.multicall', [hash, '', 't.url=']);
      announce = parseXmlRpcScalars(trackersXml).find(value => /^https?:\/\//i.test(value)) || '';
      betaLog(`${betaClientLogName(client)}: ${name.slice(0, 80)} -> ${redactedAnnounceForLog(announce)}`);
    } catch (err: unknown) {
      betaWarn(`${betaClientLogName(client)}: t.multicall KO pour ${name.slice(0, 80)} - ${err instanceof Error ? err.message : String(err)}`);
      // Some ruTorrent/rTorrent setups disable tracker multicalls; keep torrent under unknown.
    }
    const host = trackerHost(announce);
    if (host === 'unknown') unknownSkipped += 1;
    const account = announceAccountKey(announce);
    const groupKey = account.key ? `${host}|${account.key}` : host;
    const up = Number(upRaw) || 0;
    const down = Number(downRaw) || 0;
    const complete = completeRaw === '1';
    const finishedSeconds = Number(finishedRaw) || 0;
    const seedTimeSeconds = complete && finishedSeconds > 0
      ? Math.max(0, Math.floor(Date.now() / 1000) - finishedSeconds)
      : null;
    const existing = groups.get(groupKey) ?? {
      clientId: client.id,
      clientLabel: client.label,
      clientBaseUrl: baseUrl,
      trackerHost: host,
      announceKey: account.key || undefined,
      announceLabel: account.label || undefined,
      torrentCount: 0,
      seedingCount: 0,
      leechingCount: 0,
      uploadedBytes: 0,
      downloadedBytes: 0,
      ratio: null,
      totalSizeBytes: 0,
      torrents: [],
    };
    existing.torrentCount += 1;
    existing.seedingCount += complete ? 1 : 0;
    existing.leechingCount += complete ? 0 : 1;
    existing.uploadedBytes += up;
    existing.downloadedBytes += down;
    existing.totalSizeBytes += Number(sizeRaw) || 0;
    existing.torrents.push({
      hash,
      name,
      state: stateRaw === '1' ? (complete ? 'seeding' : 'leeching') : 'stopped',
      progress: complete ? 1 : 0,
      sizeBytes: Number(sizeRaw) || 0,
      uploadedBytes: up,
      downloadedBytes: down,
      ratio: Number.isFinite(Number(ratioRaw)) ? Number(ratioRaw) / 1000 : null,
      addedAt: unixSecondsToIso(addedRaw),
      seedTimeSeconds,
      category: labelRaw || '',
      tags: labelRaw ? [labelRaw] : [],
      ...detectCrossSeed(crossSeedInstances, client.id, labelRaw, labelRaw ? [labelRaw] : []),
    });
    groups.set(groupKey, existing);
  }
  if (trackerDetailCalls || unknownSkipped) {
    betaLog(`${betaClientLogName(client)}: appels détail trackers ${trackerDetailCalls}, torrents sans hôte ${unknownSkipped}`);
  }
  for (const item of groups.values()) {
    item.ratio = item.downloadedBytes > 0
      ? item.uploadedBytes / item.downloadedBytes
      : (item.uploadedBytes > 0 ? Number.POSITIVE_INFINITY : 0);
  }
  const result = [...groups.values()].sort((a, b) => a.trackerHost.localeCompare(b.trackerHost));
  betaLog(`${betaClientLogName(client)}: ${result.reduce((sum, item) => sum + item.torrentCount, 0)} torrent(s), ${result.length} hôte(s) d'annonce${result.length ? `: ${result.map(item => `${item.trackerHost}=${item.torrentCount}`).join(', ')}` : ''}`);
  return result;
}

async function fetchTorrentClient(client: BetaQbitClient): Promise<QbitTrackerAggregate[]> {
  return client.type === 'rutorrent' ? fetchRutorrentClient(client) : fetchQbitClient(client);
}

async function refreshBetaQbitStats(settings = loadBetaSettings()): Promise<QbitTrackerAggregate[]> {
  const enabled = settings.qbitClients.filter(client => client.enabled);
  betaLog(`refresh demande: ${settings.qbitClients.length} client(s) configure(s), ${enabled.length} actif(s)`);
  if (!enabled.length) {
    betaWarn('aucun client BitTorrent actif dans la configuration beta');
  }
  const results: QbitTrackerAggregate[] = [];
  const errors: string[] = [];
  for (const client of enabled) {
    try {
      const clientResults = await fetchTorrentClient(client);
      results.push(...clientResults);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`${betaClientLogName(client)}: ${message}`);
      betaWarn(`${betaClientLogName(client)}: scan KO - ${message}`);
    }
  }
  if (errors.length && !results.length) {
    throw new Error(`Scan BitTorrent KO: ${errors.join(' | ')}`);
  }
  if (errors.length) {
    betaWarn(`scan partiel: ${errors.length} client(s) en erreur`);
  }
  betaQbitStats = results;
  betaQbitLastRefresh = new Date().toISOString();
  // Un scan complet remet à zéro l'échéance auto de tous les clients actifs.
  const now = Date.now();
  for (const client of enabled) qbitClientLastScan.set(client.id, now);
  const torrentCount = results.reduce((sum, item) => sum + item.torrentCount, 0);
  betaLog(`refresh terminé: ${torrentCount} torrent(s), ${results.length} hôte(s) d'annonce`);
  if (enabled.length > 0 && torrentCount === 0) {
    throw new Error('Aucun torrent récupéré depuis les clients BitTorrent actifs. Les logs [Beta BitTorrent] indiquent quel endpoint répond vide ou invalide.');
  }
  return results;
}

// Rescanne un seul client BitTorrent et fusionne son résultat dans betaQbitStats
// (remplace uniquement les agrégats de ce client). Best-effort : une erreur ne
// touche pas les données des autres clients. Utilisé par le rafraîchissement
// automatique par intervalle (voir startScheduler).
async function refreshSingleQbitClient(client: BetaQbitClient): Promise<void> {
  try {
    const clientResults = await fetchTorrentClient(client);
    betaQbitStats = betaQbitStats.filter(stat => stat.clientId !== client.id).concat(clientResults);
    betaQbitLastRefresh = new Date().toISOString();
    const torrentCount = clientResults.reduce((sum, item) => sum + item.torrentCount, 0);
    betaLog(`auto-refresh ${betaClientLogName(client)}: ${torrentCount} torrent(s), ${clientResults.length} hôte(s)`);
  } catch (err: unknown) {
    betaWarn(`auto-refresh ${betaClientLogName(client)} KO - ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function sendBetaNotification(
  target: BetaNotificationTarget,
  message: string,
  title = 'Tracker Dashboard Beta',
  allTargets: BetaNotificationTarget[] = [],
): Promise<void> {
  if (target.type === 'discord') {
    const content = `**${title}**\n${message}`.slice(0, 2000);
    await axios.post(target.url, { content }, { timeout: 8000 });
    return;
  }
  if (target.type === 'ntfy') {
    // Publication JSON sur la racine du serveur (https://docs.ntfy.sh/publish/) :
    // le titre et le corps passent en UTF-8 dans le JSON, sans encodage d'en-tête.
    if (!target.ntfyTopic) throw new Error('ntfy : aucun sujet configuré');
    const headers: Record<string, string> = {};
    if (target.ntfyToken) {
      headers.Authorization = `Bearer ${target.ntfyToken}`;
    } else if (target.ntfyUser && target.ntfyPass) {
      headers.Authorization = `Basic ${Buffer.from(`${target.ntfyUser}:${target.ntfyPass}`, 'utf8').toString('base64')}`;
    }
    await axios.post(`${target.url.replace(/\/+$/, '')}/`, {
      topic: target.ntfyTopic,
      title: title.slice(0, 250),
      message: message.slice(0, 4000),
      priority: target.ntfyPriority ?? 4,
      tags: target.ntfyTags?.length ? target.ntfyTags : ['warning'],
    }, { headers, timeout: 10_000 });
    return;
  }
  if (target.type === 'mail') {
    // Construire l'URL mailtos:// et l'envoyer via le premier canal Apprise actif.
    const appriseTarget = allTargets.find(t => t.type === 'apprise' && t.enabled && t.url);
    if (!appriseTarget) throw new Error('Type mail : aucun canal Apprise configuré pour le transport');
    const from = target.mailFrom ?? '';
    const pass = encodeURIComponent(target.mailPass ?? '');
    const domain = from.includes('@') ? from.split('@')[1] : from;
    const user = from.includes('@') ? encodeURIComponent(from) : encodeURIComponent(from);
    let mailUrl = `mailtos://${user}:${pass}@${domain}`;
    const params: string[] = [];
    if (target.mailSmtp) params.push(`smtp=${encodeURIComponent(target.mailSmtp)}`);
    if (target.mailPort) params.push(`port=${target.mailPort}`);
    if (target.mailTo && target.mailTo !== from) params.push(`to=${encodeURIComponent(target.mailTo)}`);
    if (params.length) mailUrl += `?${params.join('&')}`;
    const endpoint = `${appriseTarget.url.replace(/\/$/, '')}/notify/`;
    await axios.post(endpoint, { title, body: message, urls: mailUrl }, { timeout: 10_000 });
    return;
  }
  if (!target.urls?.length) throw new Error('Aucune URL de destination Apprise configurée');
  const endpoint = `${target.url.replace(/\/$/, '')}/notify/`;
  await axios.post(endpoint, {
    title,
    body: message,
    urls: (target.urls ?? []).join('\n'),
  }, { timeout: 10_000 });
}

export async function start(): Promise<void> {
  importLegacySettingsIfNeeded();
  importLegacyCredentialsIfNeeded();
  importLegacyTrackersIfNeeded();
  disableUncredentialedDefaultTrackersOnce();
  let trackers = normalizeTrackerConfigs();

  const app = express();
  installNewznab(app, isAuthConfigured);
  app.use(express.json());
  // Ne jamais laisser le parseur JSON refléter le contenu d'un formulaire de connexion.
  app.use(['/api/observe', '/api/settings/proxy', '/api/settings/proxy-overrides', '/api/proxy/test'], ((_err, _req, res, _next) => {
    res.status(400).json({ ok: false, error: 'invalid' });
  }) as express.ErrorRequestHandler);

  app.post('/api/observe/cross-seed/:id', (req, res, next) => {
    if (!isAuthConfigured()) return res.sendStatus(401);
    return receiveResults(req, res, next);
  });

  app.get('/login.html', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
  });

  app.get('/logo.png', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'logo.png'));
  });

  app.get('/logo-dark.png', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'logo-dark.png'));
  });

  app.get('/favicon.png', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'favicon.png'));
  });

  // Traductions : nécessaires dès la page de connexion, avant authentification.
  app.get('/i18n.js', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'i18n.js'));
  });
  app.get('/i18n/:file', (req, res, next) => {
    if (!/^[a-z]{2}\.js$/.test(req.params.file)) return next();
    res.sendFile(path.join(PUBLIC_DIR, 'i18n', req.params.file));
  });

  app.get('/api/auth/status', (req, res) => {
    res.json({
      configured: isAuthConfigured(),
      authenticated: verifySessionCookie(readCookie(req.headers.cookie, SESSION_COOKIE)),
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (isAuthConfigured()) return res.status(409).json({ ok: false, error: 'Compte déjà configuré' });
    const { username, password } = req.body as { username?: string; password?: string };
    if (!username || !password || password.length < 8) {
      return res.status(400).json({ ok: false, error: 'Utilisateur et mot de passe de 8 caractères minimum requis' });
    }
    saveAuthSettings(username, password);
    const session = createSessionCookie(username);
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${session}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600`);
    res.json({ ok: true });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body as { username?: string; password?: string };
    if (!username || !password || !verifyLogin(username, password)) {
      return res.status(401).json({ ok: false, error: 'Identifiants invalides' });
    }
    const session = createSessionCookie(username);
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${session}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600`);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });

  // ── Prometheus /metrics (token, hors session) ──────────────────────────────
  app.get(['/metrics', '/metrics/'], (req, res) => {
    const token = process.env.METRICS_TOKEN;
    const publicMetrics = String(process.env.METRICS_PUBLIC ?? '').toLowerCase() === 'true';
    if (!token && !publicMetrics) {
      res.status(503).type('text/plain').send('METRICS_TOKEN env var not set on the server');
      return;
    }
    const auth = req.headers.authorization;
    if (!publicMetrics && auth !== `Bearer ${token}`) {
      res.status(401).type('text/plain').send('Unauthorized');
      return;
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(renderPrometheusMetrics(cachedStats));
  });

  app.use((req, res, next) => {
    if (!isAuthConfigured()) {
      if (req.path.startsWith('/api/')) {
        return res.status(401).json({ ok: false, error: 'Compte admin non configuré' });
      }
      return res.redirect('/login.html');
    }
    if (verifySessionCookie(readCookie(req.headers.cookie, SESSION_COOKIE))) return next();
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ ok: false, error: 'Authentification requise' });
    }
    return res.redirect('/login.html');
  });

  app.get('/', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
  installObservability(app, async count => {
    const targets = loadBetaSettings().notificationTargets.filter(target => target.enabled);
    await Promise.allSettled(targets.map(target => sendBetaNotification(target, String(count) + " · Tracker Dashboard / Observability", "Tracker Dashboard", targets)));
  });
  app.use(express.static(PUBLIC_DIR, { index: false }));

  app.get('/api/build-info', (_req, res) => {
    const imageSource = process.env.APP_IMAGE_SOURCE?.trim() || 'local';
    res.json({
      imageSource,
      showFlareSolverrNotice: getJsonSetting('flaresolverr_smeinecke_notice_v1', false),
      legacyImage: imageSource.toLowerCase() === 'ghcr.io/aerya/tracker-dashboard',
    });
  });

  // ── Stats ──────────────────────────────────────────────────────────────────
  app.get('/api/stats', (_req, res) => {
    if (isPresentationMode()) {
      return res.json({
        stats: applyTrackerOrder(fakeStatsForPresentation()),
        lastRefresh: new Date().toISOString(),
        isRefreshing: false,
        presentationMode: true,
      });
    }
    trackers = normalizeTrackerConfigs();
    const qbitSeeding = qbitSeedingByTrackerId(trackers, betaQbitStats);
    const trackerById = new Map(trackers.map(tracker => [tracker.id, tracker]));
    const stats = applyTrackerOrder(visibleStats(trackers)).map(stat => {
      const entry = qbitSeeding.get(stat.id);
      const config = trackerById.get(stat.id);
      return {
        ...stat,
        qbitSeeding: entry ? entry.count : null,
        qbitSeedingTypes: entry ? [...entry.types] : [],
        qbitLastAddedAt: entry ? entry.lastAddedAt : null,
        // Prérequis du tracker (badges UI) : cookie de session collé / runtime navigateur.
        requiresCookie: Boolean(config?.login?.cookieOnly) && !supportsApiWithoutCookie(config),
        requiresBrowser: needsBrowser(config),
      };
    });
    res.json({ stats, lastRefresh, isRefreshing });
  });

  app.post('/api/refresh', (_req, res) => {
    trackers = normalizeTrackerConfigs();
    if (isPresentationMode()) {
      cachedStats = fakeStatsForPresentation();
      lastRefresh = new Date().toISOString();
      return res.json({ ok: true, presentationMode: true });
    }
    const settings = loadBetaSettings();
    const previousFailures = new Set(settings.schedule.lastFailedTrackerIds);
    refresh(trackers).then(results => {
      void notifyScheduledResult(settings, results, previousFailures, true);
    }).catch(err => console.error('[Manual Refresh] erreur:', err));
    res.json({ ok: true });
  });

  app.post('/api/refresh/:trackerId', async (req, res) => {
    trackers = normalizeTrackerConfigs();
    if (isPresentationMode()) {
      const stat = fakeStatsForPresentation().find(item => item.id === req.params.trackerId);
      if (!stat) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });
      return res.json({ ok: true, stat, presentationMode: true });
    }
    const tracker = trackers.find(t => t.id === req.params.trackerId && t.enabled !== false);
    if (!tracker) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });
    const settings = loadBetaSettings();
    const previousFailures = new Set(settings.schedule.lastFailedTrackerIds);
    const stat = await refreshOneTracker(tracker);
    void notifyScheduledResult(settings, [stat], previousFailures, true);
    res.json({ ok: true, stat });
  });

  app.get('/api/config', (_req, res) => {
    trackers = normalizeTrackerConfigs();
    const safe = trackers.map(({ id, name, baseUrl, enabled, dashboard, ratioless, baseId }) => ({
      id,
      name,
      baseUrl,
      enabled: enabled !== false,
      byteUnit: dashboard?.byteUnit ?? 'binary',
      bonusUnit: dashboard?.bonusUnit,
      ratioless: Boolean(ratioless),
      baseId,
    }));
    res.json({ trackers: safe, timeZone: appTimeZone() });
  });

  app.get('/api/beta/cross-seed/summary', (_req, res) => {
    trackers = normalizeTrackerConfigs();
    const settings = loadBetaSettings();
    const usage = new Map<string, Map<string, number>>();
    for (const group of qbitStatsWithTrackerIds(settings, trackers)) {
      if (!group.trackerId) continue;
      const trackerUsage = usage.get(group.trackerId) ?? new Map<string, number>();
      for (const torrent of group.torrents) {
        for (const instanceId of torrent.crossSeedInstanceIds) {
          trackerUsage.set(instanceId, (trackerUsage.get(instanceId) ?? 0) + 1);
        }
      }
      usage.set(group.trackerId, trackerUsage);
    }
    res.json({
      ok: true,
      instances: settings.crossSeedInstances,
      trackers: [...usage.entries()].map(([trackerId, instances]) => ({
        trackerId,
        instances: [...instances.entries()].map(([id, count]) => ({ id, count })),
      })),
    });
  });

  app.get('/api/beta/overview', (_req, res) => {
    trackers = normalizeTrackerConfigs();
    const settings = loadBetaSettings();
    const qbitByTracker = qbitStatsWithTrackerIds(settings, trackers);
    const cookieSummaries = listTrackerDefinitionFiles().map(definition => {
      const configured = trackers.find(tracker => tracker.id === definition.id);
      const hasCookie = hasTrackerCookie(definition.id);
      const cookieOnly = Boolean(configured?.login?.cookieOnly ?? loadEffectiveTrackerDefinition(definition.id)?.login?.cookieOnly);
      return { trackerId: definition.id, trackerName: definition.name, hasCookie, cookieOnly };
    });
    res.json({
      ok: true,
      settings: sanitizeBetaSettings(settings),
      qbitStats: qbitByTracker,
      qbitLastRefresh: betaQbitLastRefresh,
      trackerStatuses: visibleStats(trackers).map(stat => ({
        id: stat.id,
        name: stat.name,
        status: stat.status,
        stale: Boolean(stat.stale),
        loginError: stat.loginError ?? null,
        ratioless: Boolean(trackers.find(tracker => tracker.id === stat.id)?.ratioless),
        mode: stat.loginError ? 'cassé' : stat.status === 'ok'
          ? (hasTrackerCookie(stat.id) ? 'cookie-only' : 'fonctionne')
          : (stat.error?.toLowerCase().includes('captcha') || stat.error?.toLowerCase().includes('cloudflare') ? 'captcha' : 'cassé'),
        siteReachability: stat.stale?.siteReachability ?? stat.siteReachability ?? null,
      })),
      cookieSummaries,
    });
  });

  app.get('/api/dashboard/trends', (_req, res) => {
    if (isPresentationMode()) return res.json({ points: [] });
    const ids = loadRawTrackerConfigsFromDb().filter(t => t.enabled !== false && !t.ratioless).map(t => t.id);
    const points = dailyDashboardSnapshots(ids).flatMap(({ id, day, fields }) => {
      const ratio = computeRatio({ fields });
      return ratio !== null && Number.isFinite(ratio) ? [{ id, day, ratio }] : [];
    });
    res.json({ points });
  });

  app.get('/api/beta/history', (req, res) => {
    const trackerId = typeof req.query.trackerId === 'string' && req.query.trackerId ? req.query.trackerId : null;
    const limit = Number(req.query.limit ?? 500);
    res.json({ ok: true, snapshots: listStatSnapshots(trackerId, limit) });
  });

  app.get('/api/beta/settings', (_req, res) => {
    res.json({ ok: true, settings: sanitizeBetaSettings(loadBetaSettings()) });
  });

  app.post('/api/beta/settings', (req, res) => {
    try {
      const settings = saveBetaSettingsPayload(req.body);
      console.log(`[Beta BitTorrent] configuration sauvegardée: ${settings.qbitClients.length} client(s), ${settings.qbitClients.filter(client => client.enabled).length} actif(s), ${settings.crossSeedInstances.length} instance(s) cross-seed, ${settings.announceMappings.length} liaison(s) annonce`);
      res.json({ ok: true, settings: sanitizeBetaSettings(settings) });
    } catch (err: unknown) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/beta/qbit/test', async (req, res) => {
    try {
      const raw = req.body as Partial<BetaQbitClient>;
      const current = loadBetaSettings().qbitClients.find(item => item.id === raw.id);
      const client: BetaQbitClient = {
        id: raw.id || 'test',
        type: raw.type === 'rutorrent' ? 'rutorrent' : 'qbittorrent',
        label: String(raw.label || (raw.type === 'rutorrent' ? 'ruTorrent' : 'qBittorrent')).trim() || 'Client BitTorrent',
        baseUrl: cleanClientBaseUrl(String(raw.baseUrl || '')),
        ...clientAuth(raw, current),
        enabled: true,
      };
      betaLog(`test client demandé pour ${betaClientLogName(client)}`);
      const stats = await fetchTorrentClient(client);
      res.json({ ok: true, trackerCount: stats.length, torrentCount: stats.reduce((sum, item) => sum + item.torrentCount, 0) });
    } catch (err: unknown) {
      betaWarn(`test client KO - ${err instanceof Error ? err.message : String(err)}`);
      res.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/beta/cross-seed/test', async (req, res) => {
    const qui = req.body?.provider === 'qui';
    const baseUrl = cleanCrossSeedBaseUrl(req.body?.baseUrl, qui);
    const path = qui ? '/health' : '/api/ping';
    if (!baseUrl) return res.status(400).json({ ok: false, error: 'URL cross-seed invalide' });
    try {
      const response = await axios.get(`${baseUrl}${path}`, {
        maxRedirects: 0,
        maxContentLength: 65536,
        timeout: 8000,
        proxy: false,
        validateStatus: () => true,
      });
      const ok = response.status === 200 && (qui ? response.data?.status === 'ok' : String(response.data || '').trim().toUpperCase() === 'OK');
      res.status(ok ? 200 : 502).json({
        ok,
        status: response.status,
        error: ok ? undefined : `${qui ? 'qui' : 'cross-seed'} ${path} HTTP ${response.status}`,
      });
    } catch (err: unknown) {
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/beta/qbit/refresh', async (_req, res) => {
    try {
      betaLog('endpoint /api/beta/qbit/refresh appelé');
      const stats = await refreshBetaQbitStats();
      betaLog(`endpoint refresh OK: ${stats.reduce((sum, item) => sum + item.torrentCount, 0)} torrent(s), ${stats.length} hôte(s)`);
      res.json({ ok: true, stats, lastRefresh: betaQbitLastRefresh });
    } catch (err: unknown) {
      betaWarn(`endpoint refresh KO - ${err instanceof Error ? err.message : String(err)}`);
      res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/beta/notifications/test', async (req, res) => {
    const settings = loadBetaSettings();
    const id = typeof req.body?.targetId === 'string' ? req.body.targetId : '';
    const target = settings.notificationTargets.find(item => item.id === id);
    if (!target) return res.status(404).json({ ok: false, error: 'Destination introuvable' });
    try {
      await sendBetaNotification(target, t('Test Tracker Dashboard Beta : notification reçue.'), 'Tracker Dashboard Beta', settings.notificationTargets);
      res.json({ ok: true });
    } catch (err: unknown) {
      res.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/beta/trackers/:trackerId/proxy-check', async (req, res) => {
    trackers = normalizeTrackerConfigs();
    const tracker = trackers.find(item => item.id === req.params.trackerId)
      ?? loadEffectiveTrackerDefinition(req.params.trackerId);
    if (!tracker) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });
    try {
      const proxy = resolveProxyForTracker(tracker.id);
      await ensureProxyReady(tracker.id);
      const started = Date.now();
      const response = await axios.get(tracker.baseUrl, {
        ...buildProxyConfig(proxy),
        timeout: 10000,
        validateStatus: () => true,
      });
      res.json({
        ok: response.status < 500,
        status: response.status,
        ms: Date.now() - started,
        url: tracker.baseUrl,
      });
    } catch (err: unknown) {
      res.json({ ok: false, error: err instanceof Error ? err.message : String(err), url: tracker.baseUrl });
    }
  });

  app.get('/api/trackers', (_req, res) => {
    trackers = normalizeTrackerConfigs();
    res.json({ trackers });
  });

  app.get('/api/tracker-definitions', (_req, res) => {
    importLegacyTrackersIfNeeded();
    trackers = normalizeTrackerConfigs();
    const configured = new Map(trackers.map(tracker => [tracker.id, tracker]));
    const credentialSummaries = new Map(
      listTrackerCredentialSummaries().map(credential => [credential.trackerId, credential]),
    );
    const definitions = listAllTrackerSummaries()
      .map(definition => {
        const configuredTracker = configured.get(definition.id);
        // V3X a été publié initialement avec enabled=true. Certaines installations
        // conservent donc une ancienne ligne SQLite active, même après mise à jour de
        // la définition embarquée. Le menu "Ajouter un tracker > Tracker intégré"
        // se base sur CE enabled API : tant que cette ligne vaut true, V3X disparaît.
        //
        // Pour V3X, l'état "actif" n'est donc considéré réel que si le compte a
        // effectivement une authentification stockée. Sans mot de passe/cookie/TOTP,
        // il doit toujours rester disponible dans le catalogue.
        const credential = credentialSummaries.get(definition.id);
        const v3xHasStoredAuth = definition.id === 'v3x' && Boolean(
          credential?.hasPassword
          || hasTrackerCookie('v3x')
          || hasTrackerTotpSecret('v3x')
        );
        const enabled = definition.id === 'v3x' && !v3xHasStoredAuth
          ? false
          : Boolean(configuredTracker && configuredTracker.enabled !== false);

        // Prérequis affichés dans l'UI (badges) : résolus sur la config effective
        // (preset moteur appliqué), car ex. le mode browser de Gazelle vient du preset.
        const effective = configuredTracker ?? loadEffectiveTrackerDefinition(definition.id);
        return {
          ...definition,
          enabled,
          configured: Boolean(configuredTracker),
          isDefault: isDefaultTracker(definition.id),
          isCustom: !isDefaultTracker(definition.id),
          baseId: configuredTracker?.baseId ?? definition.baseId,
          requiresCookie: Boolean(effective?.login?.cookieOnly) && !supportsApiWithoutCookie(effective),
          ...(effective && supportsApiWithoutCookie(effective)
            ? { apiWithoutCookie: true, accessConfigured: hasPasswordlessAccess(effective) } : {}),
          requiresBrowser: needsBrowser(effective),
          cookieInstructions: effective?.login?.cookieInstructions,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
    const seen = getJsonSetting(TRACKER_DEFINITIONS_SEEN_KEY, { ids: [] as string[] });
    const seenIds = new Set(Array.isArray(seen.ids) ? seen.ids : []);
    res.json({
      definitions,
      newDefinitions: definitions.filter(definition => !definition.configured && !seenIds.has(definition.id)),
    });
  });

  app.post('/api/tracker-definitions/seen', (_req, res) => {
    const ids = listTrackerDefinitionFiles().map(definition => definition.id);
    setJsonSetting(TRACKER_DEFINITIONS_SEEN_KEY, { ids });
    res.json({ ok: true });
  });

  app.post('/api/settings/tracker-order', (req, res) => {
    const order = req.body?.order;
    if (!Array.isArray(order) || order.some(id => typeof id !== 'string')) {
      return res.status(400).json({ ok: false, error: 'Ordre des trackers invalide' });
    }

    const knownIds = new Set(normalizeTrackerConfigs().map(tracker => tracker.id));
    const ids = [...new Set(order)].filter(id => knownIds.has(id));
    setJsonSetting(TRACKER_ORDER_KEY, { ids });
    res.json({ ok: true, order: ids });
  });

  app.post('/api/trackers/:trackerId/enabled', (req, res) => {
    importLegacyTrackersIfNeeded();
    trackers = normalizeTrackerConfigs();
    const tracker = trackers.find(t => t.id === req.params.trackerId)
      ?? loadEffectiveTrackerDefinition(req.params.trackerId);
    if (!tracker) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });

    tracker.enabled = Boolean(req.body.enabled);
    saveTrackerConfig(tracker);
    trackers = normalizeTrackerConfigs();
    res.json({ ok: true, tracker });
  });

  // Renomme le libellé d'affichage d'un tracker (utile pour distinguer plusieurs
  // comptes : « C411 », « C411 Alex »…). Le nom n'est pas synchronise depuis l'image
  // (normalizeTrackerConfigs ne touche que login/fetch), donc il persiste.
  app.post('/api/trackers/:trackerId/name', (req, res) => {
    importLegacyTrackersIfNeeded();
    const trackerId = req.params.trackerId;
    const name = String(req.body?.name ?? '').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'Nom requis.' });
    if (name.length > 80) return res.status(400).json({ ok: false, error: 'Nom trop long (80 caractères max).' });
    const tracker = loadTrackerConfigsFromDb().find(t => t.id === trackerId)
      ?? loadEffectiveTrackerDefinition(trackerId);
    if (!tracker) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });
    saveTrackerConfig({ ...tracker, name });
    trackers = normalizeTrackerConfigs();
    res.json({ ok: true, tracker: { ...tracker, name } });
  });

  // Duplique un tracker pour gérer plusieurs comptes sur un même site. Le duplicata
  // reprend la définition technique de la source (via baseId, donc il hérite des
  // corrections de login amont) mais possède son propre id : identifiants, cookie,
  // 2FA, profil navigateur, stats, planning et notifications sont indépendants.
  app.post('/api/trackers/:trackerId/duplicate', (req, res) => {
    importLegacyTrackersIfNeeded();
    const sourceId = req.params.trackerId;
    const source = loadTrackerConfigsFromDb().find(t => t.id === sourceId)
      ?? loadEffectiveTrackerDefinition(sourceId);
    if (!source) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });

    const baseId = source.baseId ?? source.id;
    const summaries = listAllTrackerSummaries();
    const existingIds = new Set(summaries.map(summary => summary.id));
    const baseName = summaries.find(summary => summary.id === baseId)?.name ?? source.name;

    let n = 2;
    while (existingIds.has(`${baseId}-${n}`)) n += 1;
    const newId = `${baseId}-${n}`;

    const duplicate: TrackerConfig = {
      ...source,
      id: newId,
      name: `${baseName} (${n})`,
      baseId,
      enabled: true,
    };
    saveTrackerConfig(duplicate);

    // Insérer dans l'ordre d'affichage juste après la source.
    const order = getJsonSetting(TRACKER_ORDER_KEY, { ids: [] as string[] });
    const ids = (Array.isArray(order.ids) ? order.ids : []).filter(id => id !== newId);
    const at = ids.indexOf(sourceId);
    if (at >= 0) ids.splice(at + 1, 0, newId);
    else ids.push(newId);
    setJsonSetting(TRACKER_ORDER_KEY, { ids });

    trackers = normalizeTrackerConfigs();
    res.json({ ok: true, tracker: duplicate });
  });

  // Un nom saisi dans l'assistant peut produire le même identifiant qu'un compte existant.
  function guidedConflict(input: unknown, id: string): boolean {
    return (input as { createOnly?: boolean })?.createOnly === true &&
      listAllTrackerSummaries().some(tracker => tracker.id === id);
  }
  const guidedConflictMessage = 'Cet identifiant existe déjà. Choisissez un autre nom dans l’assistant.';

  app.post('/api/trackers', (req, res) => {
    try {
      const { config, error } = sanitizeTrackerConfigInput(req.body, { isNew: !isDefaultTracker(String(req.body?.id ?? '')) });
      if (!config) return res.status(400).json({ ok: false, error });

      // Interdit d'écraser une définition embarquée via ce formulaire : ses champs
      // techniques (login/fetch/curlBinary) seraient de toute façon réécrits par
      // normalizeTrackerConfigs() au prochain boot. Les trackers intégrés se gèrent
      // via « Ajouter / Configurer les actifs », pas via ce formulaire de création.
      if (isDefaultTracker(config.id)) {
        return res.status(409).json({ ok: false, error: `L'identifiant « ${config.id} » est réservé à un tracker intégré. Configure-le depuis « Configurer les actifs ».` });
      }

      if (guidedConflict(req.body, config.id)) return res.status(409).json({ ok: false, error: guidedConflictMessage });
      saveTrackerConfig(config);
      trackers = normalizeTrackerConfigs();
      res.json({ ok: true, tracker: config });
    } catch (err: unknown) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Test réel d'une définition de tracker AVANT enregistrement : on tente un
  // login + fetch complet avec la vraie mécanique (fetchTracker), sans persister
  // la config. On sauvegarde temporairement la config + identifiants pour que les
  // helpers de session/cookie/TOTP (indexes par tracker.id) fonctionnent, puis on
  // restaure l'état antérieur quoi qu'il arrive.
  app.post('/api/trackers/test', async (req, res) => {
    const body = req.body ?? {};
    const { config, error } = sanitizeTrackerConfigInput(body.config, { isNew: true });
    if (!config) return res.status(400).json({ ok: false, error });

    if (guidedConflict(body.config, config.id)) return res.status(409).json({ ok: false, error: guidedConflictMessage });
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const cookie = typeof body.cookie === 'string' ? body.cookie : '';
    const totp = typeof body.totp === 'string' ? body.totp : '';

    if (!config.login.cookieOnly && (!username || !password)) {
      return res.status(400).json({ ok: false, error: 'Utilisateur et mot de passe requis pour tester (sauf mode cookie uniquement).' });
    }
    if (config.login.cookieOnly && !cookie) {
      return res.status(400).json({ ok: false, error: 'Mode cookie uniquement : colle un cookie de session pour tester.' });
    }

    // Snapshot de l'état existant pour restauration.
    const existing = loadRawTrackerConfigsFromDb().find(t => t.id === config.id) ?? null;
    const prevCookie = getTrackerCookie(config.id);
    const prevTotp = getTrackerTotpSecret(config.id);
    const prevCreds = getTrackerCredentials(config.id);

    try {
      saveTrackerConfig({ ...config, enabled: true });
      if (cookie) setTrackerCookie(config.id, cookie);
      if (totp) setTrackerTotpSecret(config.id, totp);
      if (username && password) saveTrackerCredentials(config.id, username, password);
      invalidateSession(config.id);

      const stat = await fetchTracker(
        applyEnginePreset({ ...config, enabled: true }),
        { username, password },
        { preview: true },
      );
      const fields = stat.fields ?? {};
      if (stat.loginError) return res.json({ ok: false, error: stat.loginError });
      if (stat.status !== 'ok' || Object.keys(fields).length === 0) {
        return res.status(200).json({
          ok: false,
          error: stat.error || 'Aucune donnée extraite — vérifie les regex/chemins des champs.',
        });
      }
      res.json({ ok: true, stat: { fields, status: stat.status, byteUnit: stat.byteUnit } });
    } catch (err: unknown) {
      res.status(200).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      // Restauration de l'état antérieur (la config testée ne doit pas fuiter).
      invalidateSession(config.id);
      if (existing) saveTrackerConfig(existing);
      else deleteTrackerConfig(config.id);
      setTrackerCookie(config.id, prevCookie);
      setTrackerTotpSecret(config.id, prevTotp);
      if (prevCreds) saveTrackerCredentials(config.id, prevCreds.username, prevCreds.password);
      else deleteTrackerCredentials(config.id);
      trackers = normalizeTrackerConfigs();
    }
  });

  app.delete('/api/trackers/:trackerId', (req, res) => {
    const trackerId = req.params.trackerId;
    if (isDefaultTracker(trackerId)) {
      return res.status(403).json({ ok: false, error: 'Tracker intégré : non supprimable (utilise « Retirer » pour le désactiver).' });
    }
    const exists = loadTrackerConfigsFromDb().some(t => t.id === trackerId);
    if (!exists) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });

    const overrides = loadProxyOverrides();
    const affected = overrides.filter(o => o.type === 'wireguard' && !o.direct && o.trackers.includes(trackerId));
    for (const override of affected) override.trackers = override.trackers.filter(id => id !== trackerId);
    try {
      deleteTrackerConfig(trackerId, () => {
        setTrackerCookie(trackerId, '');
        setTrackerTotpSecret(trackerId, '');
        setTrackerApiKey(trackerId, '');
        setTrackerApiUser(trackerId, '');
        setTrackerStatSource(trackerId, 'auto');
        if (affected.length) saveProxyOverrides(overrides);
      });
    } catch (error) {
      if (error instanceof WireGuardError) return res.status(400).json({ ok: false, error: error.message });
      throw error;
    }
    invalidateSession(trackerId);
    trackers = normalizeTrackerConfigs();
    res.json({ ok: true });
  });

  // Liste des moteurs disponibles pour le mode guidé (sans les presets volumineux).
  app.get('/api/tracker-engines', (_req, res) => {
    res.json({ ok: true, engines: listEngines() });
  });

  // Renvoie le preset complet (login/fetch/dashboard…) d'un moteur donné.
  app.get('/api/tracker-engines/:engineId/preset', (req, res) => {
    const tpl = getEngineTemplate(req.params.engineId);
    if (!tpl) return res.status(404).json({ ok: false, error: 'Moteur inconnu' });
    res.json({ ok: true, engine: tpl.id, preset: tpl.preset, hint: tpl.hint, label: tpl.label });
  });

  // Détection auto du moteur depuis l'URL du site : GET HTTP d'abord, navigateur
  // en repli si le HTTP échoue ou ne suffit pas (JS/Cloudflare). Fallback déclaratif
  // côté client si on ne détecte rien. Best-effort, ne persiste rien.
  app.post('/api/tracker-engines/detect', async (req, res) => {
    const baseUrl = String(req.body?.baseUrl ?? '').trim().replace(/\/+$/, '');
    const site = (value: string) => {
      const url = URL.parse(value);
      return url && url.origin + url.pathname.replace(/\/+$/, '');
    };
    const target = site(baseUrl);
    if (!target || !/^https?:\/\//i.test(baseUrl)) {
      return res.status(400).json({ ok: false, error: 'URL invalide : commence par http:// ou https://' });
    }

    const matches = loadRawTrackerConfigsFromDb().filter(t => site(t.baseUrl) === target);
    const trackerId = matches[0]?.id ?? '__detect__';
    const proxy = resolveProxyForTracker(trackerId);
    let route;
    try {
      // L'assistant ne connaît que l'URL. Ne jamais choisir une sortie WireGuard
      // selon l'ordre des comptes. Un même profil peut être chiffré plusieurs fois.
      if (matches.length > 1) {
        const routes = new Set(matches.map(({ id }) => {
          const accountProxy = resolveProxyForTracker(id);
          return usesWireGuard(accountProxy) ? readWireGuard(accountProxy.encryptedWireguard).id : null;
        }));
        if (routes.size > 1) return res.json({
          ok: false, manualOnly: true,
          error: 'Les comptes de ce site utilisent des connexions différentes. Le site n’a pas été contacté. Choisis le moteur manuellement et vérifie le proxy global avant de tester ce nouveau compte.',
        });
      }
      await ensureProxyReady(trackerId);
      route = buildProxyConfig(proxy);
    } catch (error) {
      return res.json({ ok: false, error: error instanceof WireGuardError ? error.message : 'Proxy indisponible' });
    }

    // On tente quelques pages probables de login (là où les marqueurs sont les plus nets).
    const candidates = [`${baseUrl}/login`, `${baseUrl}/login.php`, baseUrl];
    let html = '';
    let via: 'http' | 'browser' | null = null;
    let reachable = false;

    // 1) GET HTTP rapide (UA navigateur), sur chaque candidate jusqu'à obtenir du HTML.
    for (const url of candidates) {
      try {
        const r = await axios.get(url, {
          ...route, timeout: 12_000,
          maxRedirects: 5,
          validateStatus: () => true,
          responseType: 'text',
          headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0', 'Accept': 'text/html,*/*;q=0.8' },
        });
        if (typeof r.data === 'string' && r.data.length > 0) {
          reachable = true;
          html = r.data;
          via = 'http';
          if (detectEngineFromHtml(html, baseUrl)) break; // marqueur trouvé, inutile de continuer
        }
      } catch {
        // candidate suivante
      }
    }

    let engine = detectEngineFromHtml(html, baseUrl);

    // 2) Repli navigateur si le HTTP n'a rien donné de concluant (JS/anti-bot).
    if (!engine) {
      for (const url of candidates) {
        let rendered = '';
        try {
          const current = resolveProxyForTracker(trackerId);
          if (usesWireGuard(proxy) && (!usesWireGuard(current) || proxy.encryptedWireguard !== current.encryptedWireguard)) {
            throw new WireGuardError('WireGuard · configuration modifiée, relancez la collecte');
          }
          rendered = await fetchRawHtmlWithBrowser(url, trackerId);
        } catch (error) {
          if (error instanceof WireGuardError) return res.json({ ok: false, error: error.message });
        }
        if (rendered && rendered.length > 0) {
          reachable = true;
          html = rendered;
          via = 'browser';
          engine = detectEngineFromHtml(rendered, baseUrl);
          if (engine) break;
        }
      }
    }

    res.json({
      ok: true,
      reachable,
      via,                 // 'http' | 'browser' | null
      engine,              // EngineId | null (null => fallback déclaratif côté UI)
      preset: engine ? getEngineTemplate(engine)?.preset ?? null : null,
    });
  });

  // ── Proxy settings ─────────────────────────────────────────────────────────
  app.get('/api/settings/presentation', (_req, res) => {
    res.json(getJsonSetting(PRESENTATION_MODE_KEY, { enabled: false }));
  });

  app.post('/api/settings/presentation', (req, res) => {
    const enabled = Boolean(req.body.enabled);
    setJsonSetting(PRESENTATION_MODE_KEY, { enabled });
    if (enabled) {
      cachedStats = fakeStatsForPresentation();
      lastRefresh = new Date().toISOString();
    }
    res.json({ ok: true, enabled });
  });

  // ── Ordre des tuiles (drag & drop dashboard) ───────────────────────────────
  app.get('/api/settings/tracker-order', (_req, res) => {
    res.json({ order: getJsonSetting<string[]>(TRACKER_ORDER_KEY, []) });
  });

  app.post('/api/settings/tracker-order', (req, res) => {
    const order = Array.isArray(req.body?.order)
      ? req.body.order.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    setJsonSetting(TRACKER_ORDER_KEY, order);
    res.json({ ok: true, order });
  });

  app.get('/api/schedules', (_req, res) => {
    res.json({ schedules: listTrackerSchedules() });
  });

  app.get('/api/credentials', (_req, res) => {
    trackers = normalizeTrackerConfigs();
    const credentials = new Map(listTrackerCredentialSummaries().map(c => [c.trackerId, c]));
    const configured = new Map(trackers.map(tracker => [tracker.id, tracker]));
    res.json({
      credentials: listAllTrackerSummaries()
        .map(definition => {
          const tracker = configured.get(definition.id);
          return {
            trackerId: definition.id,
            trackerName: definition.name,
            enabled: Boolean(tracker && tracker.enabled !== false),
            configured: Boolean(tracker),
            username: credentials.get(definition.id)?.username ?? '',
            hasPassword: credentials.get(definition.id)?.hasPassword ?? false,
            hasCookie: hasTrackerCookie(definition.id),
            hasTotp: hasTrackerTotpSecret(definition.id),
            hasApiKey: hasTrackerApiKey(definition.id),
            hasApiUser: hasTrackerApiUser(definition.id),
            apiNeedsUser: Boolean((tracker?.api ?? loadEffectiveTrackerDefinition(definition.id)?.api)?.requiresApiUser),
            statSource: getTrackerStatSource(definition.id),
            collectionEngine: getCollectionEngine(definition.id),
            apiSupported: Boolean(tracker?.api ?? loadEffectiveTrackerDefinition(definition.id)?.api),
            apiKeyInstructions: (tracker?.api ?? loadEffectiveTrackerDefinition(definition.id)?.api)?.keyInstructions ?? '',
            cookieOnly: Boolean(tracker?.login?.cookieOnly ?? loadEffectiveTrackerDefinition(definition.id)?.login?.cookieOnly),
            updatedAt: credentials.get(definition.id)?.updatedAt ?? null,
          };
        })
        .sort((a, b) => a.trackerName.localeCompare(b.trackerName, 'fr', { sensitivity: 'base' })),
    });
  });

  app.post('/api/credentials/:trackerId', (req, res) => {
    trackers = loadTrackerConfigsFromDb();
    const tracker = trackers.find(t => t.id === req.params.trackerId)
      ?? loadEffectiveTrackerDefinition(req.params.trackerId);
    if (!tracker) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });

    const { username, password } = req.body as { username?: string; password?: string };
    const current = getTrackerCredentials(tracker.id);
    const nextUsername = username ?? current?.username ?? '';
    const nextPassword = password === '••••••••' ? current?.password : password;

    if (!nextUsername || !nextPassword) {
      return res.status(400).json({ ok: false, error: 'Utilisateur et mot de passe requis' });
    }

    tracker.enabled = true;
    saveTrackerConfig(tracker);
    saveTrackerCredentials(tracker.id, nextUsername, nextPassword);
    invalidateSession(tracker.id);
    res.json({ ok: true });
  });

  app.delete('/api/credentials/:trackerId', (req, res) => {
    trackers = normalizeTrackerConfigs();
    const tracker = trackers.find(t => t.id === req.params.trackerId)
      ?? loadEffectiveTrackerDefinition(req.params.trackerId);
    if (!tracker) return res.status(404).json({ ok: false, error: 'Tracker introuvable' });
    deleteTrackerCredentials(tracker.id);
    invalidateSession(tracker.id);
    res.json({ ok: true });
  });

  app.get('/api/settings/proxy', (_req, res) => {
    res.json({ ...publicProxy(loadProxySettings()), wireproxyError: installationError() });
  });

  app.post('/api/settings/proxy', (req, res) => {
    try {
      const {
        enabled,
        type,
        host,
        port,
        username,
        password,
        privateKey,
        passphrase,
      } = req.body as ProxySettings;
      const current = loadProxySettings();
      const updated: ProxySettings = {
        enabled: Boolean(enabled),
        type:     type     ?? current.type,
        host:     host     ?? current.host,
        port:     port     ?? current.port,
        username: username ?? current.username,
        // Si le client renvoie les bullets, on garde l'ancien secret
        password: password === '••••••••' ? current.password : (password ?? current.password),
        privateKey: privateKey === '••••••••' ? current.privateKey : (privateKey ?? current.privateKey),
        passphrase: passphrase === '••••••••' ? current.passphrase : (passphrase ?? current.passphrase),
      };
      if (updated.type === 'wireguard') {
        if (enabled === undefined) updated.enabled = current.enabled;
        updated.encryptedWireguard = importWireGuard(req.body.wireguardConfig, current.encryptedWireguard);
        updated.host = updated.port = updated.username = updated.password = '';
        updated.privateKey = updated.passphrase = '';
      }
      saveProxySettings(updated);
      // Invalider toutes les sessions — elles reprendront avec le nouveau proxy
      invalidateAllSessions();
      console.log(`[Proxy] Config mise à jour - ${usesWireGuard(updated) ? 'WireGuard' : updated.enabled ? `${updated.type}://${updated.host}:${updated.port}` : 'désactivé'}`);
      res.json({ ok: true });
    } catch (err: unknown) {
      const error = err instanceof Error ? err.message : String(err);
      if (err instanceof WireGuardError) return res.status(400).json({ ok: false, error });
      console.error('[Proxy] Impossible de sauvegarder la config :', error);
      res.status(500).json({ ok: false, error });
    }
  });

  // ── Moteur navigateur : chromium (défaut) ou cloak (CloakBrowser furtif) ──
  app.get('/api/settings/browser-engine', (_req, res) => {
    res.json({ engine: getJsonSetting('browser_engine', 'chromium') });
  });

  // État du runtime navigateur (local embarque ou service externe) + versions.
  app.get('/api/browser-runtime/status', async (_req, res) => {
    res.json({ ok: true, status: await getBrowserRuntimeStatus() });
  });

  app.get('/api/flaresolverr/status', async (_req, res) => {
    res.json({ ok: true, status: await getFlareSolverrStatus() });
  });

  app.get('/api/trawl/status', async (_req, res) => {
    res.json({ ok: true, status: await getTrawlStatus() });
  });

  app.post('/api/settings/browser-engine', (req, res) => {
    const engine = req.body?.engine === 'cloak' ? 'cloak' : 'chromium';
    setJsonSetting('browser_engine', engine);
    // On ferme les contextes navigateur existants pour repartir sur le bon moteur.
    invalidateAllSessions();
    console.log(`[Navigateur] Moteur sélectionné : ${engine === 'cloak' ? 'CloakBrowser (furtif)' : 'Chromium'}`);
    res.json({ ok: true, engine });
  });

  // ── Fast-path curl-impersonate (lecture HTTP impersonee avant navigateur) ──
  app.get('/api/settings/fast-fetch', (_req, res) => {
    res.json({ enabled: getJsonSetting('fast_fetch', true as boolean) !== false });
  });

  app.post('/api/settings/fast-fetch', (req, res) => {
    const enabled = req.body?.enabled !== false;
    setJsonSetting('fast_fetch', enabled);
    console.log(`[Fast-path] curl-impersonate ${enabled ? 'activé' : 'désactivé'}`);
    res.json({ ok: true, enabled });
  });

  // ── Proxies par tracker (overrides) ───────────────────────────────────────
  app.get('/api/settings/proxy-overrides', (_req, res) => {
    res.json({ ok: true, overrides: loadProxyOverrides().map(publicProxy) });
  });

  app.post('/api/settings/proxy-overrides', (req, res) => {
    try {
      const incoming = req.body?.overrides;
      if (!Array.isArray(incoming)) {
        return res.status(400).json({ ok: false, error: 'Payload invalide — { overrides: [] } attendu' });
      }
      const previous = loadProxyOverrides();
      const previousById = new Map(previous.map(o => [o.id, o]));

      const validTrackerIds = new Set(normalizeTrackerConfigs().map(t => t.id));
      const seenInEnabled = new Map<string, string>(); // trackerId -> overrideLabel

      const cleaned: ProxyOverride[] = [];
      for (const raw of incoming) {
        if (!raw || typeof raw !== 'object') continue;
        const id = typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID();
        if (cleaned.some(o => o.id === id)) return res.status(400).json({ ok: false, error: 'Identifiant du proxy en double' });
        const prev = previousById.get(id);
        const passwordIn = typeof raw.password === 'string' ? raw.password : '';
        const isDirect = Boolean(raw.direct) || raw.type === 'direct';
        const isSsh = !isDirect && raw.type === 'ssh';
        const privateKeyIn = typeof raw.privateKey === 'string' ? raw.privateKey : '';
        const passphraseIn = typeof raw.passphrase === 'string' ? raw.passphrase : '';
        const override: ProxyOverride = {
          id,
          label:    typeof raw.label === 'string' ? raw.label.trim().slice(0, 64) : '',
          enabled:  Boolean(raw.enabled),
          direct:   Boolean(raw.direct) || raw.type === 'direct',
          trackers: Array.isArray(raw.trackers)
            ? Array.from(new Set(raw.trackers.filter((t: unknown): t is string => typeof t === 'string' && validTrackerIds.has(t))))
            : [],
          type:     Boolean(raw.direct) || raw.type === 'direct' ? 'direct' : (typeof raw.type === 'string' ? raw.type : 'socks5'),
          host:     Boolean(raw.direct) || raw.type === 'direct' ? '' : (typeof raw.host === 'string' ? raw.host.trim() : ''),
          port:     Boolean(raw.direct) || raw.type === 'direct' ? '' : (typeof raw.port === 'string' || typeof raw.port === 'number' ? String(raw.port).trim() : ''),
          username: typeof raw.username === 'string' ? raw.username.trim() : '',
          // Si le front renvoie les bullets, on conserve le mot de passe existant
          password: passwordIn === '••••••••' ? (prev?.password ?? '') : passwordIn,
          // Secrets SSH (idem : bullets => on garde l'existant). Vides hors mode SSH.
          privateKey: !isSsh ? '' : (privateKeyIn === '••••••••' ? (prev?.privateKey ?? '') : privateKeyIn),
          passphrase: !isSsh ? '' : (passphraseIn === '••••••••' ? (prev?.passphrase ?? '') : passphraseIn),
        };

        if (override.type === 'wireguard') {
          override.encryptedWireguard = importWireGuard(raw.wireguardConfig, prev?.encryptedWireguard);
          override.host = override.port = override.username = override.password = '';
        }

        if (override.enabled) {
          for (const tid of override.trackers) {
            const otherLabel = seenInEnabled.get(tid);
            if (otherLabel !== undefined) {
              return res.status(400).json({
                ok: false,
                error: `Le tracker "${tid}" est cible par plusieurs proxys actifs ("${otherLabel}" et "${override.label || override.id}"). Un tracker ne peut être couvert que par un seul proxy actif à la fois.`,
              });
            }
            seenInEnabled.set(tid, override.label || override.id);
          }
        }

        cleaned.push(override);
      }

      // Calcul des trackers impactes (info pour logs) : union des trackers cibles AVANT et APRÈS
      const affected = new Set<string>();
      for (const o of previous) for (const t of o.trackers) affected.add(t);
      for (const o of cleaned)  for (const t of o.trackers) affected.add(t);

      saveProxyOverrides(cleaned);
      // invalidateAllSessions ferme aussi tous les contextes Playwright -
      // pas besoin de fermer individuellement les overrides
      invalidateAllSessions();
      console.log(`[Proxy] Overrides sauves (${cleaned.length}) — sessions invalidées (${affected.size} tracker(s) impactes)`);
      res.json({ ok: true, count: cleaned.length });
    } catch (err: unknown) {
      const error = err instanceof Error ? err.message : String(err);
      if (err instanceof WireGuardError) return res.status(400).json({ ok: false, error });
      console.error('[Proxy] Sauvegarde overrides KO :', error);
      res.status(500).json({ ok: false, error });
    }
  });

  // ── Cookie de session manuel (sites à CAPTCHA / Cloudflare Turnstile) ──────
  app.post('/api/trackers/:trackerId/cookie', async (req, res) => {
    const id = req.params.trackerId;
    if (!new Set(listAllTrackerSummaries().map(t => t.id)).has(id)) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie : '';
    setTrackerCookie(id, cookie);
    // Un nouveau cookie collé remplace la valeur stockée. On purge aussi le profil
    // navigateur persistant pour éviter de conserver d'anciens cookies non présents
    // dans le nouveau collage.
    await resetBrowserProfile(id);
    invalidateSession(id);
    console.log(`[Cookies] ${id} : cookie de session ${cookie.trim() ? 'enregistre' : 'efface'}`);
    res.json({ ok: true, hasCookie: hasTrackerCookie(id) });
  });

  // ── Secret TOTP (2FA) par tracker ─────────────────────────────────────────
  app.post('/api/trackers/:trackerId/totp', (req, res) => {
    const id = req.params.trackerId;
    if (!new Set(listAllTrackerSummaries().map(t => t.id)).has(id)) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    const secret = typeof req.body?.secret === 'string' ? req.body.secret : '';
    setTrackerTotpSecret(id, secret);
    invalidateSession(id);
    console.log(`[TOTP] ${id} : secret 2FA ${secret.trim() ? 'enregistre' : 'efface'}`);
    res.json({ ok: true, hasTotp: hasTrackerTotpSecret(id) });
  });

  // ── Clé API par tracker (lecture des stats via l'API officielle) ──────────
  app.post('/api/trackers/:trackerId/apikey', (req, res) => {
    const id = req.params.trackerId;
    if (!new Set(listAllTrackerSummaries().map(t => t.id)).has(id)) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const user = typeof req.body?.user === 'string' ? req.body.user.trim() : '';
    // Les deux champs vides = effacement. Sinon, un champ vide laisse la valeur en place
    // (permet de changer la clé sans ressaisir l'identifiant, et inversement).
    if (!key && !user) {
      setTrackerApiKey(id, '');
      setTrackerApiUser(id, '');
    } else {
      if (key) setTrackerApiKey(id, key);
      if (user) setTrackerApiUser(id, user);
    }
    console.log(`[API] ${id} : ${!key && !user ? 'identifiants API effaces' : `${key ? 'cle' : ''}${key && user ? ' + ' : ''}${user ? 'identifiant' : ''} API enregistre(s)`}`);
    res.json({ ok: true, hasApiKey: hasTrackerApiKey(id), hasApiUser: hasTrackerApiUser(id) });
  });

  app.get('/api/collection-metrics', (req, res) => {
    const id = req.query.trackerId;
    if (id !== undefined && (typeof id !== 'string' || !listAllTrackerSummaries().some(t => t.id === id))) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    res.json({ ok: true, metrics: collectionMetrics(id) });
  });

  app.post('/api/trackers/:trackerId/collection-engine', (req, res) => {
    const id = req.params.trackerId;
    if (!listAllTrackerSummaries().some(t => t.id === id)) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    const engine = req.body?.engine;
    if (!isEngineChoice(engine)) return res.status(400).json({ ok: false, error: 'Moteur de collecte inconnu' });
    setCollectionEngine(id, engine);
    const tracker = loadTrackerConfigsFromDb().find(t => t.id === id) ?? loadEffectiveTrackerDefinition(id);
    res.json({ ok: true, engine, requiresBrowser: needsBrowser(tracker) });
  });

  // Source des stats par tracker : 'auto' (réglage global), 'api' ou 'scrape'.
  app.post('/api/trackers/:trackerId/stat-source', (req, res) => {
    const id = req.params.trackerId;
    if (!new Set(listAllTrackerSummaries().map(t => t.id)).has(id)) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    const raw = req.body?.source;
    const source = raw === 'api' || raw === 'scrape' ? raw : 'auto';
    setTrackerStatSource(id, source);
    console.log(`[API] ${id} : source des stats = ${source}`);
    const tracker = loadTrackerConfigsFromDb().find(t => t.id === id) ?? loadEffectiveTrackerDefinition(id);
    res.json({
      ok: true, statSource: source,
      ...(tracker && supportsApiWithoutCookie(tracker) ? { accessConfigured: hasPasswordlessAccess(tracker) } : {}),
    });
  });

  // Langue des journaux et notifications : suit le choix fait dans l'interface.
  app.get('/api/settings/language', (_req, res) => {
    res.json({ language: serverLanguage(), stored: getJsonSetting<string | null>('ui_language', null) !== null });
  });

  app.post('/api/settings/language', (req, res) => {
    const language = typeof req.body?.language === 'string' ? req.body.language : '';
    if (!setServerLanguage(language)) return res.status(400).json({ ok: false, error: 'Langue non prise en charge' });
    setJsonSetting('ui_language', language);
    res.json({ ok: true, language });
  });

  // Réglage global : préférer l'API quand elle est disponible (clé enregistrée).
  app.get('/api/settings/api-preferred', (_req, res) => {
    res.json({ enabled: isApiPreferred() });
  });

  app.post('/api/settings/api-preferred', (req, res) => {
    const enabled = req.body?.enabled !== false;
    setApiPreferred(enabled);
    console.log(`[API] Préférence globale : ${enabled ? 'API quand disponible' : 'scraping'}`);
    res.json({ ok: true, enabled });
  });

  // ── Reset du profil navigateur d'un tracker ───────────────────────────────
  app.post('/api/trackers/:trackerId/reset-profile', async (req, res) => {
    const id = req.params.trackerId;
    if (!new Set(listTrackerDefinitionFiles().map(t => t.id)).has(id)) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    try {
      await resetBrowserProfile(id);
      invalidateSession(id); // reset aussi la session HTTP en mémoire
      console.log(`[Profil] Profil navigateur de ${id} réinitialisé`);
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Logos trackers (favicon en cache + logos manuels) ─────────────────────
  app.get('/api/tracker-logo/:id', (req, res) => {
    // Un duplicata (id ex. c411-2) n'a pas de logo propre : on retombe sur celui
    // de son tracker source (baseId).
    let file = resolveLogoPath(req.params.id);
    if (!file) {
      const baseId = loadTrackerConfigsFromDb().find(t => t.id === req.params.id)?.baseId;
      if (baseId) file = resolveLogoPath(baseId);
    }
    if (!file) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(file);
  });

  app.get('/api/tracker-logos', (_req, res) => {
    res.json({ ok: true, missing: listTrackersWithoutLogo(listAllTrackerSummaries()) });
  });

  app.post('/api/tracker-logos/refresh', async (_req, res) => {
    try {
      const results = await refreshAllLogos(listAllTrackerSummaries(), true);
      res.json({ ok: true, results, missing: results.filter(r => !r.ok) });
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Incidents trackers (flag manuel) ──────────────────────────────────────
  app.get('/api/incidents', (_req, res) => {
    res.json({ ok: true, incidents: loadIncidents() });
  });

  app.post('/api/incidents/:trackerId', (req, res) => {
    const trackerId = req.params.trackerId;
    const validIds = new Set(normalizeTrackerConfigs().map(t => t.id));
    if (!validIds.has(trackerId)) {
      return res.status(404).json({ ok: false, error: 'Tracker inconnu' });
    }
    const acknowledged = Boolean(req.body?.acknowledged);
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const incident = setIncident(trackerId, acknowledged, note);
    // Nouvel incident marqué -> on repart d'un compteur de OK vierge (2 OK requis)
    incidentOkStreaks.delete(trackerId);
    if (acknowledged) retryStates.delete(trackerId);
    // Re-annoter le cache pour que /api/stats reflète immédiatement le changement
    const cached = cachedStats.find(s => s.id === trackerId);
    if (cached) upsertCachedStat({ ...cached, incident: undefined });
    res.json({ ok: true, incident });
  });

  app.delete('/api/incidents/:trackerId', (req, res) => {
    clearIncident(req.params.trackerId);
    incidentOkStreaks.delete(req.params.trackerId);
    const cached = cachedStats.find(s => s.id === req.params.trackerId);
    if (cached) upsertCachedStat({ ...cached, incident: undefined });
    res.json({ ok: true });
  });

  app.post('/api/proxy/test', async (req, res) => {
    const { type = 'socks5', host, port, username, password, privateKey, passphrase } = req.body ?? {};
    if (type === 'wireguard') {
      const { overrideId, wireguardConfig } = req.body;
      const saved = overrideId === undefined ? loadProxySettings() : loadProxyOverrides().find(o => o.id === overrideId);
      try {
        const profile = wireguardConfig === undefined || wireguardConfig === ''
          ? readWireGuard(saved?.encryptedWireguard) : parseWireGuard(wireguardConfig);
        const ip = await testWireproxy(profile, async ({ agent }) => {
          const endpoint = profile.ipv6Only ? 'https://api6.ipify.org?format=json' : 'https://api.ipify.org?format=json';
          const result = await axios.get(endpoint, {
            httpsAgent: agent, httpAgent: agent, proxy: false, timeout: 8000, signal: AbortSignal.timeout(9000),
            maxRedirects: 0, maxContentLength: 1024,
          });
          if (typeof result.data?.ip !== 'string' || !isIP(result.data.ip)) throw Error();
          return result.data.ip;
        });
        return res.json({ ok: true, ip });
      } catch (error) {
        return res.json({ ok: false, error: error instanceof WireGuardError ? error.message :
          'Wireproxy · IP de sortie inaccessible, vérifiez le pair, le DNS et les routes' });
      }
    }
    if (!host || !port) return res.status(400).json({ ok: false, error: 'Hôte et port requis' });

    const current = loadProxySettings();
    const effective: ProxySettings = {
      enabled: true, type, host, port, username,
      password: password === '••••••••' ? current.password : (password ?? ''),
      privateKey: privateKey === '••••••••' ? current.privateKey : (privateKey ?? ''),
      passphrase: passphrase === '••••••••' ? current.passphrase : (passphrase ?? ''),
    };
    // Proxy SSH : établir le tunnel avant de construire l'agent SOCKS local.
    if (type === 'ssh') {
      const ssh = toSshConfig(effective);
      if (!ssh) return res.json({ ok: false, error: 'Config SSH invalide (hôte/port/utilisateur requis)' });
      try {
        await ensureSshSocks(ssh);
      } catch (err: unknown) {
        return res.json({ ok: false, error: `Tunnel SSH: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
    const cfg = buildProxyConfig(effective);

    try {
      const r = await axios.get<{ ip: string }>('https://api.ipify.org?format=json', {
        ...cfg, timeout: 8000,
      });
      res.json({ ok: true, ip: r.data.ip });
    } catch (err: unknown) {
      res.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  const port = parseInt(process.env.PORT ?? '3000', 10);
  logProxyStatus();
  app.listen(port, () => console.log(startupBanner(port)));

  // Au démarrage : on sert d'abord les dernières stats en base. On ne re-scrape que
  // les trackers dont la dernière donnée OK a plus de BOOT_FRESH_HOURS (défaut 24h),
  // ou qui n'en ont pas. Évite de relancer 20 navigateurs à chaque restart/MaJ.
  const staleTrackers = hydrateFromSnapshots(trackers);
  const servedFromCache = trackers.filter(t => t.enabled !== false).length - staleTrackers.length;
  if (staleTrackers.length === 0) {
    console.log(`Boot: ${servedFromCache} tracker(s) servis depuis la base (< ${BOOT_FRESH_HOURS}h), aucun scraping au démarrage`);
  } else {
    console.log(`Boot: ${servedFromCache} tracker(s) servis depuis la base, ${staleTrackers.length} obsolète(s)/absent(s) à rafraîchir`);
    const browserTrackers: TrackerConfig[] = [];
    const otherTrackers: TrackerConfig[] = [];
    for (const tracker of staleTrackers) {
      (needsBrowser(tracker) ? browserTrackers : otherTrackers).push(tracker);
    }
    if (otherTrackers.length > 0) await refresh(otherTrackers);
    if (browserTrackers.length > 0) {
      console.log(`Boot: attente du runtime navigateur pour ${browserTrackers.length} tracker(s) (maximum ${BROWSER_RUNTIME_BOOT_WAIT_MS} ms)`);
      const runtimeReady = await waitForBrowserRuntimeAtBoot();
      if (runtimeReady) {
        console.log('Boot: runtime navigateur disponible, rafraîchissement des trackers navigateur');
      } else {
        console.warn('Boot: runtime navigateur toujours indisponible après le délai, tentative de rafraîchissement maintenue');
      }
      await refresh(browserTrackers);
    }
  }

  // Récupération des logos au démarrage (non bloquant). NON forcé : on ne télécharge
  // que les favicons manquants -> boot léger même avec beaucoup de trackers. Le bouton
  // "Rafraîchir les logos" permet un refetch forcé à la demande. On laisse un petit
  // délai pour ne pas concurrencer le refresh des stats au tout début.
  setTimeout(() => {
    refreshAllLogos(listAllTrackerSummaries(), false)
      .then(results => {
        const missing = results.filter(r => !r.ok).map(r => r.id);
        if (missing.length > 0) {
          console.log(`[Logos] Sans favicon auto (déposer un fichier dans config/logos/<id>.png) : ${missing.join(', ')}`);
        }
      })
      .catch(() => { /* best-effort */ });
  }, 30_000);

  // Synchro automatique des clients BitTorrent (beta) au démarrage. betaQbitStats étant
  // en mémoire, la liste est vide à chaque restart tant qu'aucune synchro manuelle n'a
  // tourne. On la repeuple automatiquement, sans bloquer le boot et en best-effort. Petit
  // délai pour ne pas concurrencer le refresh des stats trackers au tout début.
  setTimeout(() => {
    const enabledClients = loadBetaSettings().qbitClients.filter(client => client.enabled);
    if (enabledClients.length === 0) {
      return;
    }
    betaLog(`synchro automatique au démarrage: ${enabledClients.length} client(s) actif(s)`);
    refreshBetaQbitStats()
      .then(stats => {
        const torrentCount = stats.reduce((sum, item) => sum + item.torrentCount, 0);
        betaLog(`synchro automatique terminée: ${torrentCount} torrent(s), ${stats.length} hôte(s)`);
      })
      .catch(err => betaWarn(`synchro automatique au démarrage KO - ${err instanceof Error ? err.message : String(err)}`));
  }, 15_000);

  startScheduler();
}
