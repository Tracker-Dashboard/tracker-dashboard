// ─── Config (trackers.json) ───────────────────────────────────────────────────

/** Étape optionnelle avant le login — sert à récupérer un token CSRF */
export interface PreLoginStep {
  url: string;
  /** Extractions via regex avec groupe nommé (?<value>...) */
  extract: Record<string, { regex: string }>;
  includeHiddenInputs?: boolean;
}

export interface LoginConfig {
  url: string;
  /**
   * Cible du POST de login si différente de `url` (ex: page HTML de login vs
   * endpoint API). Si absent, on poste sur `url`. `url` reste utilisé comme
   * Referer/CSRF.
   */
  postUrl?: string;
  method?: 'POST' | 'GET';
  /** 'form' = application/x-www-form-urlencoded  |  'json' = application/json */
  contentType?: 'form' | 'json';
  /**
   * Corps de la requête de login.
   * Placeholders supportés : {{username}}, {{password}}, {{otp}} (code TOTP),
   * et {{nomClé}} pour les valeurs extraites dans preStep (ex: {{_csrf}}).
   */
  body: Record<string, string>;
  /**
   * GET préliminaires (best-effort) avant le login, pour initialiser des cookies
   * (anti-bot, session). Ex: la page de login HTML, un endpoint public.
   */
  preVisitUrls?: string[];
  /**
   * Login API JSON en 2 étapes (ex: C411) : si la réponse JSON du login
   * contient `triggerField` à une valeur truthy, on poste le code TOTP en JSON
   * vers `url` dans le champ `codeField`.
   */
  mfaStep?: {
    url: string;
    triggerField: string;
    codeField: string;
    /** Nom du champ indiquant le succès dans la réponse JSON du POST MFA (défaut: "success"). */
    successField?: string;
  };
  /**
   * Pour les logins API JSON (contentType: 'json') : nom du champ dans la
   * réponse JSON du fetch (`fetch.url`) indiquant que la session est
   * authentifiée. Si absent ou falsy, le login est considéré en échec.
   */
  successField?: string;
  /**
   * Nom du header HTTP à envoyer (sur le POST de login et l'éventuel POST MFA)
   * contenant la valeur extraite par `preStep` dans la variable `_csrf`
   * (ex: "csrf-token" pour C411, extrait de <meta name="csrf-token" content="...">).
   */
  csrfHeader?: string;
  /**
   * Nom du champ dans la réponse JSON de login (après mfaStep le cas échéant)
   * contenant un jeton à injecter en "Authorization: Bearer <jeton>" pour le fetch.
   */
  tokenField?: string;
  /**
   * 2FA en 2 étapes via une page dédiée après le login. Si l'URL
   * atteinte après le POST de login contient `urlContains`, on injecte le code
   * TOTP dans le champ `field` (+ token CSRF si présent) et on repost cette page.
   */
  otpStep?: {
    urlContains: string;
    field: string;
    /**
     * Cible du POST OTP, relative à la page OTP (ex: HD-Forever poste sur
     * `login.php?act=otp`, pas sur l'URL d'atterrissage). Si absent, on poste
     * sur l'URL atteinte après le login.
     */
    action?: string;
    /**
     * Champs statiques additionnels à inclure dans le POST OTP (ex: bouton
     * submit nommé comme `validate_otp` sur HD-Forever). Mergés après les
     * hidden inputs, le champ OTP et le `_token`.
     */
    body?: Record<string, string>;
  };
  /**
   * Nom du champ de formulaire recevant le code 2FA (TOTP).
   * Si défini et qu'un secret TOTP est enregistré pour le tracker, le code
   * courant y est injecté automatiquement (mode HTTP et navigateur).
   * Ex UNIT3D : "two_step_code" ; autres : "code", "otp", "totp", "mfa".
   */
  otpField?: string;
  /** Étape optionnelle pour récupérer un CSRF token avant de poster les credentials */
  preStep?: PreLoginStep;
  /**
   * Chaînes HTML dont la présence indique un échec de login.
   * Vérifiées après le login ET après chaque fetch (session expirée).
   */
  failurePatterns: string[];
  /**
   * Si true : ne JAMAIS soumettre le formulaire de login automatiquement.
   * On s'appuie uniquement sur le cookie de session injecté. Indispensable pour
   * les sites qui plafonnent/bloquent les logins automatises (ex: MyAnonamouse).
   */
  cookieOnly?: boolean;
  /** Consigne affichée dans la configuration pour récupérer le bon cookie de session. */
  cookieInstructions?: string;
}

