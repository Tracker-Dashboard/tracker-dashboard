// An explicit native engine URL scopes the qBittorrent-compatible inventory.
export function hydranosEndpoint(url: string) {
  const match = /^(https?:\/\/.+?)\/api\/engines\/([A-Za-z0-9_-]+)$/.exec(url);
  if (!match && url.includes('/api/engines/')) throw Error('Invalid Hydranos engine');
  return match ? { base: match[1], path: '/api/engines/' + match[2] + '/torrents' } : undefined;
}

export function engineHashes(rows: unknown) {
  if (!Array.isArray(rows)) throw Error('Invalid Hydranos inventory');
  return new Set<string>(rows.map(row => {
    if (typeof row?.info_hash !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(row.info_hash))
      throw Error('Invalid Hydranos hash');
    return row.info_hash.toLowerCase();
  }));
}
