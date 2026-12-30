import fs from 'fs';
import path from 'path';
import { chromium, errors, type BrowserContext, type Page } from 'playwright';
import { BrowserChallengeError, type BrowserProxy, wireproxyArgs } from './browserRuntimeApi.js';
import { observeTurnstile } from './turnstileDiagnostics.js';
import { WireGuardError } from './wireguard.js';
import { resolveProxyForTracker, toSshConfig, usesWireGuard } from './proxy.js';
import { getSshLocalEndpoint } from './sshTunnel.js';
import { selectUserAgent } from './userAgent.js';
import { getTrackerCookie, getTrackerTotpSecret, getJsonSetting } from './db.js';
import { parseCookies } from './cookies.js';
import { generateTotp } from './totp.js';
import { type TrackerConfig, extraFetchList } from './types.js';

// ─── Moteur navigateur : Chromium (défaut) ou CloakBrowser (furtif, opt-in) ─────
// CloakBrowser est un Chromium patche qui passe mieux les protections anti-bot.
// Drop-in Playwright : même API launchPersistentContext / newPage / addCookies.
// Chargement dynamique + repli automatique sur Chromium si indisponible/échec,
// pour qu'une install cassée ne bloque jamais l'app.
interface CloakModule {
  launchPersistentContext: (opts: Record<string, unknown>) => Promise<BrowserContext>;
  ensureBinary?: () => Promise<unknown>;
}
let cloakModulePromise: Promise<CloakModule | null> | null = null;
async function loadCloak(): Promise<CloakModule | null> {
  if (!cloakModulePromise) {
    cloakModulePromise = (async () => {
      try {
        const spec = 'cloakbrowser'; // spécifier non littéral -> non résolu à la compilation
        const mod = await import(spec) as unknown as CloakModule;
        return mod;
      } catch (err) {
        console.error('[CloakBrowser] Module indisponible, repli sur Chromium :', err instanceof Error ? err.message : err);
        return null;
      }
    })();
  }
  return cloakModulePromise;
}
// Overrides optionnels fournis par le runtime navigateur externe : ils remplacent
// les lectures DB (cookie, TOTP, moteur, proxy). Quand `overrides` est absent (chemin
// local historique), tout retombe sur la DB et le comportement est strictement identique.
export interface BrowserFetchOverrides {
  cookie?: string;
  totpSecret?: string;
  engine?: string;
  proxy?: BrowserProxy | null;
}

function cloakEnabled(overrides?: BrowserFetchOverrides): boolean {
  const engine = overrides?.engine ?? getJsonSetting('browser_engine', 'chromium' as string);
  return engine === 'cloak';
}

async function injectStoredCookies(tracker: TrackerConfig, context: BrowserContext, overrides?: BrowserFetchOverrides): Promise<void> {
  const raw = overrides ? (overrides.cookie ?? '') : getTrackerCookie(tracker.id);
  if (!raw) return;
  const parsed = parseCookies(raw);
  if (parsed.length === 0) {
    console.warn(`[Cookies] ${tracker.id} : aucun cookie reconnu dans la valeur fournie (format invalide ?)`);
    return;
  }
  // Injection via `url` : Playwright en deduit domaine/chemin.
  // V3X utilise `v3x_sid` sur api.v3x.club alors que l'interface vit sur v3x.club.
  const cookieUrls = tracker.id === 'v3x'
    ? [tracker.baseUrl, 'https://api.v3x.club']
    : [tracker.baseUrl];
  const cookies = parsed.flatMap(c => cookieUrls.map(url => ({
    name: c.name,
    value: c.value,
    url,
    ...(c.secure !== undefined ? { secure: c.secure } : {}),
    ...(c.httpOnly !== undefined ? { httpOnly: c.httpOnly } : {}),
    ...(c.expires !== undefined ? { expires: c.expires } : {}),
  })));
  try {
    await context.addCookies(cookies);
    console.log(`[Cookies] ${tracker.id} : ${cookies.length} cookie(s) injecté(s) (${parsed.map(c => c.name).join(', ')})`);
  } catch (err: unknown) {
    console.warn(`[Cookies] ${tracker.id} : injection échouée - ${err instanceof Error ? err.message : err}`);
  }
}

/**
 * Applique le cookie stocké à un contexte DÉJÀ ouvert (sans le fermer), pour une
 * prise en compte immédiate après enregistrement, sans casser un fetch en cours.
 * Si aucun contexte n'existe, le cookie sera injecté à la prochaine ouverture.
 */
export async function applyStoredCookies(tracker: TrackerConfig): Promise<void> {
  const context = await contexts.get(tracker.id)?.ready;
  if (context) await injectStoredCookies(tracker, context);
}

const PROFILE_DIR = path.join(process.cwd(), 'config', 'browser-profile');

// Trace des étapes du navigateur pour diagnostiquer un login lent ou bloqué.
// BROWSER_TRACE=zxx,ygg (ids de trackers) ou BROWSER_TRACE=* ; inactif par défaut.
const traceStarts = new WeakMap<Page, number>();
function trace(tracker: TrackerConfig, page: Page, step: string): void {
  const wanted = (process.env.BROWSER_TRACE ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!wanted.includes('*') && !wanted.includes(tracker.id.toLowerCase())) return;
  const start = traceStarts.get(page) ?? Date.now();
  if (!traceStarts.has(page)) traceStarts.set(page, start);
  let url = '';
  try { url = page.url(); } catch { /* page fermée */ }
  console.log(`[Trace ${tracker.id}] +${((Date.now() - start) / 1000).toFixed(1)}s ${step} (${url})`);
}
const contexts = new Map<string, { ready: Promise<BrowserContext>; wireproxy: boolean }>();