export interface FieldExtractor {
  // JSON : chemin dot-notation  ex: "response.stats.uploaded"
  path?: string;
  /**
   * JSON : somme de plusieurs chemins numériques (remplace path). Ex TR4KER, dont
   * l'upload affiché = uploaded + bonus_upload. Vide si aucun chemin n'est numérique.
   */
  sumPaths?: string[];
  // HTML : regex avec groupe nommé (?<value>...)
  regex?: string;
  /**
   * HTML : la valeur est le nombre d'occurrences de `regex` (pas de groupe value).
   * Pour les sites qui listent les torrents en seed sans afficher de total (ZXX CLUB).
   */
  count?: boolean;
  /** bytesBinary : les unités affichées KB/GB/Ko utilisent 1024 (ex. NexusPHP). */
  transform?: 'bytes' | 'bytesBinary' | 'number' | 'integer' | 'string';
}

/**
 * Lecture complémentaire des stats via l'API officielle du tracker, avec une clé
 * API propre à l'utilisateur. Ne remplace JAMAIS le login + scrap (seul garant de
 * l'activité sur le site) : les valeurs de l'API écrasent celles du scrap pour les
 * champs qu'elle fournit, le scrap complète le reste. Si le scrap échoue mais que
 * l'API répond, les stats sont affichées avec un avertissement « login en échec ».
 */
/**
 * Source des stats choisie pour un tracker : 'auto' suit le réglage global
 * (« préférer l'API quand elle est disponible »), 'api' / 'scrape' forcent.
 * Le login est fait dans tous les cas.
 */
export type StatSource = 'auto' | 'api' | 'scrape';

export interface ApiFetchConfig {
  /** URL relative à baseUrl, ou absolue. */
  url: string;
  /** Nom de l'en-tête d'authentification (ex: "Authorization", "X-Api-Key"). */
  authHeader?: string;
  /** Valeur de l'en-tête, placeholder {{apiKey}} (ex: "Bearer {{apiKey}}", "token {{apiKey}}"). */
  authFormat?: string;
  /**
   * En-têtes d'authentification multiples (remplace authHeader/authFormat), avec
   * placeholders {{apiKey}} et {{apiUser}}. Ex PTP : { ApiUser: "{{apiUser}}", ApiKey: "{{apiKey}}" }.
   */
  headers?: Record<string, string>;
  /** Le site exige un identifiant API en plus de la clé (ex: ApiUser PTP). */
  requiresApiUser?: boolean;
  /**
   * 'json' (défaut) : extraction par path. 'html' : la clé API authentifie une page
   * HTML classique (ex: index.php de PTP), extraction par regex comme le scrap.
   */
  responseType?: 'json' | 'html';
  /** Extracteurs (path JSON ou regex HTML selon responseType), mêmes noms que fetch.fields. */
  fields: Record<string, FieldExtractor>;
  /** Consigne affichée dans la configuration : où trouver / générer la clé. */
  keyInstructions?: string;
}

