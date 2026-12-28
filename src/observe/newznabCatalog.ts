// Public metadata only. Never take the upstream URL from a Prowlarr import.
export const bridgeSites = [
  { id: 'nzbking', name: 'NZBKing', host: 'nzbking.com' },
] as const;
export const basePath = (id: string) => '/newznab/' + id;
export function bridgeHost(base: unknown) {
  if (typeof base !== 'string') return;
  try {
    const path = new URL(base).pathname.replace(/\/$/, '');
    return bridgeSites.find(p => path === basePath(p.id))?.host;
  } catch { return; }
}
