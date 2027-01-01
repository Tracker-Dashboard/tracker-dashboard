import axios, {
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import fs from 'fs';
import path from 'path';
import { CookieJar } from 'tough-cookie';
import * as cheerio from 'cheerio';
import {
  type TrackerConfig,
  type TrackerStats,
  type FieldExtractor,
  type Credentials,
  type LoginConfig,
  type ExtraFetchConfig,
  extraFetchList,
} from './types.js';
import { buildProxyConfig, getProxyConfig, ensureProxyReady, resolveProxyForTracker, usesWireGuard, withTrackerProxy } from './proxy.js';
import { WireGuardError } from './wireguard.js';
import { closeAllSshTunnels } from './sshTunnel.js';
import { curlImpersonateGet, CurlSession, fastFetchEnabled } from './curlImpersonate.js';
import { buildCookieHeader } from './cookies.js';
import {
  effectiveStatSource, hasPasswordlessAccess, supportsApiWithoutCookie, hasTrackerCookie,
  getTrackerApiKey, getTrackerApiUser, getTrackerTotpSecret, loadTrackerConfigsFromDb,
  saveTrackerConfig, trackerInstanceGuard,
} from './db.js';
import { generateTotp } from './totp.js';
import { selectUserAgent } from './userAgent.js';
import { closeBrowserSession, closeBrowserSessions, fetchWithBrowser } from './browserBackend.js';
import { BrowserChallengeError } from './browserRuntimeApi.js';
import { fetchWithSolver } from './flareSolverr.js';
import { type CollectionOptions, getCollectionEngine, measureEngine } from './collectionEngines.js';

// ─── Transforms ──────────────────────────────────────────────────────────────

/**
 * Normalise une chaîne numérique scrapée en notation JS (« 1234.56 »).
 * Gère « 1,011.86 » (US), « 1.011,86 » (EU), « 1 011,86 » (FR), « 1,5 » et « 1,234,567 ».
 * Si les deux séparateurs sont présents, le dernier est la décimale.
 * Un séparateur unique et isolé (« 1,5 » / « 1.5 ») reste traité comme décimal.
 */
export function normalizeNumberString(input: unknown): string {
  let s = String(input).replace(/[\s\u202f\u00a0]/g, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    s = s.split(thou).join('').replace(dec, '.');
  } else if (lastComma !== -1) {
    s = s.split(',').length > 2 ? s.split(',').join('') : s.replace(',', '.');
  } else if (lastDot !== -1 && s.split('.').length > 2) {
    s = s.split('.').join('');
  }
  return s;
}

function parseBytes(raw: unknown, binary = false): number {
  if (typeof raw === 'number') return raw;
  // Normaliser les espaces insécables encodes en entités HTML (&nbsp; &#160; &#xa0;)
  // et le caractère   -> espace, sinon le nombre et l'unité restent collés.
  const s = String(raw)
    .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ')
    .replace(/\u00a0/g, ' ')
    .trim();
  const m = s.match(/([\d\s.,\u202f]+)\s*([KMGTPE](?:i?B|io|o)|B|o)/i);
  if (!m) return parseFloat(normalizeNumberString(s)) || 0;
  const n = parseFloat(normalizeNumberString(m[1]));
  const u = m[2].toUpperCase();
  const map: Record<string, number> = {
    B: 1,
    O: 1,
    KB: 1e3,   MB: 1e6,   GB: 1e9,   TB: 1e12,
    KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4,
    KO: 1e3,   MO: 1e6,   GO: 1e9,   TO: 1e12,
    KIO: 1024, MIO: 1024 ** 2, GIO: 1024 ** 3, TIO: 1024 ** 4,
  };
  const exponent = 'KMGTPE'.indexOf(u[0]) + 1;
  const multiplier = binary && exponent > 0 ? 1024 ** exponent : (map[u] ?? 1);
  return Math.round(n * multiplier);
}

/**
 * Déduit l'unité d'affichage (decimal/binary) d'une chaîne d'octets scrapée.
 * « 10 GB » -> 'decimal' (puissances de 1000), « 10 GiB »/« 10 Gio » -> 'binary'
 * (puissances de 1024). Renvoie null si pas d'unité reconnaissable (nombre nu,
 * « B »/« o » seuls qui sont ambigus). Suit ainsi la convention réelle du site.
 */
function detectByteUnitFromString(raw: unknown): 'decimal' | 'binary' | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').replace(/ /g, ' ');
  const m = s.match(/[\d][\s.,\u202f]*\s*([KMGTPE])(i)?(?:B|o)/i);
  if (!m) return null;
  return m[2] ? 'binary' : 'decimal'; // présence du "i" (KiB/Gio) = binaire
}

function detectExtractorByteUnit(raw: unknown, transform?: FieldExtractor['transform']): 'decimal' | 'binary' | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (transform === 'bytesBinary') return 'binary';
  return transform === 'bytes' ? detectByteUnitFromString(raw) : null;
}

function hasBinaryByteValue(values: Record<string, string | number>, fields: Record<string, FieldExtractor>): boolean {
  return Object.entries(fields).some(([field, extractor]) => extractor.transform === 'bytesBinary'
    && values[field] !== undefined && values[field] !== '');
}

/**
 * Persiste l'unité détectée dans la config du tracker, UNIQUEMENT si elle a changé.
 * Indispensable pour que les stats servies depuis un snapshot (démarrage à froid,
 * entre deux refresh) affichent la bonne unité — la fonction de snapshot lit
 * tracker.dashboard.byteUnit, pas la valeur live. Écriture rare (seulement au
 * changement), donc pas d'amplification d'écriture. Ne touche jamais aux autres
 * champs : on relit la config courante en base et on ne modifie que byteUnit.
 */
function maybePersistByteUnit(tracker: TrackerConfig, unit: 'decimal' | 'binary'): void {
  if (tracker.dashboard?.byteUnit === unit) return; // déjà à jour en mémoire
  try {
    const current = loadTrackerConfigsFromDb().find(t => t.id === tracker.id);
    if (!current) return; // tracker pas (encore) en base : rien à persister
    if (current.dashboard?.byteUnit === unit) {
      tracker.dashboard = { ...(tracker.dashboard ?? {}), byteUnit: unit };
      return;
    }
    const updated: TrackerConfig = {
      ...current,
      dashboard: { ...(current.dashboard ?? {}), byteUnit: unit },
    };
    saveTrackerConfig(updated);
    // Refléter aussi en mémoire pour les lectures suivantes du même cycle.
    tracker.dashboard = { ...(tracker.dashboard ?? {}), byteUnit: unit };
    console.log(`  [${tracker.name}] Unité d'affichage alignée sur le site : ${unit === 'decimal' ? 'GB (décimal)' : 'GiB (binaire)'}`);
  } catch {
    // best-effort : un échec de persistance ne doit jamais casser le refresh
  }
}