export type ExtraFetchConfig = {
  url: string;
  responseType?: 'json' | 'html';
  /** Regex avec groupe nommé (?<value>...), appliquée sur la page principale. */
  idExtract?: { regex: string };
  /** Nom du champ de fields.* alimenté par cette requête (ex: "memberClass"). */
  field: string;
  /**
   * Champs supplémentaires extraits de la MÊME réponse que `field` (une seule requête
   * secondaire). Clé = nom du champ (ex: "memberClass"), valeur = extracteur (path JSON
   * ou regex HTML + transform). Chaque champ est indépendant : un échec d'extraction
   * n'empêche pas les autres.
   */
  extraFields?: Record<string, FieldExtractor>;
  /**
   * Liste paginée sans total affiché (ex. ABN /User/Seeds) : avec `count: true`, le
   * total vaut (dernière page - 1) × lignes par page + lignes de la dernière page.
   * `url` donne la première page ; si `lastPage` n'y trouve rien, une seule page.
   * La page N est demandée en plus seulement si N > 1. Transport HTTP/curl uniquement.
   */
  pagination?: {
    /** Regex (?<value>) du numéro de la dernière page, lue sur la première page. */
    lastPage: string;
    /** URL de la page N : placeholder {{page}} (et {{username}}, {{id}}). */
    pageUrl: string;
    /** Regex (?<value>) du nombre de lignes par page ; à défaut, les lignes de la page 1. */
    perPage?: string;
  };
} & FieldExtractor;

/** Normalise fetch.extraFetch (objet unique ou liste) en liste. */
export function extraFetchList(tracker: { fetch: { extraFetch?: ExtraFetchConfig | ExtraFetchConfig[] } }): ExtraFetchConfig[] {
  const ef = tracker.fetch.extraFetch;
  if (!ef) return [];
  return Array.isArray(ef) ? ef : [ef];
}

export interface FetchStep {
  url: string;
  mode?: 'http' | 'browser';
  /** Repli anti-bot optionnel via le sidecar FlareSolverr avant le navigateur standard. */
  antiBotFallback?: 'flaresolverr';
  responseType: 'json' | 'html';
  fields: Record<string, FieldExtractor>;
  /**
   * Requête secondaire optionnelle pour le compteur de MP non lus, lorsqu'il
   * n'est pas exposé dans la réponse principale (ex. C411 SPA : le stats endpoint
   * api/auth/me ne contient pas les MP, ils sont sur api/messages/unread-count).
   * Exécutée après le fetch principal, avec la même session authentifiée (cookies/token).
   * La valeur extraite (path JSON ou regex HTML + transform) alimente fields.unreadMessages.
   * Best-effort : un échec n'invalide jamais le tracker.
   */
  unreadFetch?: {
    url: string;
    responseType?: 'json' | 'html';
  } & FieldExtractor;
  /**
   * Requête secondaire générique pour un champ absent de la page principale (ex:
   * la classe de membre sur IPTorrents, exposée uniquement sur la page de profil
   * /u/<id> ou /user/<pseudo>). `url` supporte les
   * placeholders {{username}} (toujours disponible, credentials du tracker) et
   * {{id}} (disponible si `idExtract` est fourni, extrait depuis le HTML/JSON de
   * la page principale avant la requête secondaire). Le champ extrait (path JSON
   * ou regex HTML + transform) alimente fields.<field>.
   * Best-effort : un échec n'invalide jamais le tracker.
   * Accepte aussi une liste de requêtes secondaires indépendantes (ex. C411 : seeding
   * sur api/profile/active-seeds ET Zen sur api/tokens/balance). En mode navigateur /
   * FlareSolverr, seule la première entrée est exécutée.
   */
  extraFetch?: ExtraFetchConfig | ExtraFetchConfig[];
}

/** Famille de moteur de tracker — voir ENGINE_TEMPLATES dans trackerTemplates.ts. */
export type EngineId = 'unit3d' | 'gazelle' | 'jsonapi' | 'avistaznetwork' | 'other';