function resolveUrl(baseUrl: string, relativePath: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  if (/^https?:\/\//.test(relativePath)) return relativePath;
  return new URL(relativePath, base).toString();
}

function interpolate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');
}

function hasFailurePattern(text: string, patterns: string[] = []): boolean {
  return patterns.some(pattern => text.toLowerCase().includes(pattern.toLowerCase()));
}

function isLoginPath(pathname: string): boolean {
  return pathname.includes('login') || pathname.includes('sign-in') || pathname.includes('signin') ||
    /(^|\/)connexion(\/|$)/i.test(pathname); // ZXX CLUB : /connexion/ (et pas /deconnexion/)
}

function isAnubisChallenge(html: string): boolean {
  return html.includes('id="anubis_challenge"') ||
    html.includes('/.within.website/x/cmd/anubis/') ||
    html.includes("Vérification que vous n&#39;êtes pas un robot") ||
    html.includes("Verification que vous n&#39;etes pas un robot");
}

function playwrightProxy(trackerId: string, overrides?: BrowserFetchOverrides): BrowserProxy | undefined {
  // Runtime externe : le proxy est déjà résolu côté app principale (y compris le
  // socks du tunnel SSH), on l'utilise tel quel sans relire la DB ni le tunnel local.
  if (overrides) {
    if (overrides.proxy?.wireproxy && !overrides.proxy.password) throw new WireGuardError('WireGuard · relais non vérifié');
    return overrides.proxy ?? undefined;
  }
  const proxy = resolveProxyForTracker(trackerId);
  if (usesWireGuard(proxy)) throw new WireGuardError('WireGuard · utilisez le runtime local avec Chromium');
  if (!proxy.enabled || !proxy.host || !proxy.port) return undefined;
  // Proxy SSH : on pointe vers le SOCKS5 local du tunnel (établi par ensureProxyReady
  // avant le fetch). Sans tunnel prêt, on sort sans proxy.
  if (proxy.type === 'ssh') {
    const ssh = toSshConfig(proxy);
    const endpoint = ssh ? getSshLocalEndpoint(ssh) : null;
    if (!endpoint) return undefined;
    return { server: `socks5://${endpoint.host}:${endpoint.port}` };
  }
  const server = `${proxy.type}://${proxy.host}:${proxy.port}`;
  return {
    server,
    username: proxy.username || undefined,
    password: proxy.password || undefined,
  };
}

function reserveContext(tracker: TrackerConfig, overrides?: BrowserFetchOverrides) {
  const proxy = playwrightProxy(tracker.id, overrides);
  if (proxy?.wireproxy && cloakEnabled(overrides)) throw new WireGuardError('WireGuard · utilisez le runtime local avec Chromium');
  if (proxy?.wireproxy && !/^https:\/\//i.test(tracker.baseUrl)) throw new WireGuardError('WireGuard · Chromium nécessite HTTPS');
  const existing = contexts.get(tracker.id);
  if (existing && (existing.wireproxy || proxy?.wireproxy)) throw new WireGuardError('WireGuard · navigateur déjà occupé');
  if (existing) return existing;

  // Réserver dès le lancement. Une visite concurrente ne doit ni lancer
  // un second Chromium ni réutiliser un contexte sur une autre route.
  const slot = { ready: launchContext(tracker, proxy, overrides), wireproxy: Boolean(proxy?.wireproxy) };
  contexts.set(tracker.id, slot);
  return slot;
}

async function launchContext(tracker: TrackerConfig, proxy?: BrowserProxy, overrides?: BrowserFetchOverrides): Promise<BrowserContext> {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const userDataDir = proxy?.wireproxy ? '' : path.join(PROFILE_DIR, tracker.id);
  const launchOptions = {
    headless: true,
    userAgent: selectUserAgent(),
    proxy,
    ...(proxy?.wireproxy && { args: wireproxyArgs, executablePath: process.env.CHROMIUM_PATH || undefined }),
    viewport: { width: 1365, height: 900 },
    locale: 'fr-FR',
  };

  let context: BrowserContext | null = null;
  if (cloakEnabled(overrides)) {
    const cloak = await loadCloak();
    if (cloak) {
      try {
        context = await cloak.launchPersistentContext({ userDataDir, ...launchOptions });
        console.log(`[CloakBrowser] Contexte furtif lancé pour ${tracker.id}`);
      } catch (err) {
        console.error(`[CloakBrowser] Échec lancement (${tracker.id}), repli Chromium :`, err instanceof Error ? err.message : err);
        context = null;
      }
    }
  }
  if (!context) {
    context = await chromium.launchPersistentContext(userDataDir, launchOptions);
  }
  try {
    await injectStoredCookies(tracker, context, overrides);
    return context;
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
}

/**
 * V3X : les libellés de « Mon activité » s'affichent avant les valeurs chargées par
 * l'API (points, nombre de seeds). On attend ces valeurs, sans bloquer la lecture
 * si elles n'arrivent pas (ex. aucun seed en cours : pas de badge).
 */
async function waitForV3xActivityValues(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const label = Array.from(document.querySelectorAll('span'))
        .find(span => /^\s*points\s*$/i.test(span.textContent ?? ''));
      const pointsReady = /\d/.test(label?.nextElementSibling?.textContent ?? '');
      const seedsButton = Array.from(document.querySelectorAll('button'))
        .find(button => /Seeds\s+en\s+cours/i.test(button.textContent ?? ''));
      const seedsReady = /\d/.test(seedsButton?.querySelector('span.rounded-full')?.textContent ?? '');
      return pointsReady && seedsReady;
    },
    null,
    { timeout: 15_000 },
  ).catch(() => {});
}

