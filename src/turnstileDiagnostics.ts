import type { ConsoleMessage, Page, Request, Response } from 'playwright';

// Seuls les codes documentés et les catégories locales peuvent sortir du navigateur.
// https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/
function advice(code: string): string | undefined {
  switch (code) {
    case '110100':
    case '110110':
      return 'Clé de site invalide ou inconnue. Prévenez le gestionnaire du tracker.';
    case '110200':
      return 'Domaine non autorisé. Vérifiez le domaine du tracker avec son gestionnaire.';
    case '110600':
      return 'Délai de validation dépassé. Vérifiez l’heure du système et réessayez.';
    case '110620':
      return 'Délai d’interaction dépassé. Validez la connexion dans votre navigateur.';
    case '200100':
      return 'Vérifiez l’heure du système et le cache du proxy éventuel.';
    case '200500':
      return 'Chargement du cadre impossible. Vérifiez l’accès à challenges.cloudflare.com.';
    default:
      if (/^(300|600)\d{3}$/.test(code)) {
        return 'Vérification refusée. Essayez une connexion manuelle dans votre navigateur.';
      }
  }
}

function resource(request: Request) {
  const url = URL.parse(request.url());
  if (url?.origin !== 'https://challenges.cloudflare.com') return;
  if (request.resourceType() === 'script' && url.pathname.startsWith('/turnstile/')) return 'script';
  if (request.resourceType() === 'document' && url.pathname.startsWith('/cdn-cgi/challenge-platform/')) return 'frame';
}

// Une observation par formulaire. Aucun accès au contenu des réponses ni aux cookies.
export function observeTurnstile(page: Page) {
  let code: string | undefined;
  let failure: string | undefined;

  function inspect(text: string) {
    const match = /\[Cloudflare Turnstile\]\s*Error:\s*(\d{6})(?:\.|\s|$)/i.exec(text);
    if (match && advice(match[1])) code = match[1];
  }
  function onConsole(message: ConsoleMessage) {
    if (message.type() === 'warning' || message.type() === 'error') inspect(message.text());
  }
  function onError(error: Error) {
    inspect(error.message);
  }
  function onFailure(request: Request) {
    const kind = resource(request);
    if (!kind || request.failure()?.errorText === 'net::ERR_ABORTED') return;
    failure = kind === 'script'
      ? 'Échec du chargement du script. Vérifiez l’accès à challenges.cloudflare.com.'
      : 'Chargement du cadre impossible. Vérifiez l’accès à challenges.cloudflare.com.';
  }
  function onResponse(response: Response) {
    const status = response.status();
    // Un 401 peut faire partie de la vérification normale de Cloudflare.
    if (status < 400 || status === 401 || !resource(response.request())) return;
    failure = `Erreur HTTP ${status} lors du chargement. Vérifiez l’accès à challenges.cloudflare.com.`;
  }
  page.on('console', onConsole);
  page.on('pageerror', onError);
  page.on('requestfailed', onFailure);
  page.on('response', onResponse);
  return {
    message() {
      if (code) return `Cloudflare Turnstile (${code}) - ${advice(code)}`;
      if (failure) return `Cloudflare Turnstile - ${failure}`;
      return 'Cloudflare Turnstile - Aucun jeton reçu. Cause inconnue. Vérifiez la connexion dans votre navigateur.';
    },
    stop() {
      page.off('console', onConsole);
      page.off('pageerror', onError);
      page.off('requestfailed', onFailure);
      page.off('response', onResponse);
    },
  };
}
