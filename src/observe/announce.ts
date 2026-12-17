import crypto from 'node:crypto';
export function trackerHost(value: string | undefined): string {
  if (!value) return 'unknown';
  try {
    return new URL(value).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return (
      String(value)
        .replace(/^https?:\/\//i, '')
        .split('/')[0]
        .split('?')[0]
        .replace(/^www\./, '')
        .toLowerCase() || 'unknown'
    );
  }
}

export function announceAccountKey(announce: string): { key: string; label: string } {
  const raw = String(announce || '').trim();
  if (!raw) return { key: '', label: '' };
  let token = '';
  let host = trackerHost(raw);
  try {
    const url = new URL(raw);
    if (host === 'unknown') host = url.host;
    for (const name of [
      'passkey',
      'authkey',
      'torrent_pass',
      'auth',
      'apikey',
      'secret',
      'pid',
      'rss_key',
      'key',
    ]) {
      const value = url.searchParams.get(name);
      if (value && value.length >= 8) {
        token = value;
        break;
      }
    }
    if (!token) {
      token =
        url.pathname
          .split('/')
          .filter(Boolean)
          .filter((segment) => /^[A-Za-z0-9]{16,}$/.test(segment))
          .sort((a, b) => b.length - a.length)[0] || '';
    }
  } catch {
    return { key: '', label: '' };
  }
  const basis = token || raw;
  const key = crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16);
  // Libellé masqué : on révèle juste assez de la passkey pour l'identifier. Sans
  // passkey reconnue, on suffixe un fragment du hash pour rester distinct entre comptes.
  const masked = token
    ? token.length <= 8
      ? token
      : `${token.slice(0, 4)}…${token.slice(-4)}`
    : `#${key.slice(0, 6)}`;
  return { key, label: `${host} · ${masked}` };
}
