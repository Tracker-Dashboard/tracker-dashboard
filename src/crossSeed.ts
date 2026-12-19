export interface CrossSeedInstanceConfig {
  id: string;
  label: string;
  provider?: 'cross-seed' | 'qui';
  baseUrl: string;
  clientIds: string[];
  clientId?: string;
  markers: string[];
  enabled: boolean;
}

export const DEFAULT_CROSS_SEED_MARKERS = ['cross-seed-link', 'cross-seed'];

export function normalizeCrossSeedMarkers(value: unknown, provider?: CrossSeedInstanceConfig['provider']): string[] {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  const markers = raw
    .map(marker => String(marker).trim().toLowerCase())
    .filter(Boolean);
  if (!markers.length && provider === 'qui') return ['cross-seed'];
  return [...new Set(markers.length ? markers : DEFAULT_CROSS_SEED_MARKERS)];
}

export function normalizeCrossSeedClientIds(instance: { clientIds?: unknown; clientId?: unknown }): string[] {
  const raw = Array.isArray(instance.clientIds)
    ? instance.clientIds
    : [instance.clientId];
  return [...new Set(raw.map(clientId => String(clientId ?? '').trim()).filter(Boolean))];
}

function matchesMarker(value: string, marker: string): boolean {
  return value === marker || value.endsWith(`.${marker}`);
}

export function detectCrossSeed(
  instances: CrossSeedInstanceConfig[],
  clientId: string,
  category: unknown,
  tags: unknown,
): { isCrossSeed: boolean; crossSeedInstanceIds: string[] } {
  const normalizedCategory = String(category ?? '').trim().toLowerCase();
  const normalizedTags = (Array.isArray(tags) ? tags : String(tags ?? '').split(','))
    .map(tag => String(tag).trim().toLowerCase())
    .filter(Boolean);

  const ids = instances
    .filter(instance => instance.enabled && normalizeCrossSeedClientIds(instance).includes(clientId))
    .filter(instance => normalizeCrossSeedMarkers(instance.markers, instance.provider).some(marker => (
      matchesMarker(normalizedCategory, marker)
      || normalizedTags.some(tag => matchesMarker(tag, marker))
    )))
    .map(instance => instance.id);
  // A shared tag is evidence of cross-seeding, not of which service injected it.
  return { isCrossSeed: ids.length > 0, crossSeedInstanceIds: ids.length === 1 ? ids : [] };
}

export function detectCrossSeedInstanceIds(
  instances: CrossSeedInstanceConfig[],
  clientId: string,
  category: unknown,
  tags: unknown,
): string[] {
  return detectCrossSeed(instances, clientId, category, tags).crossSeedInstanceIds;
}

export function cleanCrossSeedBaseUrl(value: unknown, qui = false): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return '';
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    if (qui) url.pathname = url.pathname.replace(/\/cross-seed$/, '');
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}
