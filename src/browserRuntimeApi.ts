// Version du contrat HTTP entre tracker-dashboard et son runtime navigateur.
// Augmenter cette valeur uniquement lors d'une modification incompatible de
// l'API du runtime.
export const BROWSER_RUNTIME_API_VERSION = 1;

// Le champ facultatif "challenge" distingue les protections détectées des
// autres erreurs, indépendamment de la langue ou du nom du domaine.
export class BrowserChallengeError extends Error {}

export function isLegacyBrowserChallenge(message: string): boolean {
  return /^(?:challenge (?:anti-bot|anubis)|cloudflare (?:turnstile|challenge)|session non authentifiée : challenge anti-bot)/i.test(message);
}
