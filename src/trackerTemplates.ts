// ─── Templates de moteurs de trackers (mode guidé) ────────────────────────────
// Chaque template encode la structure login + fetch typique d'une famille de
// logiciels de tracker. Les valeurs proviennent des définitions réelles présentes
// dans config/trackers/ (Redacted pour Gazelle, Seedpool/TheOldSchool pour UNIT3D,
// TorrentLeech, MyAnonamouse, C411 pour l'API JSON) — pas de devinette.
//
// Un template fournit des DÉFAUTS pré-remplis dans le formulaire guidé : l'utilisateur
// n'a plus qu'à renseigner nom, URL et identifiants. Il peut tout ajuster ensuite.

import { isDeepStrictEqual } from 'node:util';
import { type TrackerConfig, type EngineId } from './types.js';

export type { EngineId };

export interface EngineTemplate {
  id: EngineId;
  label: string;
  /** Description courte affichée dans le sélecteur du mode guidé. */
  description: string;
  /** Exemples de trackers connus tournant sous ce moteur (aide à la reconnaissance). */
  examples: string[];
  /** Aide spécifique : comment reconnaître ce moteur, où trouver les infos. */
  hint: string;
  /** Fragment de config pré-rempli (login + fetch + options), sans id/name/baseUrl. */
  preset: Pick<TrackerConfig, 'login' | 'fetch'> & Partial<Pick<TrackerConfig, 'curlBinary' | 'ratioless' | 'dashboard' | 'api'>>;
}

const unit3dSpace = String.raw`(?:\s|&nbsp;|&#160;|&#xa0;)*`;
const unit3dNumber = String.raw`\d(?:[\d\s.,]*\d)?`;
const unit3dBytes = String.raw`${unit3dNumber}${unit3dSpace}(?:[KMGTPE]i?B|B)`;
// Suffixe de monnaie optionnel après les points (ex. GenerationFree : « 18 810 G★ »).
// Une unité d'octets reste refusée : Seedpool y affiche son buffer (« 258.79 GiB »).
const unit3dPointsSuffix = String.raw`(?:${unit3dSpace}(?![KMGTPE]i?B\b|B\b)[^<\d\s][^<\d]{0,15}?)?`;

// UNIT3D top-nav.blade.php : une valeur par <li>, après l'icône de son lien.
// Le bloc suivant ne doit jamais fournir la valeur d'un champ vide.
function unit3dStatRegex(name: string, value: string, suffix = ''): string {
  return String.raw`<li\b[^>]*\bclass=["'](?:[^"']*\s)?ratio-bar__${name}(?:\s[^"']*)?["'][^>]*>(?:(?!</li\s*>)[\s\S])*?<i\b[^>]*>[^<]*</i>${unit3dSpace}(?<value>${value})${suffix}${unit3dSpace}</a>`;
}