export interface TrackerConfig {
  id: string;
  name: string;
  baseUrl: string;
  /** Anciens hôtes d'annonce encore présents dans les clients BitTorrent. */
  announceHosts?: string[];
  enabled?: boolean;
  /**
   * Duplicata : id du tracker source dont cette entrée reprend la définition
   * technique (login/fetch/engine). Permet d'avoir plusieurs comptes sur un même
   * site. Les champs techniques sont rafraîchis depuis la définition de `baseId`
   * (voir normalizeTrackerConfigs), donc un duplicata d'un tracker intégré hérite
   * des corrections de login amont. Identifiants, cookie, 2FA, stats, planning et
   * notifications restent propres à l'`id` de ce duplicata.
   */
  baseId?: string;
  /**
   * Famille de moteur. Si présent, les blocs login/fetch/dashboard héritent du
   * preset moteur (ENGINE_TEMPLATES) ; les champs déclarés dans ce JSON
   * surchargent le preset (le JSON gagne toujours, champ par champ ;
   * fetch.fields est mergé field par field).
   */
  engine?: EngineId;
  /** En mode expert, login et fetch.fields sont complets, même après suppression de champs. */
  explicitForm?: boolean;
  /** Tracker sans système de ratio (HD-Only, Nostradamus, etc.) */
  ratioless?: boolean;
  /** Profil curl-impersonate autorise pour le login HTTP complet. */
  curlBinary?: 'curl_firefox133' | 'curl_firefox135';
  login: LoginConfig;
  fetch: FetchStep;
  /** Lecture complémentaire via API + clé utilisateur (voir ApiFetchConfig). */
  api?: ApiFetchConfig;
  dashboard?: {
    byteUnit?: 'binary' | 'decimal';
    /** Unité affichée à côté des points bonus (ex. « Zen » pour C411). */
    bonusUnit?: string;
  };
}

export interface AppConfig {
  refreshInterval?: number; // minutes, défaut 15
  trackers: TrackerConfig[];
}

/** credentials.json — séparé de trackers.json, à gitignorer */
export type Credentials = Record<string, { username: string; password: string }>;

// ─── Runtime ─────────────────────────────────────────────────────────────────

export interface TrackerStats {
  id: string;
  name: string;
  trackerUrl?: string;
  status: 'ok' | 'error';
  error?: string;
  /** Résultat d'un ping HTTP sur baseUrl avec motif si injoignable */
  siteReachability?: {
    reachable: boolean;
    /**
     * - 'network'       : échec réseau / TLS / proxy / DNS / timeout
     * - 'http_5xx'      : serveur a répondu mais avec un 5xx (souvent IP bannie ou panne)
     * - 'http_forbidden': 403 / 451 (accès refusé - IP bloquée, geo-block, etc.)
     */
    reason?: 'network' | 'http_5xx' | 'http_forbidden';
    statusCode?: number;
    /** Page de maintenance reconnue dans le texte de l'accueil (lecture en échec uniquement). */
    maintenance?: boolean;
  };
  lastUpdated: string;
  lastLoginAt?: string;
  byteUnit: 'binary' | 'decimal';
  fields: Record<string, string | number>;
  /** Nombre de torrents en seed remonté depuis qBittorrent (host d'annonce -> tracker). null si pas de client mappé. */
  qbitSeeding?: number | null;
  /** Types de clients BitTorrent ayant contribue au seeding ('qbittorrent' | 'rutorrent'), pour l'étiquette. */
  qbitSeedingTypes?: string[];
  /** Incident "connu" manuellement signalé par l'utilisateur (auto-clear sur status=ok) */
  incident?: { acknowledged: boolean; note: string };
  /**
   * Login/scrap en échec alors que l'API a renvoyé les stats : status reste 'ok'
   * (stats affichées) mais le tracker doit être signalé comme en erreur (notif,
   * badge, incident) car c'est le login qui garantit l'activité sur le site.
   */
  loginError?: string;
  /** Résultat de la lecture API (absent si pas de bloc api ou pas de clé). */
  apiStatus?: 'ok' | 'error';
  apiError?: string;
  /** Dernières données OK conservées après un timeout ponctuel du refresh courant. */
  stale?: {
    reason: 'timeout';
    error: string;
    failedAt: string;
    siteReachability?: TrackerStats['siteReachability'];
  };
}