async function waitForAnubis(page: Page): Promise<void> {
  let lastHtml = '';
  for (let i = 0; i < 45; i += 1) {
    const html = await safeContent(page);
    lastHtml = html;
    if (!isAnubisChallenge(html)) return;
    await page.waitForTimeout(1000);
  }
  if (isAnubisChallenge(lastHtml)) {
    throw new BrowserChallengeError('Challenge Anubis encore présent après 45s dans Chromium');
  }
}

async function waitForLiveView(page: Page): Promise<void> {
  await page.waitForFunction(
    () => !document.querySelector('[data-phx-main].phx-loading'),
    null,
    { timeout: 30_000 },
  ).catch(() => {});
}

/**
 * Attend le jeton Turnstile du formulaire de login.
 * Renvoie 'none' sans widget, 'ok' avec un jeton, 'missing' si le widget est resté sans jeton.
 * Le mode géré de Cloudflare peut exiger un clic sur la case : sans jeton après 10 s,
 * on clique dans le widget (l'iframe est dans un shadow root fermé, d'où le clic par
 * coordonnées), puis on attend encore 20 s.
 */
async function waitForTurnstile(page: Page, tracker?: TrackerConfig): Promise<'none' | 'ok' | 'missing'> {
  // .cf-turnstile = rendu implicite ; le rendu explicite (ZXX CLUB : #turnstile-widget)
  // n'a pas cette classe mais pose aussi l'input cf-turnstile-response dans le conteneur.
  const widget = page.locator('.cf-turnstile, input[name="cf-turnstile-response"], iframe[src*="challenges.cloudflare.com"]');
  if (await widget.count() === 0) {
    // Rendu explicite : l'input n'existe qu'une fois api.js chargé. On lui laisse 5 s.
    const explicit = await page.locator('[data-sitekey]').count() > 0
      && await page.locator('script[src*="challenges.cloudflare.com/turnstile"]').count() > 0;
    if (!explicit) return 'none';
    await page.locator('input[name="cf-turnstile-response"]').first()
      .waitFor({ state: 'attached', timeout: 5_000 }).catch(() => {});
  }
  const hasToken = (timeout: number) => page.waitForFunction(
    () => {
      const response = document.querySelector<HTMLInputElement>('input[name="cf-turnstile-response"]');
      return Boolean(response?.value);
    },
    null,
    { timeout },
  ).then(() => true).catch(() => false);

  if (await hasToken(10_000)) return 'ok';

  const box = await page.locator('input[name="cf-turnstile-response"]').first()
    .locator('xpath=..').boundingBox().catch(() => null)
    ?? await page.locator('.cf-turnstile, [data-sitekey]').first().boundingBox().catch(() => null);
  if (box && box.width > 0 && box.height > 0) {
    // Case à cocher : à gauche, sur la première ligne du widget (normal 65 px, compact 140 px).
    const x = box.x + Math.min(30, box.width / 5);
    const y = box.y + Math.min(box.height / 2, 33);
    if (tracker) trace(tracker, page, `Turnstile: no token after 10 s, clicking the widget (${Math.round(x)},${Math.round(y)})`);
    await page.mouse.move(x - 40, y + 15, { steps: 8 }).catch(() => {});
    await page.mouse.move(x, y, { steps: 12 }).catch(() => {});
    await page.waitForTimeout(250);
    await page.mouse.click(x, y, { delay: 80 }).catch(() => {});
    if (await hasToken(20_000)) return 'ok';
  }
  return 'missing';
}

/**
 * Renvoie true si on a détecté un indicateur DOM de session authentifiée pour le tracker.
 * Permet de court-circuiter la détection de failurePatterns sur les SPAs qui affichent
 * une coquille "non connecté" avant hydratation (cas TR4KER).
 */