export const ENGINE_TEMPLATES: Record<EngineId, EngineTemplate> = {
  unit3d: {
    id: 'unit3d',
    label: 'UNIT3D',
    description: 'Moteur moderne très répandu (interface épurée, barre de ratio en haut).',
    examples: ['Seedpool', 'Aither', 'Blutopia', 'GenerationFree', 'TheOldSchool'],
    hint: "Si la page de connexion affiche un formulaire « auth-form » et que ton profil montre une barre Uploaded/Downloaded/Ratio stylée, c'est UNIT3D. Login : ton nom d'utilisateur + mot de passe.",
    preset: {
      login: {
        url: 'login',
        method: 'POST',
        contentType: 'form',
        preStep: {
          url: 'login',
          includeHiddenInputs: true,
          extract: {
            _csrf: { regex: '(?:name="_token"[^>]*?\\svalue="|name="csrf-token"[^>]*?\\scontent=")(?<value>[^"]+)"' },
          },
        },
        body: {
          _token: '{{_csrf}}',
          username: '{{username}}',
          password: '{{password}}',
          remember: 'on',
        },
        failurePatterns: [
          'auth-form__form',
          'type="password"',
          'name="password"',
        ],
      },
      fetch: {
        url: '/',
        responseType: 'html',
        fields: {
          uploadedBytes:   { regex: unit3dStatRegex('uploaded', unit3dBytes), transform: 'bytes' },
          downloadedBytes: { regex: unit3dStatRegex('downloaded', unit3dBytes), transform: 'bytes' },
          ratio:           { regex: unit3dStatRegex('ratio', `${unit3dNumber}|∞`), transform: 'number' },
          seeding:         { regex: unit3dStatRegex('seeding', String.raw`\d+`), transform: 'integer' },
          leeching:        { regex: unit3dStatRegex('leeching', String.raw`\d+`), transform: 'integer' },
          seedBonus:       { regex: unit3dStatRegex('points', unit3dNumber, unit3dPointsSuffix), transform: 'string' },
          bufferBytes:     { regex: unit3dStatRegex('buffer', unit3dBytes), transform: 'bytes' },
          tokens:          { regex: unit3dStatRegex('tokens', String.raw`\d+`), transform: 'integer' },
          // top-nav.blade.php affiche animation.notification uniquement si $hasUnreadPm.
          // Classe du lien + icône envelope : aucun libellé traduit, aucune autre alerte.
          // La durée reste un signal de présence (« au moins un MP »), pas un compteur.
          unreadMessages:  { regex: String.raw`<a\b[^>]*\bclass=["'](?:[^"']*\s)?top-nav--right__icon-link(?:\s[^"']*)?["'][^>]*>(?:(?!</a\s*>)[\s\S])*?<i\b[^>]*\bclass=["'](?:[^"']*\s)?fa-envelope(?:\s[^"']*)?["'][^>]*>\s*</i>(?:(?!</a\s*>)[\s\S])*?<animate\b(?=[^>]*\battributeName=["']r["'])[^>]*\bdur=["'](?<value>\d+(?:\.\d+)?(?:ms|s))["']`, transform: 'string' },
        },
      },
      // API personnelle UNIT3D (GET /api/user, depuis UNIT3D 8.x fin 2024). Les
      // octets arrivent en chaînes formatées (« 297.27 GiB »), le ratio et le bonus
      // en chaînes numériques. Un site plus ancien renvoie 404 : repli sur le scrap.
      api: {
        url: 'api/user',
        authHeader: 'Authorization',
        authFormat: 'Bearer {{apiKey}}',
        fields: {
          uploadedBytes:   { path: 'uploaded', transform: 'bytes' },
          downloadedBytes: { path: 'downloaded', transform: 'bytes' },
          bufferBytes:     { path: 'buffer', transform: 'bytes' },
          ratio:           { path: 'ratio', transform: 'number' },
          seeding:         { path: 'seeding', transform: 'integer' },
          leeching:        { path: 'leeching', transform: 'integer' },
          seedBonus:       { path: 'seedbonus', transform: 'string' },
          hitAndRuns:      { path: 'hit_and_runs', transform: 'integer' },
          memberClass:     { path: 'group', transform: 'string' },
        },
        keyInstructions: "Sur le site : ton profil → Paramètres → API Key (génère-la si besoin). Clé personnelle, ne la partage pas.",
      },
      dashboard: { byteUnit: 'binary' },
    },
  },

  gazelle: {
    id: 'gazelle',
    label: 'Gazelle',
    description: 'Moteur historique (musique/general), pages login.php / index.php.',
    examples: ['Redacted', 'Orpheus', 'BrokenStones', 'HD-Forever'],
    hint: "Si les URLs du site finissent en .php (login.php, index.php) et que tes stats sont en haut de page (Uploaded / Downloaded / Ratio), c'est Gazelle. Login : nom d'utilisateur + mot de passe.",
    preset: {
      login: {
        url: 'login.php',
        method: 'POST',
        contentType: 'form',
        preStep: { url: 'login.php', extract: {}, includeHiddenInputs: true },
        body: {
          username: '{{username}}',
          password: '{{password}}',
          keeplogged: '1',
          login: 'Log in',
        },
        failurePatterns: ['type="password"', 'name="password"'],
      },
      fetch: {
        url: 'index.php',
        mode: 'browser',
        responseType: 'html',
        fields: {
          uploadedBytes:   { regex: 'id="stats_seeding"[^>]*title="Uploaded: (?<value>[^"]+)"', transform: 'bytes' },
          downloadedBytes: { regex: 'id="stats_leeching"[^>]*title="Downloaded: (?<value>[^"]+)"', transform: 'bytes' },
          ratio:           { regex: 'id="stats_ratio"[^>]*title="Ratio: (?<value>[^"]+)"', transform: 'number' },
          // Classe de membre courante, affichée dans le header utilisateur sur la plupart
          // des skins Gazelle (Redacted, Orpheus, Phoenix Project...). Surchargée par site
          // quand le skin diverge (ex: HD-Forever, classe entre parenthèses).
          memberClass:     { regex: 'class="hidden userclass">(?<value>[^<]+)<', transform: 'string' },
        },
        // Nombre de torrents en seed annoncé par le site : récupéré via l'API JSON
        // Gazelle (ajax.php?action=user&id=N -> response.community.seeding). Fiable sur
        // la plupart des skins (HD-Forever, Phoenix Project, Redacted...). L'id utilisateur
        // est extrait de la page principale via le lien `<a href="user.php?id=N"
        // class="username">` présent dans le header. Best-effort, surchargeable par site
        // (ex: Orpheus, dont l'API renvoie un compteur fantôme erroné -> override HTML).
        extraFetch: {
          url: 'ajax.php?action=user&id={{id}}',
          field: 'seeding',
          responseType: 'json',
          idExtract: { regex: 'href="user\\.php\\?id=(?<value>\\d+)" class="username"' },
          path: 'response.community.seeding',
          transform: 'integer',
        },
      },
      dashboard: { byteUnit: 'binary' },
    },
  },

  avistaznetwork: {
    id: 'avistaznetwork',
    label: 'AvistaZ Network',
    description: 'Réseau AvistaZ (Laravel) : page /auth/login avec captcha visuel obligatoire, stats en icônes FontAwesome.',
    examples: ['AvistaZ', 'CinemaZ', 'ExoticaZ', 'PrivateHD'],
    hint: "Si l'URL de login contient /auth/login, qu'un token _token est présent en meta ET en champ caché, et qu'un captcha visuel (image + champ 'captcha') bloque le POST automatique, c'est le réseau AvistaZ. Login impossible à automatiser à cause du captcha : cookieOnly obligatoire (cookie récupéré manuellement une fois, puis réutilisé).",
    preset: {
      login: {
        url: 'auth/login',
        method: 'POST',
        contentType: 'form',
        preStep: {
          url: 'auth/login',
          includeHiddenInputs: true,
          extract: {
            _csrf: { regex: 'name="_token"[^>]*?\\svalue="(?<value>[^"]+)"' },
          },
        },
        body: {
          _token: '{{_csrf}}',
          email_username: '{{username}}',
          password: '{{password}}',
          remember: '1',
        },
        failurePatterns: [
          'name="password"',
          'type="password"',
          'name="captcha"',
          'img-captcha',
        ],
        cookieOnly: true,
      },
      fetch: {
        url: '/',
        mode: 'browser',
        responseType: 'html',
        fields: {
          uploadedBytes:   { regex: 'fa-arrow-up[\\s\\S]{0,40}?</i>\\s*(?<value>[\\d.,]+\\s*[KMGTPE]?i?B)', transform: 'bytes' },
          downloadedBytes: { regex: 'fa-arrow-down[\\s\\S]{0,40}?</i>\\s*(?<value>[\\d.,]+\\s*[KMGTPE]?i?B)', transform: 'bytes' },
          ratio:           { regex: 'fa-signal[\\s\\S]{0,40}?</i>\\s*(?<value>[\\d.,]+)', transform: 'number' },
          bufferBytes:     { regex: 'fa-database[\\s\\S]{0,40}?</i>\\s*(?<value>[\\d.,]+\\s*[KMGTPE]?i?B)', transform: 'bytes' },
          seeding:         { regex: 'Seeding:</a>\\s*(?<value>\\d+)', transform: 'integer' },
          seedBonus:       { regex: 'Bonus:</a>\\s*(?<value>[\\d.,]+)', transform: 'string' },
        },
      },
      dashboard: { byteUnit: 'decimal' },
    },
  },

  jsonapi: {
    id: 'jsonapi',
    label: 'API JSON (avancé)',
    description: 'Tracker exposant une API JSON (login + stats en JSON, ex: C411).',
    examples: ['C411'],
    hint: "À choisir seulement si tu sais que le tracker expose une API JSON (login via /api/auth/login, stats via /api/auth/me…). Les champs s'extraient par chemin (ex: user.uploaded), pas par regex.",
    preset: {
      login: {
        url: 'login',
        postUrl: 'api/auth/login',
        method: 'POST',
        contentType: 'json',
        preStep: {
          url: 'login',
          extract: { _csrf: { regex: '<meta name="csrf-token" content="(?<value>[^"]+)"' } },
        },
        csrfHeader: 'csrf-token',
        body: { username: '{{username}}', password: '{{password}}' },
        successField: 'authenticated',
        failurePatterns: ['"message":"Unauthenticated', '"authenticated":false'],
      },
      fetch: {
        url: 'api/auth/me',
        mode: 'http',
        responseType: 'json',
        fields: {
          uploadedBytes:   { path: 'user.uploaded', transform: 'bytes' },
          downloadedBytes: { path: 'user.downloaded', transform: 'bytes' },
          ratio:           { path: 'user.ratio', transform: 'number' },
        },
      },
      dashboard: { byteUnit: 'decimal' },
    },
  },

  other: {
    id: 'other',
    label: 'Autre / inconnu',
    description: "Le moteur n'est pas dans la liste : formulaire guidé champ par champ, à remplir soi-même.",
    examples: [],
    hint: "On part d'un formulaire de login classique (nom d'utilisateur + mot de passe). Tu ajusteras les champs et les regex de stats selon ton site. Le bouton « Tester » t'aidera à valider.",
    preset: {
      login: {
        url: 'login.php',
        method: 'POST',
        contentType: 'form',
        body: { username: '{{username}}', password: '{{password}}' },
        failurePatterns: ['type="password"', 'name="password"'],
      },
      fetch: {
        url: '/',
        responseType: 'html',
        fields: {
          uploadedBytes:   { regex: '(?<value>[\\d.,]+\\s*[KMGTP]?i?B)', transform: 'bytes' },
          ratio:           { regex: 'Ratio[:\\s]*(?<value>[\\d.,]+)', transform: 'number' },
        },
      },
      dashboard: { byteUnit: 'decimal' },
    },
  },
};

