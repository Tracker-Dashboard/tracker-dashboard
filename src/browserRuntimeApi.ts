import { createHash, createHmac } from 'node:crypto';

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

// Le mot de passe n'est jamais envoyé dans le payload du runtime. Le nonce
// identifie une instance et ne donne aucun droit d'accès à lui seul.
export function relayPassword(token: string, nonce: string) {
  return createHmac('sha256', token).update('wireproxy/' + nonce).digest('hex');
}

export function relayProof(password: string) {
  return createHash('sha256').update(password).digest('hex');
}

export const wireproxyArgs = [
  '--disable-background-networking', '--disable-quic', '--disable-dns-prefetch',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--proxy-bypass-list=<-loopback>',
];

export type BrowserProxy = { server: string; username?: string; password?: string; wireproxy?: boolean };