// « 1,204 » ou « 1 204 » valent 1204, pas 1. Seul un entier groupé par trois chiffres
// est concerné : « 12,5 » garde sa lecture historique (12).
const GROUPED_INTEGER = /^\s*\d{1,3}(?:(?:[,\s  ]|&nbsp;|&#160;|&#xa0;)\d{3})+\s*$/i;
function stripThousandsSeparators(value: string): string {
  return GROUPED_INTEGER.test(value) ? value.replace(/[,\s  ]|&nbsp;|&#160;|&#xa0;/gi, '') : value;
}

function applyTransform(raw: unknown, tf?: string): string | number {
  if (raw === undefined || raw === null || raw === '') return '';
  switch (tf) {
    case 'bytes':   return parseBytes(raw);
    case 'bytesBinary': return parseBytes(raw, true);
    case 'number': {
      const s = String(raw).trim();
      if (/^(infinite|infinity|inf|∞)$/i.test(s)) return '∞';
      return parseFloat(normalizeNumberString(s)) || 0;
    }
    case 'integer': return parseInt(stripThousandsSeparators(String(raw)), 10) || 0;
    default:        return String(raw);
  }
}

function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce((acc: unknown, key) => {
    if (acc == null) return undefined;
    const arr = key.match(/^(.+)\[(\d+)\]$/);
    if (arr) return (acc as Record<string, unknown[]>)[arr[1]]?.[parseInt(arr[2])];
    return (acc as Record<string, unknown>)[key];
  }, obj);
}

function extractJson(
  json: unknown,
  fields: Record<string, FieldExtractor>,
): { values: Record<string, string | number>; byteUnit: 'decimal' | 'binary' | null } {
  const out: Record<string, string | number> = {};
  let byteUnit: 'decimal' | 'binary' | null = null;
  for (const [name, ext] of Object.entries(fields)) {
    if (!ext.path && !ext.sumPaths?.length) continue;
    let raw: unknown;
    if (ext.sumPaths?.length) {
      const parts = ext.sumPaths.map(p => Number(getPath(json, p))).filter(n => Number.isFinite(n));
      raw = parts.length ? parts.reduce((a, b) => a + b, 0) : undefined;
    } else {
      raw = getPath(json, ext.path as string);
    }
    out[name] = applyTransform(raw, ext.transform);
    if (!byteUnit || ext.transform === 'bytesBinary') byteUnit = detectExtractorByteUnit(raw, ext.transform) ?? byteUnit;
  }
  return { values: out, byteUnit };
}

function extractHtml(
  html: string,
  fields: Record<string, FieldExtractor>,
): { values: Record<string, string | number>; byteUnit: 'decimal' | 'binary' | null } {
  const out: Record<string, string | number> = {};
  let byteUnit: 'decimal' | 'binary' | null = null;
  for (const [name, ext] of Object.entries(fields)) {
    if (!ext.regex) continue;
    if (ext.count) {
      out[name] = applyTransform(String(html.match(new RegExp(ext.regex, 'gs'))?.length ?? 0), ext.transform ?? 'integer');
      continue;
    }
    const match = new RegExp(ext.regex, 's').exec(html);
    const rawValue = match?.groups?.['value'] ?? match?.[1];
    // Groupe optionnel (?<unit>...) : pour les sites qui écrivent la valeur et son unité
    // dans deux balises distinctes (ex. TR4KER : <span>1.64</span><span>TB</span>).
    const rawUnit = match?.groups?.['unit'];
    const val   = rawValue && rawUnit ? `${rawValue} ${rawUnit}` : rawValue;
    out[name]   = applyTransform(val, ext.transform);
    if (!byteUnit || ext.transform === 'bytesBinary') byteUnit = detectExtractorByteUnit(val, ext.transform) ?? byteUnit;
  }
  return { values: out, byteUnit };
}


/**
 * Résultat d'une requête secondaire (extraFetch) : le premier couple champ/valeur
 * extrait (le champ principal `field` s'il est trouvé) et, le cas échéant, les autres
 * champs de `extraFields` extraits de la même réponse.
 */
export interface ExtraFieldResult {
  field: string;
  value: string | number;
  extras?: Record<string, string | number>;
  /** Unité imposée par un extracteur bytesBinary effectivement renseigné. */
  byteUnit?: 'binary';
}

/** Écrit dans `target` le champ principal et les champs supplémentaires d'un extraFetch. */
function applyExtraFieldResult(
  target: Record<string, string | number>,
  extra: ExtraFieldResult,
): void {
  target[extra.field] = extra.value;
  if (extra.extras) Object.assign(target, extra.extras);
}

/** Extrait la valeur d'une réponse extraFetch, quel que soit son transport. */
export function extractExtraFieldResponse(
  ef: ExtraFetchConfig,
  body: string,
): ExtraFieldResult | null {
  const extractors: Record<string, FieldExtractor> = {
    [ef.field]: { path: ef.path, regex: ef.regex, transform: ef.transform, count: ef.count },
    ...(ef.extraFields ?? {}),
  };
  const responseType = ef.responseType ?? (ef.path ? 'json' : 'html');
  let out: { values: Record<string, string | number>; byteUnit: 'decimal' | 'binary' | null };
  if (responseType === 'json') {
    let json: unknown;
    try { json = JSON.parse(body); } catch { return null; }
    out = extractJson(json, extractors);
  } else {
    out = extractHtml(body, extractors);
  }
  const found = Object.entries(out.values)
    .filter(([, value]) => value !== undefined && value !== '');
  if (found.length === 0) return null;
  const [[field, value], ...rest] = found;
  const unit = hasBinaryByteValue(out.values, extractors) ? { byteUnit: 'binary' as const } : {};
  return rest.length > 0
    ? { field, value, extras: Object.fromEntries(rest), ...unit }
    : { field, value, ...unit };
}

function extractAuthenticatedExtraFieldResponse(
  tracker: TrackerConfig,
  ef: ExtraFetchConfig,
  body: string,
): ExtraFieldResult | null {
  if (hasFailurePattern(body, tracker.login?.failurePatterns) || isAntiBotPage(body) || isAnubisChallenge(body)) return null;
  return extractExtraFieldResponse(ef, body);
}

function hasExtractedValues(fields: Record<string, string | number>): boolean {
  return Object.values(fields).some(value => (
    value !== '' && value !== undefined && value !== null
  ));
}

function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (
    message.includes('tls_get_more_records') ||
    message.includes('packet length too long') ||
    message.includes('EPROTO')
  ) {
    return `${message} - échec TLS sur le trajet proxy : la route est indisponible ou incompatible pour ce tracker (le type de proxy configuré n'est pas forcément en cause)`;
  }
  return message;
}

function apiErrorMessage(body: string): string {
  const parsed = parseJsonRecord(body);
  return typeof parsed?.message === 'string' ? parsed.message.trim() : '';
}

function loginHttpError(status: number, body: string): string {
  const detail = apiErrorMessage(body);
  const suffix = detail ? ` : ${detail}` : '';
  return status === 429
    ? `Login temporairement limité — HTTP 429${suffix}`
    : `Login échoué — HTTP ${status}${suffix}`;
}

function missingExtractedFields(
  configuredFields: Record<string, FieldExtractor>,
  extractedFields: Record<string, string | number>,
): string[] {
  return Object.keys(configuredFields).filter(key => {
    if (key === 'bufferBytes' && extractedFields.uploadedBytes !== '' && extractedFields.downloadedBytes !== '') {
      return false;
    }
    // Le rang du portail est nul pour un compte masqué ou sans points.
    // L'absence de MP non lu est le cas normal : pas de regex match attendu quand 0 message.
    // On ne le compte donc jamais comme champ manquant (sinon log + dump 'partial' à chaque refresh).
    if (key === 'unreadMessages' || key === 'portalRank') {
      return false;
    }
    const value = extractedFields[key];
    return value === '' || value === undefined || value === null;
  });
}

interface UnreadMessagesResponse {
  status: number;
  body: string;
}

type UnreadMessagesRequest = (
  url: string,
  headers: Record<string, string>,
) => Promise<UnreadMessagesResponse | null>;

// Requête secondaire optionnelle (fetch.unreadFetch) : récupère le compteur de MP
// non lus depuis un endpoint dédié quand il n'est pas dans la réponse principale
// (ex. C411). Le transport injecté réutilise la session authentifiée Axios ou curl.
// Best-effort : toute erreur renvoie '' (badge masqué), sans invalider le tracker.
export async function fetchUnreadMessages(
  tracker: TrackerConfig,
  request: UnreadMessagesRequest,
  headers: Record<string, string>,
): Promise<string | number> {
  const uf = tracker.fetch.unreadFetch;
  if (!uf) return '';
  try {
    const url = resolveUrl(tracker.baseUrl, uf.url);
    const res = await request(url, headers);
    if (!res || res.status >= 400) return '';
    // On réutilise les extracteurs existants via un champ unique "unreadMessages".
    const single: Record<string, FieldExtractor> = {
      unreadMessages: { path: uf.path, regex: uf.regex, transform: uf.transform },
    };
    const rt = uf.responseType ?? (uf.path ? 'json' : 'html');
    let out: { values: Record<string, string | number>; byteUnit: 'decimal' | 'binary' | null };
    if (rt === 'json') {
      let json: unknown;
      try { json = JSON.parse(res.body); } catch { return ''; }
      out = extractJson(json, single);
    } else {
      out = extractHtml(res.body, single);
    }
    return out.values.unreadMessages ?? '';
  } catch {
    return '';
  }
}

async function fetchUnreadMessagesViaAxios(
  client: AxiosInstance,
  tracker: TrackerConfig,
  headers: Record<string, string>,
): Promise<string | number> {
  return fetchUnreadMessages(tracker, async (url, requestHeaders) => {
    const res = await client.get<string>(url, { responseType: 'text', headers: requestHeaders });
    return { status: res.status, body: res.data };
  }, headers);
}

async function fetchUnreadMessagesViaCurl(
  session: CurlSession,
  tracker: TrackerConfig,
  headers: Record<string, string>,
): Promise<string | number> {
  return fetchUnreadMessages(tracker, async (url, requestHeaders) => {
    return session.request(url, { headers: requestHeaders, timeoutMs: 30_000 });
  }, headers);
}

// Requête secondaire générique (fetch.extraFetch) : récupère un champ absent de la page
// principale (ex. la classe de membre sur IPTorrents, exposée uniquement sur la page de
// profil /u/<id> ou /user/<pseudo>). Le placeholder {{username}} est
// toujours disponible (credentials du tracker) ; {{id}} est disponible si idExtract est
// fourni (extrait du HTML/JSON de la page principale).
// Best-effort : toute erreur renvoie null (champ absent), sans invalider le tracker.
export async function fetchExtraField(
  tracker: TrackerConfig,
  primaryBody: string,
  request: UnreadMessagesRequest,
  headers: Record<string, string>,
  creds: { username: string; password: string },
): Promise<ExtraFieldResult | null> {
  // Plusieurs requêtes secondaires possibles (liste) : chacune best-effort, les
  // champs trouvés sont fusionnés dans un seul résultat.
  const merged: Record<string, string | number> = {};
  let byteUnit: ExtraFieldResult['byteUnit'];
  for (const ef of extraFetchList(tracker)) {
    const result = await fetchOneExtraField(tracker, ef, primaryBody, request, headers, creds);
    if (result) {
      applyExtraFieldResult(merged, result);
      byteUnit = result.byteUnit ?? byteUnit;
    }
  }
  const entries = Object.entries(merged);
  if (entries.length === 0) return null;
  const [[field, value], ...rest] = entries;
  const unit = byteUnit ? { byteUnit } : {};
  return rest.length > 0
    ? { field, value, extras: Object.fromEntries(rest), ...unit }
    : { field, value, ...unit };
}

async function fetchOneExtraField(
  tracker: TrackerConfig,
  ef: ExtraFetchConfig,
  primaryBody: string,
  request: UnreadMessagesRequest,
  headers: Record<string, string>,
  creds: { username: string; password: string },
): Promise<ExtraFieldResult | null> {
  try {
    const vars: Record<string, string> = { username: creds.username };
    if (ef.idExtract) {
      const idMatch = new RegExp(ef.idExtract.regex, 's').exec(primaryBody);
      const id = idMatch?.groups?.['value'];
      if (!id) return null;
      vars.id = id;
    }
    const url = resolveUrl(tracker.baseUrl, interpolate(ef.url, vars));
    const res = await request(url, headers);
    if (!res || res.status >= 400) return null;
    const first = extractAuthenticatedExtraFieldResponse(tracker, ef, res.body);
    if (!first || !ef.pagination || !ef.count) return first;
    return await countPaginatedExtraField(tracker, ef, first, res.body, vars, request, headers);
  } catch {
    return null;
  }
}

/**
 * Total d'une liste paginée (extraFetch.pagination) : (N - 1) × lignes par page +
 * lignes de la page N. Une page N illisible renvoie null plutôt qu'un total faux.
 */
async function countPaginatedExtraField(
  tracker: TrackerConfig,
  ef: ExtraFetchConfig,
  first: ExtraFieldResult,
  firstBody: string,
  vars: Record<string, string>,
  request: UnreadMessagesRequest,
  headers: Record<string, string>,
): Promise<ExtraFieldResult | null> {
  const pagination = ef.pagination!;
  const firstCount = Number(first.field === ef.field ? first.value : 0);
  const lastPage = Number(new RegExp(pagination.lastPage, 's').exec(firstBody)?.groups?.['value']);
  if (!Number.isInteger(lastPage) || lastPage <= 1) return first;
  const perPageRaw = pagination.perPage
    ? Number(new RegExp(pagination.perPage, 's').exec(firstBody)?.groups?.['value'])
    : NaN;
  const perPage = Number.isInteger(perPageRaw) && perPageRaw > 0 ? perPageRaw : firstCount;
  if (perPage <= 0) return null;

  const url = resolveUrl(tracker.baseUrl, interpolate(pagination.pageUrl, { ...vars, page: String(lastPage) }));
  const res = await request(url, headers);
  if (!res || res.status >= 400) return null;
  const last = extractAuthenticatedExtraFieldResponse(tracker, { ...ef, extraFields: undefined }, res.body);
  const lastCount = Number(last?.value);
  if (!last || !Number.isInteger(lastCount) || lastCount <= 0) return null;
  return { ...first, field: ef.field, value: (lastPage - 1) * perPage + lastCount };
}

async function fetchExtraFieldViaAxios(
  client: AxiosInstance,
  tracker: TrackerConfig,
  primaryBody: string,
  headers: Record<string, string>,
  creds: { username: string; password: string },
): Promise<ExtraFieldResult | null> {
  return fetchExtraField(tracker, primaryBody, async (url, requestHeaders) => {
    const res = await client.get<string>(url, { responseType: 'text', headers: requestHeaders });
    return { status: res.status, body: res.data };
  }, headers, creds);
}

async function fetchExtraFieldViaCurl(
  session: CurlSession,
  tracker: TrackerConfig,
  primaryBody: string,
  headers: Record<string, string>,
  creds: { username: string; password: string },
): Promise<ExtraFieldResult | null> {
  return fetchExtraField(tracker, primaryBody, async (url, requestHeaders) => {
    return session.request(url, { headers: requestHeaders, timeoutMs: 30_000 });
  }, headers, creds);
}

// Variante du fetch secondaire pour le fast-path curl LÉGER (tryCurlFastPath), qui
// n'a pas de CurlSession mais un simple cookie de session impersoné. La requête
// secondaire rejoue curlImpersonateGet avec ce même cookie -> même auth + même
// empreinte TLS que le fetch principal. Best-effort : toute erreur renvoie null.
async function fetchExtraFieldViaCurlCookie(
  tracker: TrackerConfig,
  primaryBody: string,
  cookie: string,
  creds: { username: string; password: string },
): Promise<ExtraFieldResult | null> {
  return fetchExtraField(tracker, primaryBody, async (url) => {
    const r = await curlImpersonateGet(tracker.id, url, { cookie, timeoutMs: 30_000 }).catch(() => null);
    return r ? { status: r.status, body: r.body } : null;
  }, {}, creds);
}

function writeDebugDump(
  tracker: TrackerConfig,
  url: string,
  html: string,
  extractedFields: Record<string, string | number>,
  reason = 'extract',
): string | null {
  // L'état Inertia contient aussi les données privées du compte.
  if (tracker.fetch.responseType === 'inertia' || (tracker.baseId ?? tracker.id) === 'pepetorrent') return null;
  try {
    const dir = path.join(process.cwd(), 'config', 'debug');
    fs.mkdirSync(dir, { recursive: true });
    const safeId = tracker.id.replace(/[^a-z0-9_-]/gi, '_');
    const htmlPath = path.join(dir, `${safeId}-${reason}-last.html`);
    const metaPath = path.join(dir, `${safeId}-${reason}-last.json`);
    fs.writeFileSync(htmlPath, html);
    fs.writeFileSync(metaPath, JSON.stringify({
      trackerId: tracker.id,
      trackerName: tracker.name,
      reason,
      url,
      dumpedAt: new Date().toISOString(),
      htmlLength: html.length,
      configuredFields: tracker.fetch.fields,
      extractedFields,
    }, null, 2));
    return htmlPath;
  } catch {
    return null;
  }
}

function writeLoginDebugDump(
  tracker: TrackerConfig,
  url: string,
  html: string,
  details: Record<string, unknown>,
): string | null {
  const path = writeDebugDump(tracker, url, html, {}, 'login');
  if (!path) return null;
  try {
    const metaPath = path.replace(/\.html$/, '.json');
    fs.writeFileSync(metaPath, JSON.stringify({
      trackerId: tracker.id,
      trackerName: tracker.name,
      reason: 'login',
      url,
      dumpedAt: new Date().toISOString(),
      htmlLength: html.length,
      ...details,
    }, null, 2));
  } catch {
    // Keep login diagnostics best-effort only.
  }
  return path;
}

// ─── Utils ────────────────────────────────────────────────────────────────────

function resolveUrl(baseUrl: string, relativePath: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  // Si c'est déjà une URL absolue, on la retourne telle quelle
  if (/^https?:\/\//.test(relativePath)) return relativePath;
  return new URL(relativePath, base).toString();
}

function interpolate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');
}

function parseJsonRecord(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function extractHiddenInputs(html: string): Record<string, string> {
  const $ = cheerio.load(html);
  const fields: Record<string, string> = {};
  $('input[name]').each((_, input) => {
    const name = $(input).attr('name');
    if (!name) return;
    const type = ($(input).attr('type') ?? 'text').toLowerCase();
    const shouldCarry =
      type === 'hidden' ||
      (type === 'text' && name.startsWith('_'));
    if (!shouldCarry) return;
    fields[name] = $(input).attr('value') ?? '';
  });
  return fields;
}

function hasFailurePattern(text: string, patterns: string[] = []): string | null {
  for (const p of patterns) {
    if (text.toLowerCase().includes(p.toLowerCase())) return p;
  }
  return null;
}

function hasBrowserAuthFailure(
  tracker: TrackerConfig,
  url: string,
  html: string,
): string | null {
  const pathName = new URL(url).pathname;
  if (tracker.id === 'yggreborn' && pathName.startsWith('/account')) return null;
  if (pathName.includes('login') || pathName.includes('sign-in') || pathName.includes('signin')) return 'login-url';
  if (['kufirc', 'happyfappy', 'empornium'].includes(tracker.id)) {
    const lower = html.toLowerCase();
    const hasLoginLink = lower.includes('href="/login"') || lower.includes("href='/login'");
    const hasLogoutLink = lower.includes('href="/logout"') || lower.includes("href='/logout'");
    if (hasLoginLink && !hasLogoutLink) return 'public-home';
  }
  return hasFailurePattern(html, tracker.login.failurePatterns ?? []);
}

function isAnubisChallenge(html: string): boolean {
  return html.includes('id="anubis_challenge"') ||
    html.includes('/.within.website/x/cmd/anubis/') ||
    html.includes("Vérification que vous n&#39;êtes pas un robot") ||
    html.includes("Verification que vous n&#39;etes pas un robot");
}

// ─── 2FA en deux étapes (Laravel Fortify / UNIT3D) ─────────────────────────────
// Après le login user+password, certains trackers redirigent vers une page dédiée
// "two-factor-challenge" où il faut soumettre le code TOTP avec un nouveau CSRF.
export function isTwoFactorPage(html: string): boolean {
  return /two-factor-challenge/i.test(html) ||
    /Two[\s-]?Factor Authentication/i.test(html) ||
    /<title>[^<]*One Time Password[^<]*<\/title>/i.test(html) ||
    (/name=["']code["']/i.test(html) && /recovery_code/i.test(html));
}

export function extractOtpFieldName(html: string, fallback = 'code'): string {
  const inputs = html.match(/<input\b[^>]*>/gi) ?? [];
  for (const input of inputs) {
    const type = /\btype=["']?([^\s"'>]+)/i.exec(input)?.[1]?.toLowerCase() ?? 'text';
    if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'password'].includes(type)) continue;
    const name = /\bname=["']([^"']+)["']/i.exec(input)?.[1];
    if (!name || /^(?:username|email|login|identifier)$/i.test(name)) continue;
    if (/otp|totp|code|token|passcode|pin/i.test(name)
      || /one-time-code/i.test(input)
      || /inputmode=["']?numeric/i.test(input)) return name;
  }
  return fallback;
}

function extractCsrfToken(html: string): string {
  const m = /(?:name="_token"[^>]*?\svalue="|name="csrf-token"[^>]*?\scontent=")(?<value>[^"]+)"/.exec(html);
  return m?.groups?.['value'] ?? '';
}

function extractFormAction(html: string): string {
  const m = /<form[^>]*\baction=["']([^"']+)["']/i.exec(html);
  return m?.[1] ?? '';
}

function isOtpStepPage(html: string, landedUrl: string, otpStep: NonNullable<LoginConfig['otpStep']>): boolean {
  if (!landedUrl.includes(otpStep.urlContains)) return false;
  const $ = cheerio.load(html);
  if ($(`input[name="${otpStep.field}"]`).length > 0) return true;
  if (/[?&]act=otp(?:&|$)/i.test(landedUrl)) return true;
  const action = extractFormAction(html);
  return action ? /(?:^|[?&])act=otp(?:&|$)/i.test(action) : false;
}

// Page anti-bot / challenge JS (Cloudflare & co) : signaux fréquents quand l'IP du
// client est filtrée -> la vraie page (avec le token CSRF) n'est jamais servie.
export function isAntiBotPage(html: string): boolean {
  const h = html.toLowerCase();
  return h.includes('cf-turnstile') ||
    h.includes('/cdn-cgi/challenge-platform/h/') ||
    h.includes('/cdn-cgi/challenge-platform/orchestrate/') ||
    h.includes('just a moment') ||
    h.includes('attention required') ||
    h.includes('cf-chl-') ||
    h.includes('please enable javascript and cookies to continue') ||
    h.includes('ddos-guard');
}

// ─── Session cache ────────────────────────────────────────────────────────────

interface Session {
  client: AxiosInstance;
  jar: CookieJar;
  loggedInAt: number;
  /** Jeton "Authorization: Bearer" récupéré au login (cf. login.tokenField) */
  bearerToken?: string;
}

// Sessions gardées en mémoire — une par tracker
const sessions = new Map<string, Session>();

// Relogin si la session a plus de 4h
const SESSION_TTL_MS = 4 * 60 * 60 * 1000;

function requestUrl(config: InternalAxiosRequestConfig): string | null {
  if (!config.url) return null;
  try {
    return new URL(config.url, config.baseURL).toString();
  } catch {
    return null;
  }
}

// Injecte le cookie de session collé (mode cookie-only) dans le jar axios. Sans
// ça, le login étant saute et le jar créé vide, le GET des stats en mode http part
// SANS cookie -> page déconnectée. Le mode browser, lui, envoie déjà ce cookie via
// le fast-path curl-impersonate.
export async function injectStoredCookieIntoJar(tracker: TrackerConfig, jar: CookieJar): Promise<void> {
  const header = buildCookieHeader(tracker);
  if (!header) return;
  // Sans Secure, tough-cookie rejette en silence les cookies __Host- et __Secure-.
  const secure = tracker.baseUrl.startsWith('https:') ? '; Secure' : '';
  for (const pair of header.split(';')) {
    const trimmed = pair.trim();
    if (!trimmed.includes('=')) continue;
    await jar.setCookie(`${trimmed}; Path=/${secure}`, tracker.baseUrl).catch(() => {});
  }
}

// URL qui a réellement émis la réponse. Après une redirection suivie par axios
// (ex. ancien domaine yggrasil.xyz -> draupnirr.xyz), config.url reste l'URL de
// départ : y rattacher les Set-Cookie les rangeait sous le mauvais domaine, et le
// POST de login suivant partait sans cookie de session (HTTP 419 Laravel).
function responseUrl(response: AxiosResponse): string | null {
  const finalUrl = (response.request as { res?: { responseUrl?: unknown } } | undefined)?.res?.responseUrl;
  if (typeof finalUrl === 'string' && /^https?:\/\//i.test(finalUrl)) return finalUrl;
  return response.config ? requestUrl(response.config) : null;
}

async function storeResponseCookies(
  jar: CookieJar,
  response: AxiosResponse,
): Promise<void> {
  const url = responseUrl(response);
  const setCookie = response.headers['set-cookie'];
  if (!url || !setCookie) return;

  const cookies = Array.isArray(setCookie) ? setCookie : [setCookie];
  await Promise.all(cookies.map(cookie => jar.setCookie(cookie, url)));
}

export function attachCookieJar(client: AxiosInstance, jar: CookieJar): void {
  client.interceptors.request.use(async config => {
    const url = requestUrl(config);
    if (!url) return config;

    const cookie = await jar.getCookieString(url);
    if (cookie) config.headers.set('Cookie', cookie);
    return config;
  });

  client.interceptors.response.use(
    async response => {
      await storeResponseCookies(jar, response);
      return response;
    },
    async error => {
      if (error.response) {
        await storeResponseCookies(jar, error.response);
      }
      throw error;
    },
  );
}

function createSession(trackerId?: string): Session {
  const jar    = new CookieJar();
  const client = axios.create({
    withCredentials: true,
    timeout: 45_000,
    maxRedirects: 10,
    validateStatus: () => true, // on gère les erreurs nous-mêmes
    ...getProxyConfig(trackerId),
    headers: {
      'User-Agent': selectUserAgent(),
      'Accept':
        'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
      'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
    },
  });
  attachCookieJar(client, jar);
  return { client, jar, loggedInAt: 0 };
}

function getSession(trackerId: string): Session {
  const saved = sessions.get(trackerId);
  if (!saved || (usesWireGuard(resolveProxyForTracker(trackerId)) &&
      saved.client.defaults.httpsAgent !== getProxyConfig(trackerId).httpsAgent)) {
    sessions.set(trackerId, createSession(trackerId));
  }
  return sessions.get(trackerId)!;
}

export function invalidateSession(trackerId: string): void {
  // La prochaine collecte établira son tunnel avant de recréer le client.
  sessions.delete(trackerId);
  closeBrowserSession(trackerId).catch(() => {});
}

export function invalidateAllSessions(): void {
  sessions.clear();
  closeBrowserSessions().catch(() => {});
  closeAllSshTunnels(); // un changement de proxy doit fermer les tunnels SSH existants
  console.log('[Proxy] Sessions invalidées — reconnexion au prochain refresh');
}

// ─── Login ────────────────────────────────────────────────────────────────────

async function doLogin(
  tracker: TrackerConfig,
  creds: { username: string; password: string },
  session: Session,
): Promise<void> {
  const { client, jar } = session;
  const cfg        = tracker.login;
  const base       = tracker.baseUrl;
  let refererUrl   = resolveUrl(base, cfg.url);

  const vars: Record<string, string> = {
    username: creds.username,
    password: creds.password,
  };
  // 2FA : si un secret TOTP est enregistré pour ce tracker, on génère le code
  // courant. Disponible via le placeholder {{otp}} dans le body, et injecte
  // automatiquement dans login.otpField si défini.
  const totpSecret = getTrackerTotpSecret(tracker.id);
  if (totpSecret) {
    const code = generateTotp(totpSecret);
    if (code) vars.otp = code;
  }
  let hiddenInputs: Record<string, string> = {};

  // ── 1. Pre-step (CSRF token, etc.) ─────────────────────────────────────────
  if (cfg.preStep) {
    const preUrl = resolveUrl(base, cfg.preStep.url);
    refererUrl = preUrl;
    const preRes = await client.get<string>(preUrl, { responseType: 'text' });
    if (cfg.preStep.includeHiddenInputs) {
      hiddenInputs = extractHiddenInputs(preRes.data);
    }

    for (const [key, ext] of Object.entries(cfg.preStep.extract)) {
      const match = new RegExp(ext.regex, 's').exec(preRes.data);
      vars[key]   = match?.groups?.['value'] ?? match?.[1] ?? '';
      if (!vars[key]) {
        // La page de pre-login ne contient pas le token attendu. Quasi toujours :
        // ce n'est PAS la vraie page de login mais une page anti-bot / challenge /
        // blocage (selon l'IP), ou une page d'erreur. On dump pour diagnostic et on
        // donné un message actionnable plutôt qu'un cryptique "impossible d'extraire".
        const dumpPath = writeDebugDump(tracker, preUrl, preRes.data, {}, 'prelogin');
        const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
        if (isAnubisChallenge(preRes.data) || isAntiBotPage(preRes.data)) {
          throw new Error(`Pre-login : page de login non servie (challenge anti-bot / Cloudflare ou IP bloquée) — fournir un cookie de session pour ce tracker${suffix}`);
        }
        throw new Error(`Pre-login : token "${key}" introuvable sur ${preUrl} (page de login inattendue : anti-bot, redirection, ou site indisponible)${suffix}`);
      }
    }
  }

  // ── 1bis. GET préliminaires (cookies anti-bot/session, best-effort) ─────────
  for (const preVisitUrl of cfg.preVisitUrls ?? []) {
    try {
      const r = await client.get<string>(resolveUrl(base, preVisitUrl), { responseType: 'text' });
      await storeResponseCookies(jar, r);
    } catch {
      // best-effort uniquement
    }
  }

  // ── 2. POST login ───────────────────────────────────────────────────────────
  const loginUrl = resolveUrl(base, cfg.postUrl ?? cfg.url);
  const bodyObj: Record<string, string> = { ...hiddenInputs };
  for (const [k, v] of Object.entries(cfg.body)) {
    bodyObj[k] = interpolate(v, vars);
  }
  // Injection auto du code 2FA dans le champ configuré (si pas déjà présent)
  if (vars.otp && cfg.otpField && !(cfg.otpField in bodyObj)) {
    bodyObj[cfg.otpField] = vars.otp;
  }

  const jsonHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    // Indispensable pour les API qui négocient le contenu (ex. Nuxt/C411) :
    // sans cet en-tête, un POST de login renvoie une redirection HTML vers /login
    // (302) au lieu d'un JSON, et le login échoue (« champ authenticated absent »).
    'Accept': 'application/json',
    'Origin': new URL(base).origin,
    'Referer': refererUrl,
  };
  if (cfg.csrfHeader && vars._csrf) jsonHeaders[cfg.csrfHeader] = vars._csrf;

  let loginRes;
  if ((cfg.contentType ?? 'form') === 'json') {
    loginRes = await client.post<string>(loginUrl, bodyObj, {
      responseType: 'text',
      maxRedirects: 0,
      headers: jsonHeaders,
    });
    await storeResponseCookies(jar, loginRes);

    // ── 2bis. Login API JSON (C411/Torr9-style) : MFA en 2 étapes, champ de
    // succès, et jeton Bearer éventuel — flux entièrement distinct du HTML.
    let resultJson = parseJsonRecord(loginRes.data);

    // Un JSON d'erreur (notamment le rate-limit C411) ne contient naturellement
    // pas successField. Rapporter d'abord le vrai statut et son message au lieu
    // du trompeur « champ authenticated absent/false ».
    if (loginRes.status >= 400) {
      const dumpPath = writeLoginDebugDump(tracker, loginUrl, loginRes.data, {
        status: loginRes.status,
        reason: 'http-error',
      });
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new Error(`${loginHttpError(loginRes.status, loginRes.data)}${suffix}`);
    }

    if (cfg.mfaStep && resultJson?.[cfg.mfaStep.triggerField]) {
      if (!vars.otp) {
        const dumpPath = writeLoginDebugDump(tracker, loginUrl, loginRes.data, { reason: 'mfa-no-secret' });
        const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
        throw new Error(`2FA requise par le tracker mais aucun secret TOTP enregistré — renseigne le secret 2FA dans Options avancées${suffix}`);
      }
      const mfaUrl = resolveUrl(base, cfg.mfaStep.url);
      const mfaRes = await client.post<string>(mfaUrl, { [cfg.mfaStep.codeField]: vars.otp }, {
        responseType: 'text',
        maxRedirects: 0,
        headers: jsonHeaders,
      });
      await storeResponseCookies(jar, mfaRes);
      resultJson = parseJsonRecord(mfaRes.data);
      const mfaSuccessField = cfg.mfaStep.successField ?? 'success';
      if (!resultJson?.[mfaSuccessField]) {
        const dumpPath = writeLoginDebugDump(tracker, mfaUrl, mfaRes.data, {
          status: mfaRes.status,
          reason: `champ JSON "${mfaSuccessField}" absent/false après MFA`,
        });
        const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
        throw new Error(`Login échoué — MFA: champ JSON "${mfaSuccessField}" absent/false${suffix}`);
      }
    } else if (cfg.successField) {
      if (!resultJson?.[cfg.successField]) {
        const dumpPath = writeLoginDebugDump(tracker, loginUrl, loginRes.data, {
          status: loginRes.status,
          reason: `champ JSON "${cfg.successField}" absent/false`,
        });
        const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
        throw new Error(`Login échoué — champ JSON "${cfg.successField}" absent/false${suffix}`);
      }
    } else if (loginRes.status >= 400) {
      throw new Error(`Login échoué — HTTP ${loginRes.status}`);
    }

    if (cfg.tokenField && resultJson?.[cfg.tokenField]) {
      session.bearerToken = String(resultJson[cfg.tokenField]);
    }

    session.loggedInAt = Date.now();
    console.log(`  [${tracker.name}] Login OK`);
    return;
  } else {
    loginRes = await client.post<string>(
      loginUrl,
      new URLSearchParams(bodyObj).toString(),
      {
        responseType: 'text',
        maxRedirects: 0,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Origin': new URL(base).origin,
          'Referer': refererUrl,
        },
      },
    );
  }

  // ── 3. Vérifier l'échec ─────────────────────────────────────────────────────
  await storeResponseCookies(jar, loginRes);

  let verificationHtml = loginRes.data;
  let landedUrl = loginUrl;
  const location = loginRes.headers.location;
  if (loginRes.status >= 300 && loginRes.status < 400 && location) {
    landedUrl = resolveUrl(loginUrl, Array.isArray(location) ? location[0] : location);
    const redirectedRes = await client.get<string>(landedUrl, {
      responseType: 'text',
      maxRedirects: 0,
    });
    await storeResponseCookies(jar, redirectedRes);
    verificationHtml = redirectedRes.data;
  }

  // ── 3bis. 2FA en deux étapes (Fortify/UNIT3D) ───────────────────────────────
  if (isTwoFactorPage(verificationHtml)) {
    if (!vars.otp) {
      const dumpPath = writeLoginDebugDump(tracker, landedUrl, verificationHtml, { reason: '2fa-no-secret' });
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new Error(`2FA requise par le tracker mais aucun secret TOTP enregistré — renseigne le secret 2FA dans Options avancées${suffix}`);
    }
    const token = extractCsrfToken(verificationHtml);
    const action = extractFormAction(verificationHtml);
    const challengeUrl = action ? resolveUrl(landedUrl, action) : (landedUrl !== loginUrl ? landedUrl : resolveUrl(base, 'two-factor-challenge'));
    const twoFaBody: Record<string, string> = { [cfg.otpField || 'code']: vars.otp };
    if (token) twoFaBody['_token'] = token;
    const twoFaRes = await client.post<string>(challengeUrl, new URLSearchParams(twoFaBody).toString(), {
      responseType: 'text',
      maxRedirects: 0,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Origin': new URL(base).origin,
        'Referer': challengeUrl,
      },
    });
    await storeResponseCookies(jar, twoFaRes);
    verificationHtml = twoFaRes.data;
    const twoFaLoc = twoFaRes.headers.location;
    if (twoFaRes.status >= 300 && twoFaRes.status < 400 && twoFaLoc) {
      const after2faUrl = resolveUrl(challengeUrl, Array.isArray(twoFaLoc) ? twoFaLoc[0] : twoFaLoc);
      const after2faRes = await client.get<string>(after2faUrl, { responseType: 'text', maxRedirects: 0 });
      await storeResponseCookies(jar, after2faRes);
      verificationHtml = after2faRes.data;
    }
  } else if (cfg.otpStep && isOtpStepPage(verificationHtml, landedUrl, cfg.otpStep)) {
    // ── 3ter. 2FA via page dédiée après le login ──────────────────────────────
    if (!vars.otp) {
      const dumpPath = writeLoginDebugDump(tracker, landedUrl, verificationHtml, { reason: 'otpStep-no-secret' });
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new Error(`2FA requise par le tracker mais aucun secret TOTP enregistré — renseigne le secret 2FA dans Options avancées${suffix}`);
    }
    const otpToken = extractCsrfToken(verificationHtml);
    const otpBody: Record<string, string> = { ...extractHiddenInputs(verificationHtml) };
    otpBody[cfg.otpStep.field] = vars.otp;
    if (otpToken) otpBody['_token'] = otpToken;
    if (cfg.otpStep.body) Object.assign(otpBody, cfg.otpStep.body);
    // Résolution "frère" (sémantique HTTP), pas "dossier" : resolveUrl forcerait
    // un slash final et nicherait l'URL (login.php/act=otp). new URL est correct.
    const otpPostUrl = cfg.otpStep.action ? new URL(cfg.otpStep.action, landedUrl).toString() : landedUrl;
    const otpRes = await client.post<string>(otpPostUrl, new URLSearchParams(otpBody).toString(), {
      responseType: 'text',
      maxRedirects: 0,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Origin': new URL(base).origin,
        'Referer': landedUrl,
      },
    });
    await storeResponseCookies(jar, otpRes);
    verificationHtml = otpRes.data;
    const otpLoc = otpRes.headers.location;
    if (otpRes.status >= 300 && otpRes.status < 400 && otpLoc) {
      landedUrl = new URL(Array.isArray(otpLoc) ? otpLoc[0] : otpLoc, otpPostUrl).toString();
      const afterOtpRes = await client.get<string>(landedUrl, { responseType: 'text', maxRedirects: 0 });
      await storeResponseCookies(jar, afterOtpRes);
      verificationHtml = afterOtpRes.data;
    }
    if (isOtpStepPage(verificationHtml, landedUrl, cfg.otpStep)) {
      const dumpPath = writeLoginDebugDump(tracker, landedUrl, verificationHtml, {
        reason: 'otpStep-2fa-refusee',
        otp: vars.otp,
        status: otpRes.status,
        location: otpRes.headers.location ?? null,
      });
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new Error(`Login échoué — 2FA refusée (code TOTP invalide/expiré ou tentatives bloquées)${suffix}`);
    }
  }

  const failed = hasFailurePattern(verificationHtml, cfg.failurePatterns);
  if (failed) {
    const dumpPath = writeLoginDebugDump(tracker, loginUrl, verificationHtml, {
      failedPattern: failed,
      status: loginRes.status,
      location: loginRes.headers.location ?? null,
      hiddenInputNames: Object.keys(hiddenInputs),
      bodyFieldNames: Object.keys(bodyObj),
    });
    const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
    throw new Error(`Login échoué — "${failed}" trouvé dans la réponse${suffix}`);
  }
  if (loginRes.status >= 400 && loginRes.status !== 302) {
    const dumpPath = writeLoginDebugDump(tracker, loginUrl, verificationHtml, {
      status: loginRes.status,
      location: loginRes.headers.location ?? null,
      hiddenInputNames: Object.keys(hiddenInputs),
      bodyFieldNames: Object.keys(bodyObj),
    });
    const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
    throw new Error(`Login échoué — HTTP ${loginRes.status}${suffix}`);
  }

  session.loggedInAt = Date.now();
  console.log(`  [${tracker.name}] Login OK`);
}

// ─── Ping (reachability) ──────────────────────────────────────────────────────

type SiteReachability = NonNullable<TrackerStats['siteReachability']>;

// Mots-clés d'une page de maintenance, repris de Tracker-autovisit
// (detect_maintenance). Recherchés dans le texte visible seulement.
const MAINTENANCE_KEYWORDS = [
  'maintenance',
  'hors ligne',
  'back soon',
  'temporarily unavailable',
  'currently unavailable',
  'site is down',
  "we'll be back",
  'we will be back',
  'revenez bientot',
  'revenez bientôt',
  'under maintenance',
  'scheduled maintenance',
  'temporairement indisponible',
  'site indisponible',
  'service indisponible',
  'en cours de maintenance',
  'migration en cours',
  'intermission',
];

/**
 * Page de maintenance : un mot-clé de MAINTENANCE_KEYWORDS dans le texte
 * visible (balises, <script>, <style> et <noscript> exclus : un bundle JS ou un
 * nom de classe « maintenance » ne compte pas). Une page de challenge
 * anti-bot ou Anubis n'est jamais une maintenance.
 */
export function isMaintenancePage(html: string): boolean {
  if (!html || typeof html !== 'string') return false;
  if (isAntiBotPage(html) || isAnubisChallenge(html)) return false;
  const $ = cheerio.load(html);
  $('script, style, noscript, template, nav, footer, aside, [hidden], [aria-hidden="true"]').remove();
  $('[style]').each((_, element) => {
    if (/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test($(element).attr('style') || '')) {
      $(element).remove();
    }
  });
  // Une page de connexion reste une page de connexion même si elle annonce
  // une maintenance : ne pas masquer un véritable échec d'authentification.
  if ($('input[type="password"]').length > 0) return false;
  const text = $.root().text().replace(/\s+/g, ' ').toLowerCase();
  return MAINTENANCE_KEYWORDS.some(keyword => text.includes(keyword));
}

/**
 * Ping sur baseUrl, appelé après une lecture en échec, pour distinguer
 * "site joignable", maintenance et erreur réseau / proxy / serveur.
 *
 * Joignable : réponse HTTP 1xx/2xx/3xx ou 4xx hors 403/451.
 * Non joignable :
 *  - 'network'       : échec réseau / TLS / proxy / DNS / timeout
 *  - 'http_5xx'      : réponse >= 500 (panne serveur / blocage Cloudflare)
 *  - 'http_forbidden': 403 ou 451 (accès refusé - IP bannie ou geo-block)
 * Maintenance : le texte de la page reçue en GET (quel que soit son code HTTP,
 * souvent 503 ou 200) contient un mot-clé de maintenance ; `maintenance: true`
 * s'ajoute alors au résultat.
 */
export async function pingTracker(tracker: TrackerConfig): Promise<SiteReachability> {
  const proxy = resolveProxyForTracker(tracker.id);
  if (usesWireGuard(proxy)) await ensureProxyReady(tracker.id);
  const url = tracker.baseUrl;
  const config = {
    timeout: 10_000,
    maxRedirects: 5,
    validateStatus: () => true,
    ...buildProxyConfig(proxy),
    headers: {
      'User-Agent': selectUserAgent(),
      'Accept': 'text/html,*/*;q=0.8',
    },
  };

  const classify = (status: number): SiteReachability => {
    if (status === 403 || status === 451) return { reachable: false, reason: 'http_forbidden', statusCode: status };
    if (status >= 500) return { reachable: false, reason: 'http_5xx', statusCode: status };
    return { reachable: true, statusCode: status };
  };

  let headStatus: number | null = null;
  try {
    const res = await axios.head(url, config);
    headStatus = res.status;
  } catch {
    // Échec réseau sur HEAD - on tente GET avant de déclarer 'network'
  }

  // GET dans tous les cas : seul le corps permet de reconnaître une maintenance.
  // Classement HTTP inchangé : HEAD tranche, sauf 5xx ou échec (certains serveurs
  // renvoient 5xx sur HEAD mais 200 sur GET).
  try {
    const res = await axios.get(url, { ...config, responseType: 'text' });
    const useHead = headStatus !== null && headStatus < 500;
    const classified = classify(useHead ? headStatus as number : res.status);
    const body = typeof res.data === 'string' ? res.data : '';
    return isMaintenancePage(body) ? { ...classified, maintenance: true } : classified;
  } catch {
    if (headStatus !== null) return classify(headStatus);
    return { reachable: false, reason: 'network' };
  }
}

// ─── Fetch principal ──────────────────────────────────────────────────────────

// ─── Lecture complémentaire via API (clé utilisateur) ─────────────────────────
// Conserver la visite web quand elle est configurée. Une clé seule ne vaut pas une visite.

type ApiReadResult =
  | { ok: true; fields: Record<string, string | number>; byteUnit: 'decimal' | 'binary' | null }
  | { ok: false; error: string };

function apiFailure(status: number, body: string): string {
  if (status === 401 || status === 403) {
    return isAntiBotPage(body)
      ? `API bloquée par une protection anti-bot (HTTP ${status})`
      : `Clé API refusée (HTTP ${status}) - vérifier ou régénérer la clé`;
  }
  if (status === 404) return 'Endpoint API introuvable (HTTP 404) - version du site sans API utilisateur ?';
  if (status === 429) return 'Limite de requêtes API atteinte (HTTP 429)';
  return `Réponse API inattendue (HTTP ${status})`;
}

export async function fetchApiStats(tracker: TrackerConfig, apiKey: string, apiUser = ''): Promise<ApiReadResult> {
  const api = tracker.api;
  if (!api) return { ok: false, error: 'Pas de configuration API pour ce tracker' };
  const proxy = resolveProxyForTracker(tracker.id);
  if (usesWireGuard(proxy)) await ensureProxyReady(tracker.id);
  const url = resolveUrl(tracker.baseUrl, api.url);
  const isHtml = api.responseType === 'html';
  const secrets = { apiKey, apiUser };
  const authHeaders: Record<string, string> = api.headers
    ? Object.fromEntries(Object.entries(api.headers).map(([k, v]) => [k, interpolate(v, secrets)]))
    : (api.authHeader ? { [api.authHeader]: interpolate(api.authFormat ?? '{{apiKey}}', secrets) } : {});
  const headers: Record<string, string> = {
    ...authHeaders,
    'Accept': isHtml ? 'text/html,application/xhtml+xml,*/*;q=0.8' : 'application/json',
  };

  let status = 0;
  let body = '';
  try {
    const res = await axios.get(url, {
      timeout: 20_000,
      maxRedirects: 3,
      validateStatus: () => true,
      responseType: 'text',
      transformResponse: [(d: unknown) => d],
      ...buildProxyConfig(proxy),
      headers: { 'User-Agent': selectUserAgent(), ...headers },
    });
    status = res.status;
    body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  } catch (err) {
    body = '';
    status = 0;
    console.log(`  [${tracker.name}] API (axios) en échec : ${friendlyError(err)}`);
  }

  // Empreinte TLS Node refusée (Cloudflare) : nouvel essai via curl-impersonate.
  if (!usesWireGuard(proxy) &&
      (status === 0 || ((status === 403 || status === 503) && isAntiBotPage(body)))) {
    const curl = new CurlSession(tracker.id, tracker.curlBinary);
    try {
      const res = await curl.request(url, { headers, timeoutMs: 20_000 });
      if (res) { status = res.status; body = res.body; }
    } finally {
      curl.dispose();
    }
  }

  if (status === 0) return { ok: false, error: 'API injoignable (réseau / timeout)' };
  if (status < 200 || status >= 300) return { ok: false, error: apiFailure(status, body) };

  // Page HTML authentifiée par la clé (ex: PTP index.php) : extraction par regex.
  if (isHtml) {
    if (isAntiBotPage(body)) return { ok: false, error: 'API bloquée par une protection anti-bot' };
    const { values, byteUnit } = extractHtml(body, api.fields);
    const fields = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    if (!hasExtractedValues(fields)) {
      return { ok: false, error: 'Page API sans statistiques (clé ou identifiant API refusé ?)' };
    }
    return { ok: true, fields, byteUnit };
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, error: 'Réponse API non JSON (redirection vers le login ?)' };
  }
  // Enveloppe Gazelle : {"status":"failure","error":"..."}
  const env = json as { status?: unknown; error?: unknown };
  if (env && env.status === 'failure') {
    return { ok: false, error: `API en erreur : ${String(env.error ?? 'réponse failure')}` };
  }

  const { values, byteUnit } = extractJson(json, api.fields);
  // Champs non fournis par l'API : on les retire pour ne pas écraser le scrap.
  const fields = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
  // Pas de dump disque ici : certaines réponses (Gazelle) contiennent passkey/authkey.
  if (!hasExtractedValues(fields)) {
    return { ok: false, error: `Aucune donnée extraite de la réponse API (chemins attendus : ${Object.values(api.fields).map(f => f.path).join(', ')})` };
  }
  return { ok: true, fields, byteUnit };
}

/** Fusionne le résultat du scrap et celui de l'API (voir TrackerStats.loginError). */
function mergeApiStats(tracker: TrackerConfig, scraped: TrackerStats, api: ApiReadResult, options: CollectionOptions): TrackerStats {
  if (!api.ok) {
    console.log(`  [${tracker.name}] API : ${api.error} - stats du scrap conservées`);
    return { ...scraped, apiStatus: 'error', apiError: api.error };
  }
  const binary = hasBinaryByteValue(api.fields, tracker.api?.fields ?? {});
  if (binary && options.isCurrent?.()) maybePersistByteUnit(tracker, 'binary');
  if (scraped.status === 'ok') {
    console.log(`  [${tracker.name}] API OK (${Object.keys(api.fields).join(', ')})`);
    return { ...scraped, ...(binary ? { byteUnit: 'binary' as const } : {}), fields: { ...scraped.fields, ...api.fields }, apiStatus: 'ok' };
  }
  // Scrap/login en échec mais API OK : stats affichées, login signalé en erreur.
  console.log(`  [${tracker.name}] Login en échec mais API OK : stats remontées via l'API - ${scraped.error ?? 'erreur inconnue'}`);
  const byteUnit = api.byteUnit ?? tracker.dashboard?.byteUnit ?? scraped.byteUnit;
  return {
    id:               scraped.id,
    name:             scraped.name,
    trackerUrl:       scraped.trackerUrl,
    status:           'ok',
    loginError:       scraped.error ?? 'Erreur inconnue',
    siteReachability: scraped.siteReachability,
    lastUpdated:      scraped.lastUpdated,
    lastLoginAt:      scraped.lastLoginAt,
    byteUnit,
    fields:           api.fields,
    apiStatus:        'ok',
  };
}

// Cause affichée quand la session reste refusée après re-login : un tracker en
// cookie seul ne se reconnecte pas avec les credentials, seul un cookie neuf aide.
function sessionExpiredCause(tracker: TrackerConfig): string {
  return tracker.login.cookieOnly
    ? 'cookie refusé : le remplacer par un cookie neuf'
    : 'vérifier les credentials';
}

export function resolveSeedpoolLogin(
  tracker: TrackerConfig,
  creds: { username: string; password: string },
): TrackerConfig {
  // Les anciennes installations de Seedpool peuvent avoir uniquement un cookie.
  // Garder le navigateur dans ce cas, sans envoyer un formulaire vide.
  if ((tracker.baseId ?? tracker.id) === 'seedpool' && (!creds.username || !creds.password)
      && hasTrackerCookie(tracker.id)) {
    return { ...tracker, login: { ...tracker.login, cookieOnly: true },
      fetch: { ...tracker.fetch, mode: 'browser' } };
  }
  return tracker;
}

export async function fetchTracker(
  tracker: TrackerConfig,
  creds: { username: string; password: string },
  options: CollectionOptions = {},
): Promise<TrackerStats> {
  try {
    return await withTrackerProxy(tracker.id, () => collectTracker(tracker, creds, options));
  } catch (error) {
    // Un échec avant la création de la session ne doit pas faire échouer
    // tout le lot planifié, ni provoquer une sonde sans tunnel.
    if (!(error instanceof WireGuardError)) throw error;
    return {
      id: tracker.id, name: tracker.name, trackerUrl: tracker.baseUrl,
      status: 'error', error: error.message, fields: {},
      lastUpdated: new Date().toISOString(), byteUnit: tracker.dashboard?.byteUnit ?? 'binary',
    };
  }
}

async function collectTracker(
  tracker: TrackerConfig,
  creds: { username: string; password: string },
  options: CollectionOptions,
): Promise<TrackerStats> {
  tracker = resolveSeedpoolLogin(tracker, creds);
  if (!options.preview) options = { ...options, isCurrent: trackerInstanceGuard(tracker.id) };
  // Source effective : API seulement si le tracker la gère, qu'une clé existe et que
  // le choix du tracker (ou le réglage global en 'auto') est l'API. Sinon scrap seul.
  if (effectiveStatSource(tracker) !== 'api') return fetchTrackerScrape(tracker, creds, options);
  const apiKey = getTrackerApiKey(tracker.id).trim();
  const apiUser = getTrackerApiUser(tracker.id).trim();
  // Tunnel SSH établi une seule fois avant les deux requêtes : ensureSshSocks n'est pas
  // sûr en appels concurrents (le second démonterait le tunnel en cours d'ouverture).
  await ensureProxyReady(tracker.id);
  const readApi = () => fetchApiStats(tracker, apiKey, apiUser)
    .catch((err): ApiReadResult => ({ ok: false, error: friendlyError(err) }));
  if (supportsApiWithoutCookie(tracker) && !hasTrackerCookie(tracker.id)) {
    const api = await readApi();
    options.signal?.throwIfAborted();
    const base = {
      id: tracker.id, name: tracker.name, trackerUrl: tracker.baseUrl,
      lastUpdated: new Date().toISOString(), byteUnit: tracker.dashboard?.byteUnit ?? 'binary',
    };
    return api.ok
      ? { ...base, status: 'ok', apiStatus: 'ok', fields: api.fields, byteUnit: api.byteUnit ?? base.byteUnit }
      : { ...base, status: 'error', apiStatus: 'error', fields: {}, error: api.error, apiError: api.error };
  }
  const [scraped, api] = await Promise.all([fetchTrackerScrape(tracker, creds, options), readApi()]);
  options.signal?.throwIfAborted();
  return mergeApiStats(tracker, scraped, api, options);
}

async function fetchTrackerScrape(
  tracker: TrackerConfig,
  creds: { username: string; password: string },
  options: CollectionOptions,
): Promise<TrackerStats> {
  const engine = options.preview ? 'auto' : getCollectionEngine(tracker.id);
  // Proxy SSH : établir le tunnel SSH + SOCKS5 local avant tout (HTTP comme navigateur).
  await ensureProxyReady(tracker.id);
  let session = getSession(tracker.id);
  const vars: Record<string, string> = {
    username: creds.username,
    password: creds.password,
  };

  const buildStatsFromHtml = async (
    pageUrl: string,
    html: string,
    loadExtra?: () => Promise<ExtraFieldResult | null>,
  ): Promise<TrackerStats> => {
    // Une redirection peut inclure un jeton de session dans le chemin ou la requête.
    const url = new URL(pageUrl).origin;
    if (isAntiBotPage(html)) {
      const dumpPath = writeDebugDump(tracker, url, html, {}, 'antibot');
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new BrowserChallengeError(`Challenge anti-bot/Cloudflare reçu depuis ${url} - renouveler les cookies depuis la même IP de sortie${suffix}`);
    }

    if (isAnubisChallenge(html)) {
      const dumpPath = writeDebugDump(tracker, url, html, {}, 'anubis');
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new BrowserChallengeError(`Challenge Anubis reçu depuis ${url} - validation JavaScript navigateur requise${suffix}`);
    }

    let fields: Record<string, string | number>;
    let detectedByteUnit: 'decimal' | 'binary' | null = null;
    if (tracker.fetch.responseType === 'inertia') {
      // Ne pas confondre les compteurs publics de la page avec une session valide.
      const state = cheerio.load(html)('script[data-page][type="application/json"]').first().text();
      const page = parseJsonRecord(state);
      if (!getPath(page, 'props.auth.user.id')) {
        throw new Error('Session non authentifiée. Vérifiez le cookie du tracker.');
      }
      ({ values: fields, byteUnit: detectedByteUnit } = extractJson(page, tracker.fetch.fields));
    } else if (tracker.fetch.responseType === 'json') {
      let json: unknown;
      try {
        json = JSON.parse(html);
      } catch {
        throw new Error('Réponse attendue en JSON, reçu du HTML (mauvais endpoint ?)');
      }
      ({ values: fields, byteUnit: detectedByteUnit } = extractJson(json, tracker.fetch.fields));
    } else {
      ({ values: fields, byteUnit: detectedByteUnit } = extractHtml(html, tracker.fetch.fields));
    }

    // Certains trackers n'affichent que le lien du profil sur la page d'accueil.
    // Le profil peut fournir les premières stats ; on valide après sa lecture.
    const extra = await loadExtra?.();
    if (extra) {
      applyExtraFieldResult(fields, extra);
      detectedByteUnit = extra.byteUnit ?? detectedByteUnit;
    }

    if (!hasExtractedValues(fields)) {
      const dumpPath = writeDebugDump(tracker, url, html, fields);
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new Error(`Aucune donnée extraite depuis ${url} - sélecteurs/regex à ajuster${suffix}`);
    }

    const missingFields = missingExtractedFields(tracker.fetch.fields, fields)
      .filter(field => !(tracker.fetch.responseType === 'inertia' && field === 'ratio' && fields.downloadedBytes === 0));
    if (missingFields.length > 0) {
      const dumpPath = writeDebugDump(tracker, url, html, fields, 'partial');
      console.log(`  [${tracker.name}] Champs manquants: ${missingFields.join(', ')}${dumpPath ? ` - dump: ${dumpPath}` : ''}`);
    }

    // bytesBinary impose le binaire ; sinon l'unité suit le texte (« GB » -> décimal,
    // « GiB » -> binaire). Repli sur le réglage du tracker
    // puis 'binary' si la chaîne ne portait pas d'unité reconnaissable.
    const resolvedByteUnit = detectedByteUnit ?? tracker.dashboard?.byteUnit ?? 'binary';
    options.signal?.throwIfAborted();
    if (options.isCurrent?.()) maybePersistByteUnit(tracker, resolvedByteUnit);

    return {
      id:          tracker.id,
      name:        tracker.name,
      trackerUrl:  tracker.baseUrl,
      status:      'ok',
      lastUpdated: new Date().toISOString(),
      lastLoginAt: session.loggedInAt ? new Date(session.loggedInAt).toISOString() : undefined,
      byteUnit:    resolvedByteUnit,
      fields,
    };
  };

  // Le navigateur et FlareSolverr capturent uniquement la première page secondaire.
  const browserExtra = async (extraHtml?: string): Promise<ExtraFieldResult | null> => {
    const ef = extraFetchList(tracker)[0];
    return ef && extraHtml ? extractAuthenticatedExtraFieldResponse(tracker, ef, extraHtml) : null;
  };

  // Un service peut renvoyer HTTP 200 avec un formulaire de connexion.
  // Une tentative ne réussit qu'après validation de la page et des statistiques.
  const readSolver = async (provider: 'flaresolverr' | 'trawl'): Promise<TrackerStats> => {
    let receivedPage = false;
    try {
      return await measureEngine(tracker.id, provider, options, async () => {
        const solved = await fetchWithSolver(provider, tracker, creds);
        options.signal?.throwIfAborted();
        receivedPage = true;
        if (hasBrowserAuthFailure(tracker, solved.url, solved.html)) {
          throw new Error('Session non authentifiée. Vérifiez le cookie du tracker.');
        }
        const stats = await buildStatsFromHtml(solved.url, solved.html, () => browserExtra(solved.extraHtml));
        console.log(`  [${tracker.name}] Lecture via ${provider} OK`);
        return stats;
      });
    } catch (error) {
      // Comme auparavant, une erreur de lecture HTML ou de compte ne sollicite
      // pas un second service. Seul un échec du premier service ouvre ce repli.
      if (engine === 'auto' && provider === 'flaresolverr' && !receivedPage && !options.signal?.aborted) {
        return readSolver('trawl');
      }
      throw error;
    }
  };

  const automaticSolver = async (): Promise<TrackerStats | null> => {
    try {
      return await readSolver('flaresolverr');
    } catch {
      console.log(`  [${tracker.name}] Échec de la collecte par les services externes`);
      return null;
    }
  };

  // Fast-path curl-impersonate : pour un tracker en mode navigateur disposant d'un
  // cookie de session, on tente d'abord une requête HTTP impersonée (sans Chromium).
  // Si la page est rendue côté serveur et la session valide -> stats directes.
  // Sinon (SPA, session morte, binaire absent) -> on retombe sur le navigateur.
  const tryCurlFastPath = async (): Promise<TrackerStats | null> => {
    if (usesWireGuard(resolveProxyForTracker(tracker.id))) return null;
    if (!fastFetchEnabled()) return null;
    const cookie = buildCookieHeader(tracker);
    if (!cookie) return null;
    const url = resolveUrl(tracker.baseUrl, interpolate(tracker.fetch.url, vars));
    // Pas de userAgent ici : le wrapper curl-impersonate pose déjà un UA Chrome
    // cohérent avec son empreinte TLS. Le surcharger casserait la cohérence.
    const result = await curlImpersonateGet(tracker.id, url, {
      cookie,
      timeoutMs: 30_000,
    }).catch(() => null);
    if (!result || result.status >= 400 || !result.body) return null;
    if (hasFailurePattern(result.body, tracker.login.failurePatterns)) return null;
    if (isAnubisChallenge(result.body)) return null;
    try {
      const stats = await buildStatsFromHtml(url, result.body,
        () => fetchExtraFieldViaCurlCookie(tracker, result.body, cookie, creds));
      if (tracker.fetch.unreadFetch) {
        stats.fields.unreadMessages = await fetchUnreadMessages(tracker, async (unreadUrl) => {
          const unread = await curlImpersonateGet(tracker.id, unreadUrl, {
            cookie,
            timeoutMs: 30_000,
          }).catch(() => null);
          return unread ? { status: unread.status, body: unread.body } : null;
        }, {});
      }
      console.log(`  [${tracker.name}] Fast-path curl-impersonate OK (navigateur evite)`);
      return stats;
    } catch {
      return null;
    }
  };

  // Login + fetch HTTP via curl-impersonate (empreinte TLS de vrai Chrome) : passe
  // le filtrage passif Cloudflare/anti-bot que rejette l'empreinte Node d'axios.
  // Rejoue tout le flux (page CSRF -> POST -> stats) avec un jar de cookies. En cas
  // d'échec/binaire absent -> null, et la voie axios prouvée prend le relais.
  const attemptHttpViaCurl = async (): Promise<TrackerStats | null> => {
    if (usesWireGuard(resolveProxyForTracker(tracker.id))) return null;
    if (!fastFetchEnabled()) { console.log(`  [${tracker.name}] curl: fast-fetch désactivé`); return null; }
    const cfg = tracker.login;
    // V3X accepte le login via son API Next.js, mais /activity reste rendu côté
    // client. Le login+fetch curl ne peut donc pas valider les stats et ajoute
    // seulement une tentative bruyante avant le vrai chemin navigateur.
    if (tracker.id === 'v3x') return null;
    // Le portail renvoie la session complète au login. Éviter la journalisation
    // du corps par curl et vérifier le champ member via le client JSON.
    if ((tracker.baseId ?? tracker.id) === 'pepetorrent') return null;
    // 2FA via page dédiée : non reproduit ici, on laisse la voie axios
    // (doLogin) gérer ce cas.
    if (cfg.otpStep) return null;
    if (cfg.cookieOnly) return null;
    if (!(await CurlSession.available(tracker.curlBinary))) { console.log(`  [${tracker.name}] curl: binaire indisponible`); return null; }
    console.log(`  [${tracker.name}] curl: tentative login via ${tracker.curlBinary || 'curl_chrome116'}`);
    const base = tracker.baseUrl;
    const cvars: Record<string, string> = { username: creds.username, password: creds.password };
    const totpSecret = getTrackerTotpSecret(tracker.id);
    if (totpSecret) {
      const code = generateTotp(totpSecret);
      if (code) {
        cvars.otp = code;
        cvars.totp = code; // alias pour {{totp}} dans le body
      }
    }

    const sess = new CurlSession(tracker.id, tracker.curlBinary);
    try {
      let referer = resolveUrl(base, cfg.url);
      let hiddenInputs: Record<string, string> = {};

      if (cfg.preStep) {
        const preUrl = resolveUrl(base, cfg.preStep.url);
        referer = preUrl;
        const pre = await sess.request(preUrl, { timeoutMs: 30_000 });
        if (!pre || pre.status >= 400 || !pre.body) { console.log(`  [${tracker.name}] curl: preStep échoué status=${pre?.status}`); return null; }
        console.log(`  [${tracker.name}] curl: preStep OK status=${pre.status} len=${pre.body.length} antibot=${isAntiBotPage(pre.body)}`);
        if (isAntiBotPage(pre.body)) { console.log(`  [${tracker.name}] curl: preStep anti-bot`); return null; }
        if (cfg.preStep.includeHiddenInputs) hiddenInputs = extractHiddenInputs(pre.body);
        for (const [key, ext] of Object.entries(cfg.preStep.extract)) {
          const m = new RegExp(ext.regex, 's').exec(pre.body);
          cvars[key] = m?.groups?.['value'] ?? m?.[1] ?? '';
          console.log(`  [${tracker.name}] curl: preStep extract key=${key} found=${!!cvars[key]}`);
          if (!cvars[key]) { console.log(`  [${tracker.name}] curl: preStep token '${key}' introuvable`); return null; }
        }
      }

      for (const preVisitUrl of cfg.preVisitUrls ?? []) {
        await sess.request(resolveUrl(base, preVisitUrl), { timeoutMs: 30_000 }).catch(() => null);
      }

      const bodyObj: Record<string, string> = { ...hiddenInputs };
      for (const [k, v] of Object.entries(cfg.body)) bodyObj[k] = interpolate(v, cvars);
      if (cvars.otp && cfg.otpField && !(cfg.otpField in bodyObj)) bodyObj[cfg.otpField] = cvars.otp;

      const loginUrl = resolveUrl(base, cfg.postUrl ?? cfg.url);
      const isJson = (cfg.contentType ?? 'form') === 'json';
      const data = isJson ? JSON.stringify(bodyObj) : new URLSearchParams(bodyObj).toString();
      const postHeaders: Record<string, string> = {
        'Content-Type': isJson ? 'application/json' : 'application/x-www-form-urlencoded',
        'Origin': new URL(base).origin,
        'Referer': referer,
      };
      // API JSON (Nuxt/C411…) : exiger une réponse JSON, sinon redirection HTML.
      if (isJson) postHeaders['Accept'] = 'application/json';
      if (cfg.csrfHeader && cvars._csrf) postHeaders[cfg.csrfHeader] = cvars._csrf;
      const postRes = await sess.request(loginUrl, {
        method: 'POST',
        data,
        headers: postHeaders,
        timeoutMs: 30_000,
        maxRedirects: isJson ? 0 : undefined,
      });
      if (!postRes) { console.log(`  [${tracker.name}] curl: POST login null`); return null; }
      console.log(`  [${tracker.name}] curl: POST status=${postRes.status} len=${postRes.body.length} 2fa=${isTwoFactorPage(postRes.body)}`);

      // Ne pas enchaîner immédiatement une seconde tentative Axios lorsque le
      // tracker vient de demander de ralentir : cela prolonge le rate-limit.
      if (postRes.status === 429) {
        const dumpPath = writeLoginDebugDump(tracker, loginUrl, postRes.body, {
          reason: 'curl-rate-limited',
          status: postRes.status,
          bodyFieldNames: Object.keys(bodyObj),
        });
        const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
        throw new Error(`${loginHttpError(postRes.status, postRes.body)}${suffix}`);
      }

      if (!isJson && !cfg.mfaStep && hasFailurePattern(postRes.body, cfg.failurePatterns)) {
        const dumpPath = writeLoginDebugDump(tracker, loginUrl, postRes.body, {
          reason: 'curl-login-failed',
          status: postRes.status,
          bodyFieldNames: Object.keys(bodyObj),
        });
        console.log(`  [${tracker.name}] curl: login échoué (formulaire de login retourné) - dump: ${dumpPath}`);
        return null;
      }

      // Flux JSON multi-etapes (MFA TOTP / jeton Bearer) : réponse API pure,
      // pas de page HTML à parser.
      if (isJson && (cfg.mfaStep || cfg.successField || cfg.tokenField)) {
        let resultJson = parseJsonRecord(postRes.body);

        if (cfg.mfaStep && resultJson?.[cfg.mfaStep.triggerField]) {
          if (!cvars.otp) { console.log(`  [${tracker.name}] curl: MFA requise mais pas de TOTP configuré`); return null; }
          const mfaUrl = resolveUrl(base, cfg.mfaStep.url);
          const mfaHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Origin': new URL(base).origin,
            'Referer': referer,
          };
          if (cfg.csrfHeader && cvars._csrf) mfaHeaders[cfg.csrfHeader] = cvars._csrf;
          const mfaRes = await sess.request(mfaUrl, {
            method: 'POST',
            data: JSON.stringify({ [cfg.mfaStep.codeField]: cvars.otp }),
            headers: mfaHeaders,
            timeoutMs: 30_000,
            maxRedirects: 0,
          });
          if (!mfaRes) { console.log(`  [${tracker.name}] curl: MFA POST null`); return null; }
          console.log(`  [${tracker.name}] curl: MFA status=${mfaRes.status} len=${mfaRes.body.length}`);
          resultJson = parseJsonRecord(mfaRes.body);
          const mfaSuccessField = cfg.mfaStep.successField ?? 'success';
          if (!resultJson?.[mfaSuccessField]) {
            console.log(`  [${tracker.name}] curl: MFA échouée, champ "${mfaSuccessField}" absent/false`);
            return null;
          }
        }

        let bearerToken: string | undefined;
        if (cfg.tokenField && resultJson?.[cfg.tokenField]) bearerToken = String(resultJson[cfg.tokenField]);

        const url = resolveUrl(base, interpolate(tracker.fetch.url, cvars));
        const fetchHeaders: Record<string, string> = { Referer: loginUrl };
        if (bearerToken) {
          fetchHeaders['Authorization'] = `Bearer ${bearerToken}`;
          fetchHeaders['Accept'] = 'application/json';
        }
        const fetchRes = await sess.request(url, { headers: fetchHeaders, timeoutMs: 30_000 });
        if (!fetchRes || fetchRes.status >= 400 || !fetchRes.body) { console.log(`  [${tracker.name}] curl: fetch échoué status=${fetchRes?.status}`); return null; }
        console.log(`  [${tracker.name}] curl: fetch OK status=${fetchRes.status} bodyLen=${fetchRes.body.length}`);
        if (hasFailurePattern(fetchRes.body, cfg.failurePatterns)) { console.log(`  [${tracker.name}] curl: failure pattern détecté`); return null; }

        if (cfg.successField) {
          const fetchJson = parseJsonRecord(fetchRes.body);
          if (!fetchJson?.[cfg.successField]) {
            console.log(`  [${tracker.name}] curl: champ JSON "${cfg.successField}" absent/false sur fetch`);
            return null;
          }
        }

        try {
          const stats = await buildStatsFromHtml(url, fetchRes.body,
            () => fetchExtraFieldViaCurl(sess, tracker, fetchRes.body, fetchHeaders, creds));
          if (tracker.fetch.unreadFetch) {
            stats.fields.unreadMessages = await fetchUnreadMessagesViaCurl(sess, tracker, fetchHeaders);
          }
          console.log(`  [${tracker.name}] Login+fetch via curl-impersonate OK (JSON/MFA)`);
          return stats;
        } catch {
          return null;
        }
      }

      // 2FA en deux étapes (Fortify/UNIT3D) : si on a atterri sur la page de challenge
      if (isTwoFactorPage(postRes.body)) {
        if (!cvars.otp) return null; // pas de secret -> repli axios (message clair)
        const token = extractCsrfToken(postRes.body);
        const action = extractFormAction(postRes.body);
        const challengeUrl = action ? resolveUrl(base, action) : resolveUrl(base, 'two-factor-challenge');
        const twoFaBody: Record<string, string> = {
          ...extractHiddenInputs(postRes.body),
          [extractOtpFieldName(postRes.body, cfg.otpField || 'code')]: cvars.otp,
        };
        if (token) twoFaBody['_token'] = token;
        const twoFaRes = await sess.request(challengeUrl, {
          method: 'POST',
          data: new URLSearchParams(twoFaBody).toString(),
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Origin': new URL(base).origin,
            'Referer': challengeUrl,
          },
          timeoutMs: 30_000,
        });
        if (!twoFaRes) return null;
      }

      const url = resolveUrl(base, interpolate(tracker.fetch.url, cvars));
      const fetchRes = await sess.request(url, { headers: { Referer: loginUrl }, timeoutMs: 30_000 });
      if (!fetchRes || fetchRes.status >= 400 || !fetchRes.body) { console.log(`  [${tracker.name}] curl: fetch échoué status=${fetchRes?.status}`); return null; }
      console.log(`  [${tracker.name}] curl: fetch OK status=${fetchRes.status} bodyLen=${fetchRes.body.length}`);
      if (hasFailurePattern(fetchRes.body, cfg.failurePatterns)) { console.log(`  [${tracker.name}] curl: failure pattern détecté`); return null; }
      if (isAnubisChallenge(fetchRes.body)) return null;

      try {
        const stats = await buildStatsFromHtml(url, fetchRes.body,
          () => fetchExtraFieldViaCurl(sess, tracker, fetchRes.body, { Referer: loginUrl }, creds));
        if (tracker.fetch.unreadFetch) {
          stats.fields.unreadMessages = await fetchUnreadMessagesViaCurl(
            sess,
            tracker,
            { Referer: loginUrl },
          );
        }
        console.log(`  [${tracker.name}] Login+fetch via curl-impersonate OK (axios evite)`);
        return stats;
      } catch {
        return null;
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('HTTP 429')) throw error;
      return null;
    } finally {
      sess.dispose();
    }
  };

  const attempt = async (isRetry = false): Promise<TrackerStats> => {
    options.signal?.throwIfAborted();
    if (engine === 'flaresolverr' || engine === 'trawl') return readSolver(engine);

    if (engine === 'browser' || tracker.fetch.mode === 'browser') {
      const auto = engine === 'auto';
      const solverFirst = tracker.fetch.antiBotFallback === 'flaresolverr';
      if (auto && !isRetry) {
        const fast = await tryCurlFastPath();
        if (fast) return fast;
        const viaCurlFull = await attemptHttpViaCurl();
        if (viaCurlFull) return viaCurlFull;
        if (solverFirst) {
          const viaSolver = await automaticSolver();
          if (viaSolver) return viaSolver;
        }
      }
      let expired = false;
      try {
        return await measureEngine(tracker.id, 'browser', options, async () => {
          const result = await fetchWithBrowser(tracker, creds);
          options.signal?.throwIfAborted();
          // La confirmation DOM après hydratation prime sur la coquille initiale.
          if (!result.authConfirmed && hasBrowserAuthFailure(tracker, result.url, result.html)) {
            expired = true;
            const dump = isRetry && writeDebugDump(tracker, new URL(result.url).origin, result.html, {}, 'browser-auth');
            const suffix = dump ? ` - dump: ${dump}` : '';
            throw new Error(`Session navigateur non authentifiée - vérifier les credentials ou valider le challenge dans le profil navigateur${suffix}`);
          }
          return buildStatsFromHtml(result.url, result.html, () => browserExtra(result.extraHtml));
        });
      } catch (error) {
        options.signal?.throwIfAborted();
        if (expired && !isRetry) {
          console.log(`  [${tracker.name}] Session navigateur expirée, re-login...`);
          await closeBrowserSession(tracker.id).catch(() => {});
          await new Promise(resolve => setTimeout(resolve, 3000));
          return attempt(true);
        }
        // Après deux retours sur la page de connexion, conserver le dernier
        // repli du mode automatique sans dépendre du texte de l'erreur.
        if (auto && !solverFirst && (expired || error instanceof BrowserChallengeError)) {
          const viaSolver = await automaticSolver();
          if (viaSolver) return viaSolver;
        }
        throw error;
      }
    }

    // Mode HTTP : un cookie collé doit être tenté avant le login automatisé. Sans
    // cela, les trackers comme C411 ignorent une session navigateur valide et
    // rejouent inutilement un POST de login bloqué par Cloudflare.
    if (!isRetry) {
      const viaCookie = await tryCurlFastPath();
      if (viaCookie) return viaCookie;

      // Sans cookie valide, tenter le login+fetch via curl-impersonate. Si cette
      // voie échoue, poursuivre avec la session Axios historique ci-dessous.
      const viaCurl = await attemptHttpViaCurl();
      if (viaCurl) return viaCurl;
    }

    // Login si nécessaire. Les trackers cookie-only n'ont pas de login par
    // formulaire (leur "session" est le cookie collé) : on saute doLogin, sinon
    // un POST vers la page de login renvoie souvent une erreur (ex. nginx 405
    // sur TR4KER), faisant échouer le tracker alors que le cookie est valide.
    const sessionExpired =
      !session.loggedInAt || Date.now() - session.loggedInAt > SESSION_TTL_MS;

    if (sessionExpired && !tracker.login.cookieOnly) {
      await doLogin(tracker, creds, session);
    }

    // Cookie-only : le login est saute, la session vient uniquement du cookie collé.
    // On l'injecte dans le jar avant le GET (sinon requête non authentifiée).
    if (tracker.login.cookieOnly) {
      await injectStoredCookieIntoJar(tracker, session.jar);
    }

    // Fetch des stats
    const url = resolveUrl(tracker.baseUrl, interpolate(tracker.fetch.url, vars));
    const fetchHeaders: Record<string, string> = {};
    if (session.bearerToken) {
      fetchHeaders['Authorization'] = `Bearer ${session.bearerToken}`;
      fetchHeaders['Accept'] = 'application/json';
    }
    const res  = await session.client.get<string>(url, { responseType: 'text', headers: fetchHeaders });

    if (res.status >= 400) {
      throw new Error(`HTTP ${res.status} lors du fetch de ${url}`);
    }

    // Pour les logins API JSON multi-etapes (C411) : le champ de succès
    // ("authenticated") se vérifie sur la réponse du fetch, pas sur celle du login.
    if (tracker.login.mfaStep && tracker.login.successField) {
      const fetchJson = parseJsonRecord(res.data);
      if (!fetchJson?.[tracker.login.successField]) {
        if (isRetry) {
          const dumpPath = writeDebugDump(tracker, url, res.data, {}, 'fetch-not-authenticated');
          const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
          throw new Error(`Session expirée même après re-login — ${sessionExpiredCause(tracker)}${suffix}`);
        }
        console.log(`  [${tracker.name}] Session expirée, re-login...`);
        invalidateSession(tracker.id);
        session = getSession(tracker.id);
        return attempt(true);
      }
    }

    // Détection session expirée après le fetch
    const failed = hasFailurePattern(res.data, tracker.login.failurePatterns);
    if (failed) {
      if (isRetry) {
        const dumpPath = writeDebugDump(tracker, url, res.data, {}, 'fetch-still-expired');
        const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
        throw new Error(`Session expirée même après re-login — ${sessionExpiredCause(tracker)}${suffix}`);
      }
      console.log(`  [${tracker.name}] Session expirée, re-login...`);
      invalidateSession(tracker.id);
      session = getSession(tracker.id);
      return attempt(true);
    }

    if (isAnubisChallenge(res.data)) {
      const dumpPath = writeDebugDump(tracker, url, res.data, {}, 'anubis');
      const suffix = dumpPath ? ` - dump: ${dumpPath}` : '';
      throw new Error(`Challenge Anubis reçu depuis ${url} - validation JavaScript navigateur requise${suffix}`);
    }

    const stats = await buildStatsFromHtml(url, res.data,
      () => fetchExtraFieldViaAxios(session.client, tracker, res.data, fetchHeaders, creds));

    // MP non lus via requête secondaire (ex. C411) — best-effort, n'invalide pas le tracker.
    if (tracker.fetch.unreadFetch) {
      stats.fields.unreadMessages = await fetchUnreadMessagesViaAxios(session.client, tracker, fetchHeaders);
    }

    return stats;
  };

  try {
    return await attempt();
  } catch (err: unknown) {
    options.signal?.throwIfAborted();
    invalidateSession(tracker.id); // reset pour le prochain cycle
    const siteReachability = await pingTracker(tracker).catch((): SiteReachability => ({ reachable: false, reason: 'network' }));
    return {
      id:          tracker.id,
      name:        tracker.name,
      trackerUrl:  tracker.baseUrl,
      status:      'error',
      error:       friendlyError(err),
      siteReachability,
      lastUpdated: new Date().toISOString(),
      byteUnit:    tracker.dashboard?.byteUnit ?? 'binary',
      fields:      {},
    };
  }
}

export async function fetchAll(
  trackers: TrackerConfig[],
  credentials: Credentials,
): Promise<TrackerStats[]> {
  const enabled = trackers.filter(t => t.enabled !== false);
  return Promise.all(
    enabled.map(tracker => {
      const creds = credentials[tracker.id];
      if (!creds && !hasPasswordlessAccess(tracker)) {
        return Promise.resolve<TrackerStats>({
          id:          tracker.id,
          name:        tracker.name,
          trackerUrl:  tracker.baseUrl,
          status:      'error',
          error:       `Credentials manquants dans credentials.json pour "${tracker.id}"`,
          lastUpdated: new Date().toISOString(),
          byteUnit:    tracker.dashboard?.byteUnit ?? 'binary',
          fields:      {},
        });
      }
      return fetchTracker(tracker, creds ?? { username: '', password: '' });
    }),
  );
}