/** Liste publique (pour l'UI) sans les presets volumineux. */
export function listEngines(): Array<Pick<EngineTemplate, 'id' | 'label' | 'description' | 'examples' | 'hint'>> {
  return Object.values(ENGINE_TEMPLATES).map(({ id, label, description, examples, hint }) => ({
    id, label, description, examples, hint,
  }));
}

export function getEngineTemplate(id: string): EngineTemplate | null {
  return (ENGINE_TEMPLATES as Record<string, EngineTemplate>)[id] ?? null;
}

// L'ancien assistant copiait login et fetch sans conserver le moteur. Le serveur
// ajoutait le mode par défaut et ne gardait pas extraFetch. Ne jamais deviner le
// moteur à partir du nom ou de l'adresse d'un tracker personnel.
export function legacyGuidedEngine(config: TrackerConfig): EngineId | undefined {
  if (config.engine || config.api || !config.login || !config.fetch) return;
  for (const { id, preset } of Object.values(ENGINE_TEMPLATES)) {
    if (config.login.url !== preset.login.url || !isDeepStrictEqual(config.login, preset.login)) continue;
    const { extraFetch: _extra, ...fetch } = preset.fetch;
    const expected = { ...fetch, mode: fetch.mode ?? 'browser' };
    if (isDeepStrictEqual(config.fetch, expected)) return id;

    // Avant la refonte de la barre de ratio (#235), les trois champs principaux
    // UNIT3D utilisaient ces expressions. Les valeurs personnelles restent en place.
    if (id !== 'unit3d' || !isDeepStrictEqual({ ...config.fetch, fields: expected.fields }, expected)) continue;
    const fields = config.fetch.fields;
    const prefix = String.raw`[\s\S]*?<i[^>]*>[\s\S]*?</i>\s*(?<value>`;
    const bytes = String.raw`[\d\s.,]+\s*[KMGTPE]?i?B)`;
    if (fields?.uploadedBytes?.regex === 'ratio-bar__uploaded' + prefix + bytes &&
        fields.downloadedBytes?.regex === 'ratio-bar__downloaded' + prefix + bytes &&
        fields.ratio?.regex === 'ratio-bar__ratio' + prefix + String.raw`[\d\s.,]+)`) return id;
  }
}