async function waitForTrackerContent(tracker: TrackerConfig, page: Page): Promise<boolean> {
  if ((tracker.baseId ?? tracker.id) === 'digitalcore') {
    try {
      await page.waitForFunction(
        () => {
          const text = document.body?.innerText ?? '';
          return text.includes('Ratio:') && text.includes('UL:') && text.includes('DL:') && text.includes('Buffer:');
        },
        null,
        { timeout: 30_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if ((tracker.baseId ?? tracker.id) === 'lesaloonv2') {
    try {
      await page.waitForFunction(
        () => {
          const text = document.body?.innerText ?? '';
          return text.includes('Rang') && text.includes('Upload') && text.includes('Download') && text.includes("Pièces d'or");
        },
        null,
        { timeout: 20_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if (tracker.id === 'lesrescapesdeygg') {
    try {
      await page.waitForFunction(
        () => {
          const text = document.body?.innerText ?? '';
          return text.includes('Upload total')
            && /Ratio r[ée]el/i.test(text)
            && text.includes('Sessions tracker actives');
        },
        null,
        { timeout: 20_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if (tracker.id === 'milkie') {
    try {
      await page.waitForFunction(
        () => {
          const text = document.body?.innerText ?? '';
          return text.includes('keyboard_arrow_up') && text.includes('keyboard_arrow_down');
        },
        null,
        { timeout: 20_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if (tracker.id === 'mam') {
    try {
      await page.waitForFunction(
        () => {
          const text = document.body?.innerText ?? '';
          return text.includes('Uploaded') && text.includes('Downloaded') && text.includes('Share ratio');
        },
        null,
        { timeout: 20_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if (tracker.id === 'v3x') {
    return await waitForV3xPage(page) === 'activity';
  }
  if (['kufirc', 'happyfappy', 'empornium'].includes(tracker.id)) {
    try {
      await page.waitForFunction(
        () => {
          const text = document.body?.innerText ?? '';
          return text.includes('Credits') && text.includes('Up') && text.includes('Down') && text.includes('Ratio');
        },
        null,
        { timeout: 20_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if ((tracker.baseId ?? tracker.id) === 'tigersdl') {
    try {
      await page.waitForFunction(
        () => {
          // La V3 expose les statistiques dans les champs du compte, pas mybonus.php.
          return Boolean(document.querySelector('a[href="/logout.php"]'))
            && !document.querySelector('input[name="identity"]')
            && ['tracker_uploaded', 'tracker_downloaded', 'account_seedbonus'].every(id => {
              const input = document.getElementById(id);
              return input instanceof HTMLInputElement && input.readOnly && input.value.trim() !== '';
            });
        },
        null,
        { timeout: 20_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if ((tracker.baseId ?? tracker.id) === 'memphis') {
    try {
      await page.waitForFunction(
        patterns => {
          // Memphis est une SPA : le HTML initial contient les coquilles des vues,
          // puis les valeurs du compte sont injectées après le chargement. Attendre
          // les valeurs extractibles, y compris dans un panneau profil masqué.
          const panel = document.querySelector('#account-health-panel');
          const html = panel?.innerHTML ?? '';
          return patterns.every(pattern => Boolean(pattern && new RegExp(pattern, 's').test(html)));
        },
        ['ratio', 'uploadedBytes', 'downloadedBytes'].map(field => tracker.fetch.fields[field]?.regex),
        { timeout: 30_000 },
      );
      return true;
    } catch {
      return false;
    }
  }
  if ((tracker.baseId ?? tracker.id) !== 'tr4ker') return false;
  try {
    await page.waitForFunction(
      () => {
        const text = document.body?.innerText ?? '';
        return text.includes('RATIO') && text.includes('UPLOAD') && text.includes('DOWNLOAD');
      },
      null,
      { timeout: 60_000 },
    );
    return true;
  } catch {
    return false;
  }
}

async function revealMilkieStats(page: Page): Promise<void> {
  const hasStats = async () => page.evaluate(() => {
    const text = document.body?.innerText ?? '';
    return text.includes('keyboard_arrow_up') && text.includes('keyboard_arrow_down');
  }).catch(() => false);

  await page.waitForFunction(
    () => {
      const text = document.body?.innerText ?? '';
      return text.includes('Browse') || text.includes('Torrents') || Boolean(document.querySelector('app-root')?.children.length);
    },
    null,
    { timeout: 30_000 },
  ).catch(() => {});

  if (await hasStats()) return;

  for (const selector of ['mat-toolbar button', 'button.mat-menu-trigger', 'button[aria-haspopup="menu"]', 'button']) {
    const buttons = page.locator(selector);
    const count = await buttons.count().catch(() => 0);
    for (let i = count - 1; i >= 0; i -= 1) {
      await buttons.nth(i).click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(300);
      if (await hasStats()) return;
    }
  }
}

// Page anti-bot / challenge JS (Cloudflare, DDoS-Guard...) affichée à la place du
// contenu attendu — typiquement quand il manque un cookie cf_clearance ou que l'IP
// de sortie ne correspond pas à celle ayant créé la session.
function looksAntiBot(html: string): boolean {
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

// Le premier DOM de /activity peut être vide avant une redirection côté client.
async function waitForV3xPage(page: Page): Promise<'activity' | 'login' | 'unknown'> {
  const state = await page.waitForFunction(() => {
    if (document.querySelector('input[name="login"]') &&
        document.querySelector('input[name="password"]') &&
        document.querySelector('button[type="submit"]')) return 'login';
    const text = document.body?.innerText ?? '';
    return /Upload/i.test(text)
      && /Download/i.test(text)
      && /Buffer/i.test(text)
      && /Ratio/i.test(text)
      && /Temps de seed/i.test(text)
      && /Points\s*\/\s*h/i.test(text)
      && text.includes('Seeds en cours') ? 'activity' : false;
  }, null, { timeout: 30_000 }).catch(error => {
    if (error instanceof errors.TimeoutError) return null;
    throw error;
  });
  if (!state) return 'unknown';
  try {
    return (await state.jsonValue()) || 'unknown';
  } finally {
    await state.dispose();
  }
}

function extractV3xLoginError(html: string): string | null {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const patterns = [
    /(?:identifiants?|mot de passe|connexion)[^.!?]{0,120}(?:incorrect|invalide|erron[ée]|introuvable)/i,
    /(?:incorrect|invalide|erron[ée]|introuvable)[^.!?]{0,120}(?:identifiants?|mot de passe|connexion)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[0]) return match[0].trim();
  }
  return null;
}

async function submitV3xApiLogin(
  tracker: TrackerConfig,
  credentials: { username: string; password: string },
  page: Page,
): Promise<void> {
  const result = await page.evaluate(
    async ({ username, password }) => {
      try {
        const response = await fetch('https://api.v3x.club/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ login: username, password, remember: true }),
        });
        let data: Record<string, unknown> | null = null;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        return {
          ok: response.ok,
          status: response.status,
          error: typeof data?.error === 'string' ? data.error : '',
          details: typeof data?.details === 'string' ? data.details : '',
          hasUser: Boolean(data?.id || data?.username),
        };
      } catch (err) {
        return {
          ok: false,
          status: 0,
          error: err instanceof Error ? err.message : String(err),
          details: '',
          hasUser: false,
        };
      }
    },
    credentials,
  );

  if (!result.ok || !result.hasUser) {
    const currentUrl = page.url();
    const html = await safeContent(page);
    const dump = writeBrowserDump(tracker, currentUrl, html, 'login-refused');
    const suffix = dump ? ` - dump: ${dump}` : '';
    const detail = result.error || result.details
      ? ` : ${[result.error, result.details].filter(Boolean).join(' - ')}`
      : ` : API login status ${result.status}`;
    throw new Error(`Login V3X échoué${detail}${suffix}`);
  }

  await page.goto(resolveUrl(tracker.baseUrl, tracker.fetch.url), { waitUntil: 'commit', timeout: 45_000 });
  await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await waitForLiveView(page);
  if (!(await waitForTrackerContent(tracker, page))) {
    const currentUrl = page.url();
    const html = await safeContent(page);
    const dump = writeBrowserDump(tracker, currentUrl, html, 'login-refused');
    const suffix = dump ? ` - dump: ${dump}` : '';
    const loginError = extractV3xLoginError(html);
    const detail = loginError ? ` : ${loginError}` : ' : session API acceptée mais activité non authentifiée';
    throw new Error(`Login V3X échoué${detail}${suffix}`);
  }
}

async function waitForAntiBotChallenge(page: Page): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    const html = await safeContent(page);
    // Un formulaire de login avec un widget Turnstile (ZXX CLUB, YGGReborn…) n'est pas
    // une page de challenge : le jeton est attendu plus loin par waitForTurnstile. Sans
    // ce garde-fou, la boucle perdait 20 s sur chaque page de login protégée.
    if (/<input\b[^>]*\btype=["']password["']/i.test(html)) return;
    if (!looksAntiBot(html)) return;
    await page.waitForTimeout(1000);
  }
}

// Dump léger d'une page navigateur pour diagnostic (même dossier que les autres dumps).
function writeBrowserDump(tracker: TrackerConfig, url: string, html: string, reason: string): string | null {
  try {
    const dir = path.join(process.cwd(), 'config', 'debug');
    fs.mkdirSync(dir, { recursive: true });
    const safeId = tracker.id.replace(/[^a-z0-9_-]/gi, '_');
    const htmlPath = path.join(dir, `${safeId}-${reason}-last.html`);
    fs.writeFileSync(htmlPath, html);
    fs.writeFileSync(htmlPath.replace(/\.html$/, '.json'), JSON.stringify({
      trackerId: tracker.id, trackerName: tracker.name, reason, url,
      dumpedAt: new Date().toISOString(), htmlLength: html.length,
    }, null, 2));
    return htmlPath;
  } catch {
    return null;
  }
}

async function safeContent(page: Page): Promise<string> {
  let lastError: unknown;
  for (let i = 0; i < 10; i += 1) {
    try {
      await page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => {});
      return await page.content();
    } catch (err) {
      lastError = err;
      await page.waitForTimeout(500);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function ensureLoggedIn(
  tracker: TrackerConfig,
  credentials: { username: string; password: string },
  page: Page,
  overrides?: BrowserFetchOverrides,
): Promise<void> {
  const v3xPage = tracker.id === 'v3x' ? await waitForV3xPage(page) : null;
  const html = await safeContent(page);
  if (v3xPage === 'unknown') {
    if (looksAntiBot(html)) {
      const url = page.url();
      const dump = writeBrowserDump(tracker, url, html, 'antibot');
      const suffix = dump ? ` - dump: ${dump}` : '';
      throw new BrowserChallengeError(`Challenge anti-bot/Cloudflare reçu depuis ${url} - renouveler les cookies depuis la même IP de sortie${suffix}`);
    }
    throw new Error('V3X : page d’activité ou formulaire de connexion introuvable');
  }
  if (v3xPage === 'activity' || (!v3xPage && !hasFailurePattern(html, tracker.login.failurePatterns ?? []))) {
    trace(tracker, page, 'session already valid, no login needed');
    return;
  }
  trace(tracker, page, 'login page detected, logging in');

  // Mode cookie uniquement : on ne soumet JAMAIS le formulaire (sinon, sur des sites
  // comme MyAnonamouse, chaque tentative crée une session et finit par bloquer le compte).
  // Le cookie injecté ne suffit pas (page de login détectée) -> on ÉCHOUE TOUT DE SUITE
  // avec un message clair + un dump pour diagnostic, au lieu de poursuivre.
  if (tracker.login.cookieOnly) {
    const currentUrl = page.url();
    const dump = writeBrowserDump(tracker, currentUrl, html, 'cookieonly');
    const suffix = dump ? ` - dump: ${dump}` : '';
    if (looksAntiBot(html)) {
      throw new BrowserChallengeError(`Session non authentifiée : challenge anti-bot/Cloudflare affiché malgré le cookie (il manque sans doute un cookie cf_clearance, ou l'IP de sortie diffère de celle qui a créé la session)${suffix}`);
    }
    const matched = tracker.login.failurePatterns.find(p => html.includes(p));
    throw new Error(`Session non authentifiée : page de login détectée (motif "${matched ?? '?'}") malgré le cookie injecté. Causes fréquentes : session liée à l'IP (sortir par la même IP via proxy/SSH), cookie incomplet, ou expiré${suffix}`);
  }

  // Mode dual cookie + credentials : si un cookie a été fourni sans identifiants,
  // on ne tente pas un formulaire vide si cette session est refusée/expirée.
  const storedCookie = overrides ? (overrides.cookie ?? '') : getTrackerCookie(tracker.id);
  if (storedCookie && !credentials.username && !credentials.password) {
    const currentUrl = page.url();
    const dump = writeBrowserDump(tracker, currentUrl, html, 'cookie-session');
    const suffix = dump ? ` - dump: ${dump}` : '';
    throw new Error(`Cookie de session refusé ou expiré ; renseigner username/password ou remplacer le cookie${suffix}`);
  }

  const diagnostics = observeTurnstile(page);
  try {
    await loginWithBrowser(tracker, credentials, page, diagnostics, overrides);
  } finally {
    diagnostics.stop();
  }
}

async function loginWithBrowser(
  tracker: TrackerConfig,
  credentials: { username: string; password: string },
  page: Page,
  diagnostics: ReturnType<typeof observeTurnstile>,
  overrides?: BrowserFetchOverrides,
): Promise<void> {
  const loginUrl = resolveUrl(tracker.baseUrl, tracker.login.url);
  // 'commit' = on attend juste les headers HTTP, puis les waits explicites ci-dessous
  // s'occupent du DOM (plus robuste pour les sites lourds en JS / proxy lent)
  await page.goto(loginUrl, { waitUntil: 'commit', timeout: 45_000 });
  await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => {});
  await waitForAnubis(page);
  await waitForLiveView(page);
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.locator('input').first().waitFor({ timeout: 10_000 }).catch(() => {});
  trace(tracker, page, 'login form loaded');

  if (tracker.id === 'v3x') {
    await submitV3xApiLogin(tracker, credentials, page);
    return;
  }

  for (const [name, template] of Object.entries(tracker.login.body)) {
    const value = interpolate(template, {
      username: credentials.username,
      password: credentials.password,
    });
    const candidates = [
      `input[id="${name}"]`,
      `input[name="${name}"], textarea[name="${name}"], select[name="${name}"], button[name="${name}"]`,
      ['username', 'email', 'login', 'identifier'].includes(name.toLowerCase()) ? 'input[name="identifier"]' : '',
      ['username', 'email', 'login', 'identifier'].includes(name.toLowerCase()) ? 'input[name="username"]' : '',
      ['username', 'email', 'login', 'identifier'].includes(name.toLowerCase()) ? 'input[name="login"]' : '',
      ['username', 'email', 'login', 'identifier'].includes(name.toLowerCase()) ? 'input[name="email"]' : '',
      ['username', 'email', 'login', 'identifier'].includes(name.toLowerCase()) ? 'input[type="email"]' : '',
      ['username', 'email', 'login', 'identifier'].includes(name.toLowerCase()) ? 'input[type="text"]' : '',
      name.toLowerCase().includes('password') ? '#private-key-input' : '',
      name.toLowerCase().includes('password') ? 'input[type="password"]' : '',
    ].filter(Boolean);

    for (const selector of candidates) {
      const input = page.locator(selector);
      if (await input.count() === 0) continue;
      const target = input.first();
      const type = ((await target.getAttribute('type')) ?? 'text').toLowerCase();
      if (type === 'hidden') continue;
      if (type === 'submit' || type === 'button') break; // ex: clé "login" désigne le bouton submit (Gazelle classique), pas un champ à remplir
      if (type === 'checkbox') {
        if (value === 'true' || value === 'on' || value === '1') {
          // Une checkbox de login (ex: "remember me") est souvent stylisee/masquee par
          // du CSS : le clic natif échoue. On ne doit JAMAIS bloquer le login pour ça.
          await target.check({ timeout: 2500 }).catch(async () => {
            // Fallback : cocher directement via le DOM, même si l'élément est invisible.
            await target.evaluate(el => {
              if (el instanceof HTMLInputElement) {
                el.checked = true;
                el.dispatchEvent(new Event('change', { bubbles: true }));
              }
            }).catch(() => { /* non bloquant */ });
          });
        }
        break;
      }
      await target.fill(value, { timeout: 5000 });
      break;
    }
  }

  // 2FA : si un secret TOTP est enregistré, on remplit le champ du code avant submit.
  const totpSecret = overrides ? (overrides.totpSecret ?? '') : getTrackerTotpSecret(tracker.id);
  if (totpSecret) {
    const code = generateTotp(totpSecret);
    if (code) {
      const otpFieldName = tracker.login.otpField || tracker.login.otpStep?.field;
      const otpCandidates = [
        otpFieldName ? `input[name="${otpFieldName}"]` : '',
        'input[name="two_step_code"]', // UNIT3D
        'input[name="code"]',
        'input[name="otp"]',
        'input[name="totp"]',
        'input[name="mfa"]',
        'input[name="token"]',
        'input[autocomplete="one-time-code"]',
        'input[inputmode="numeric"]',
      ].filter(Boolean);
      for (const selector of otpCandidates) {
        const input = page.locator(selector);
        if (await input.count() === 0) continue;
        const target = input.first();
        const type = ((await target.getAttribute('type')) ?? 'text').toLowerCase();
        if (type === 'hidden') continue;
        if (!(await target.isVisible().catch(() => false))) continue;
        await target.fill(code, { timeout: 5000 }).catch(() => {});
        break;
      }
    }
  }

  await waitForLiveView(page);
  trace(tracker, page, 'fields filled, waiting for Turnstile');
  const turnstile = await waitForTurnstile(page, tracker);
  trace(tracker, page, `Turnstile: ${turnstile}`);
  if (turnstile === 'missing') {
    // Le formulaire peut contenir des identifiants. Ne pas en enregistrer le HTML.
    throw new BrowserChallengeError(diagnostics.message());
  }
  if (['kufirc', 'happyfappy', 'empornium'].includes(tracker.id)) {
    await page.waitForFunction(
      () => {
        const cinfo = document.querySelector<HTMLInputElement>('#cinfo, input[name="cinfo"]');
        return !cinfo || (cinfo.value.length > 0 && cinfo.value !== 'auth');
      },
      null,
      { timeout: 5_000 },
    ).catch(() => {});
  }
  await page.waitForTimeout(250);

  const loginFieldNames = Object.keys(tracker.login.body).map(name => name.toLowerCase());
  const invalidFields = await page.locator('input:invalid').evaluateAll((inputs, expectedNames) => inputs
    .filter(input => {
      const el = input as HTMLInputElement;
      const style = window.getComputedStyle(el);
      const visible = style.visibility !== 'hidden' &&
        style.display !== 'none' &&
        el.getClientRects().length > 0;
      const fieldName = (el.name || el.id || el.type || '').toLowerCase();
      return visible && !el.disabled && expectedNames.includes(fieldName);
    })
    .map(input => {
      const el = input as HTMLInputElement;
      return el.name || el.id || el.type || 'input';
    }), loginFieldNames).catch(() => []);
  if (invalidFields.length > 0) {
    throw new Error(`Formulaire login invalide (${invalidFields.join(', ')}) - vérifier le format des identifiants`);
  }

  const submit = page.locator('form button[type="submit"]:visible, form input[type="submit"]:visible, button[type="submit"]:visible, input[type="submit"]:visible');
  if (await submit.count() > 0) {
    const button = submit.first();
    await button.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(
      element => !(element instanceof HTMLButtonElement || element instanceof HTMLInputElement) || !element.disabled,
      await button.elementHandle(),
      { timeout: 10_000 },
    ).catch(() => {});
    trace(tracker, page, 'clicking the login button');
    await button.click({ timeout: 10_000 });
  } else {
    await page.keyboard.press('Enter');
  }
  await page.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => {});
  const leftLogin = await page.waitForURL(url => !isLoginPath(url.pathname), { timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  trace(tracker, page, `after submit, left login page=${leftLogin}`);
  if (!leftLogin && isLoginPath(new URL(page.url()).pathname)) {
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForURL(url => !isLoginPath(url.pathname), { timeout: 15_000 }).catch(() => {});
  }
  if (isLoginPath(new URL(page.url()).pathname)) {
    await page.locator('form').first().evaluate(form => {
      if (form instanceof HTMLFormElement) form.requestSubmit();
    }).catch(() => {});
    await page.waitForURL(url => !isLoginPath(url.pathname), { timeout: 15_000 }).catch(() => {});
  }
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await waitForAnubis(page);
  await waitForLiveView(page);
  trace(tracker, page, 'login done');

  // ── 2FA en deux étapes : page de challenge après le mot de passe ────────────
  if (totpSecret) {
    const postHtml = await safeContent(page);
    const otpFieldName = tracker.login.otpField || tracker.login.otpStep?.field;
    const onTwoFa = /two-factor-challenge/i.test(page.url()) ||
      /two-factor-challenge/i.test(postHtml) ||
      /Two[\s-]?Factor Authentication/i.test(postHtml) ||
      /One Time Password/i.test(postHtml) ||
      (/name=["']code["']/i.test(postHtml) && /recovery_code/i.test(postHtml)) ||
      (otpFieldName ? new RegExp(`name=["']${otpFieldName}["']`, 'i').test(postHtml) : false);
    if (onTwoFa) {
      const code = generateTotp(totpSecret);
      if (code) {
        for (const s of [otpFieldName ? `input[name="${otpFieldName}"]` : '', 'input[name="code"]', 'input[name="two_step_code"]', 'input[name="otp"]', 'input[name="totp"]', 'input[autocomplete="one-time-code"]', 'input[inputmode="numeric"]', 'input[type="tel"]', '#code'].filter(Boolean)) {
          const inp = page.locator(s);
          if (await inp.count() === 0) continue;
          const t = inp.first();
          if (!(await t.isVisible().catch(() => false))) continue;
          await t.fill(code, { timeout: 5000 }).catch(() => {});
          break;
        }
        const genericOtp = page.locator('form input:visible:not([type="hidden"]):not([type="password"]):not([type="submit"]):not([name="username"]):not([name="email"])');
        if (await genericOtp.count() === 1) {
          const current = await genericOtp.first().inputValue().catch(() => '');
          if (!current) await genericOtp.first().fill(code, { timeout: 5000 }).catch(() => {});
        }
        const submit2 = page.locator('form button[type="submit"]:visible, button[type="submit"]:visible, input[type="submit"]:visible');
        if (await submit2.count() > 0) await submit2.first().click({ timeout: 10_000 }).catch(() => {});
        else await page.keyboard.press('Enter').catch(() => {});
        await page.waitForLoadState('domcontentloaded', { timeout: 20_000 }).catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
        await waitForLiveView(page);
      }
    }
  }
}

export async function fetchWithBrowser(
  tracker: TrackerConfig,
  credentials: { username: string; password: string },
  overrides?: BrowserFetchOverrides,
): Promise<{ html: string; url: string; authConfirmed: boolean; extraHtml?: string }> {
  const slot = reserveContext(tracker, overrides);
  let page: Page | undefined;
  try {
    const context = await slot.ready;
    page = await context.newPage();
    const url = resolveUrl(tracker.baseUrl, interpolate(tracker.fetch.url, {
      username: credentials.username,
      password: credentials.password,
    }));
    trace(tracker, page, `start, opening ${url}`);
    await page.goto(url, { waitUntil: 'commit', timeout: 45_000 });
    await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => {});
    await waitForAnubis(page);
    await waitForAntiBotChallenge(page);
    await waitForLiveView(page);
    trace(tracker, page, 'première page chargée');
    await ensureLoggedIn(tracker, credentials, page, overrides);
    // V3X est déjà sur /activity, y compris après submitV3xApiLogin.
    if (tracker.id !== 'v3x') {
      await page.goto(url, { waitUntil: 'commit', timeout: 45_000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => {});
      await waitForAnubis(page);
      await waitForAntiBotChallenge(page);
      await waitForLiveView(page);
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    }
    if (tracker.id === 'nostradamus') {
      // Activity est rendu côté client via Phoenix LiveView - on attend que
      // l'écran "Chargement de l'activité..." disparaisse avant de lire le HTML
      await page.waitForFunction(
        () => !document.getElementById('activity-loading-state'),
        null,
        { timeout: 30_000 },
      ).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    }
    if (tracker.id === 'c411') {
      await page.getByText(/Envoy|Ratio|T[ée]l[ée]charg/i).first().waitFor({ timeout: 20_000 }).catch(() => {});
    }
    if (tracker.id === 'milkie') {
      await revealMilkieStats(page);
    }
    trace(tracker, page, 'stats page loaded');
    const authConfirmed = await waitForTrackerContent(tracker, page);
    if (tracker.id === 'v3x' && authConfirmed) {
      await waitForV3xActivityValues(page);
    }
    // Chromium enveloppe le JSON dans une page HTML. Comme pour la page
    // secondaire, ne lire que le texte du corps dans ce cas.
    const html = tracker.fetch.responseType === 'json'
      ? await page.locator('body').innerText()
      : await safeContent(page);
    const primaryUrl = page.url();

    let extraHtml: string | undefined;
    // Navigateur : seule la première requête secondaire est exécutée.
    const ef = extraFetchList(tracker)[0];
    if (ef) {
      try {
        const vars: Record<string, string> = { username: credentials.username };
        if (ef.idExtract) {
          const idMatch = new RegExp(ef.idExtract.regex, 's').exec(html);
          const id = idMatch?.groups?.['value'];
          if (id) vars.id = id;
        }
        if (!ef.idExtract || vars.id) {
          const extraUrl = resolveUrl(tracker.baseUrl, interpolate(ef.url, vars));
          await page.goto(extraUrl, { waitUntil: 'commit', timeout: 45_000 });
          await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => {});
          await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
          // Une navigation Playwright vers du JSON enveloppe la réponse dans une page
          // HTML (<pre>...</pre>). Conserver le texte brut pour permettre l'extraction
          // par chemin JSON ; garder le DOM rendu pour les extraFetch HTML/SPA.
          const responseType = ef.responseType ?? (ef.path ? 'json' : 'html');
          extraHtml = responseType === 'json'
            ? await page.locator('body').innerText()
            : await safeContent(page);
        }
      } catch {
        // Best-effort : la page secondaire (ex. classe de membre) ne doit jamais
        // invalider le fetch principal, déjà capture dans `html`.
      }
    }

    return { html, url: primaryUrl, authConfirmed, extraHtml };
  } finally {
    await page?.close().catch(() => {});
    // Fermer le contexte (= le process Chromium) après chaque fetch. Sinon, avec
    // beaucoup de trackers en mode navigateur, les contextes s'accumulent en mémoire
    // (1 Chromium par tracker) et l'app rame. Le profil persiste sur disque (cookies
    // conserves), on le relance juste au prochain cycle. Max simultané = REFRESH_CONCURRENCY.
    if (contexts.get(tracker.id) === slot) await closeBrowserSession(tracker.id);
  }
}

/**
 * Récupère le HTML brut d'une URL via un navigateur ÉPHÉMÈRE (contexte non
 * persistant, sans profil ni cookies), pour la détection de moteur quand le GET
 * HTTP échoue (Cloudflare/JS). Aucun login, aucune session : usage strictement
 * lecture-seule d'une page publique (ex: page de login). Best-effort : renvoie '' en cas d'échec.
 */
export async function fetchRawHtmlWithBrowser(url: string, trackerId = '__detect__', overrides?: BrowserFetchOverrides): Promise<string> {
  const contextOptions = {
    userAgent: selectUserAgent(),
    viewport: { width: 1365, height: 900 },
    locale: 'fr-FR',
  };
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    const proxy = playwrightProxy(trackerId, overrides);
    if (proxy?.wireproxy && !/^https:\/\//i.test(url)) throw new WireGuardError('WireGuard · Chromium nécessite HTTPS');
    browser = await chromium.launch({
      headless: true, proxy,
      ...(proxy?.wireproxy && { args: wireproxyArgs, executablePath: process.env.CHROMIUM_PATH || undefined }),
    });
    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'commit', timeout: 45_000 });
    await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => {});
    await waitForAnubis(page).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    return await safeContent(page);
  } catch (error) {
    if (error instanceof WireGuardError || overrides?.proxy?.wireproxy) throw new WireGuardError('WireGuard · lecture Chromium impossible');
    return '';
  } finally {
    await browser?.close().catch(() => {});
  }
}

export async function closeBrowserSessions(): Promise<void> {
  await Promise.all([...contexts.keys()].map(closeBrowserSession));
}

export async function closeBrowserSession(trackerId: string): Promise<void> {
  const slot = contexts.get(trackerId);
  if (!slot) return;
  contexts.delete(trackerId);
  await slot.ready.then(context => context.close()).catch(() => {});
}

/**
 * Reset complet du profil navigateur d'un tracker : ferme le contexte en mémoire
 * PUIS supprimé le profil persistant sur disque (cookies, localStorage, cache).
 * Le prochain fetch repartira d'une session navigateur vierge.
 */
export async function resetBrowserProfile(trackerId: string): Promise<void> {
  await closeBrowserSession(trackerId).catch(() => {});
  const dir = path.join(PROFILE_DIR, trackerId);
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
}