/**
 * Applique le preset moteur (ENGINE_TEMPLATES) à une config qui déclare `engine`.
 * RÈGLE D'OR : le JSON du tracker gagne TOUJOURS sur le preset, champ par champ.
 * - login / dashboard / curlBinary / ratioless : fusion clé par clé, le JSON gagne.
 * - fetch.fields : MERGE field par field (preset puis JSON) pour qu'un site au skin
 *   modifié surcharge 2 fields sur 9 sans réécrire les 7 autres.
 * - fetch (hors fields) : le JSON gagne clé par clé.
 * Un tracker sans `engine` (ou engine inconnu) est renvoyé inchangé. Idempotent.
 *
 * IMPORTANT : cette fusion est appliquée à la LECTURE des configs
 * (loadTrackerConfigsFromDb), jamais persistée en base — la base ne contient que
 * les surcharges du JSON, le tronc commun reste dans le preset (source unique).
 */
export function applyEnginePreset(config: TrackerConfig): TrackerConfig {
  if (!config.engine) return config;
  const tpl = getEngineTemplate(config.engine);
  if (!tpl) return config;
  const preset = tpl.preset;

  const mergedLogin = config.explicitForm ? config.login : { ...preset.login, ...config.login };
  const mergedFields = config.explicitForm ? config.fetch.fields : {
    ...(preset.fetch?.fields ?? {}),
    ...(config.fetch?.fields ?? {}),
  };
  const mergedFetch = { ...preset.fetch, ...config.fetch, fields: mergedFields };
  const mergedDashboard =
    config.dashboard || preset.dashboard
      ? { ...(preset.dashboard ?? {}), ...(config.dashboard ?? {}) }
      : undefined;

  // Bloc api : hérité du preset, surchargeable champ par champ ; fields mergés.
  const mergedApi = preset.api || config.api
    ? {
        ...(preset.api ?? {}),
        ...(config.api ?? {}),
        fields: { ...(preset.api?.fields ?? {}), ...(config.api?.fields ?? {}) },
      } as TrackerConfig['api']
    : undefined;

  return {
    ...config,
    ...(mergedApi ? { api: mergedApi } : {}),
    curlBinary: config.curlBinary ?? preset.curlBinary,
    ratioless: config.ratioless ?? preset.ratioless,
    login: mergedLogin,
    fetch: mergedFetch,
    ...(mergedDashboard ? { dashboard: mergedDashboard } : {}),
  };
}

/**
 * Détecte le moteur à partir du HTML d'une page (login de préférence) et de l'URL.
 * Heuristiques basées sur des marqueurs distinctifs. Renvoie null si rien de sûr.
 * Volontairement conservateur : mieux vaut « inconnu » qu'un faux positif qui
 * pré-remplirait de mauvaises regex.
 */
export function detectEngineFromHtml(html: string, baseUrl: string): EngineId | null {
  const h = (html || '').toLowerCase();
  const url = (baseUrl || '').toLowerCase();

  // UNIT3D : classe de formulaire très spécifique + Laravel _token.
  if (h.includes('auth-form__form') || (h.includes('name="_token"') && h.includes('unit3d'))) {
    return 'unit3d';
  }
  // Gazelle : le champ "keeplogged" est très spécifique à Gazelle. On exige ce
  // marqueur précis plutôt qu'un simple "login.php + username + password" qui
  // matcherait beaucoup de moteurs maison (IPTorrents, TBDev, XBTit…).
  if (h.includes('name="keeplogged"') || h.includes("name='keeplogged'")) {
    return 'gazelle';
  }
  // UNIT3D (repli) : barre de ratio spécifique. On NE retombe PAS sur un
  // "auth-form" générique seul, trop ambigu.
  if (h.includes('ratio-bar__')) {
    return 'unit3d';
  }
  // AvistaZ Network : variable JS obfusquée "AVISTAZ" propre à la plateforme,
  // combinée au champ email_username pour éviter tout faux positif isolé.
  if (h.includes('var avistaz') && h.includes('name="email_username"')) {
    return 'avistaznetwork';
  }
  return null;
}
