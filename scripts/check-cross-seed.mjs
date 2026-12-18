import {
  cleanCrossSeedBaseUrl,
  detectCrossSeedInstanceIds,
  normalizeCrossSeedClientIds,
  normalizeCrossSeedMarkers,
} from '../dist/crossSeed.js';

const instances = [
  { id: 'main', label: 'cross-seed principal', baseUrl: 'http://cross-seed:2468', clientIds: ['qbit-main', 'qbit-other'], markers: ['cross-seed-link', 'cross-seed'], enabled: true },
  { id: 'other', label: 'cross-seed secondaire', baseUrl: 'http://cross-seed-2:2468', clientIds: ['qbit-other'], markers: ['secondary-cross-seed'], enabled: true },
  { id: 'disabled', label: 'désactivé', baseUrl: 'http://disabled:2468', clientIds: ['qbit-main'], markers: ['cross-seed-link'], enabled: false },
];

const linked = detectCrossSeedInstanceIds(instances, 'qbit-main', 'cross-seed-link', []);
if (linked.join(',') !== 'main') throw new Error(`linkCategory detection failed: ${linked.join(',')}`);

const duplicated = detectCrossSeedInstanceIds(instances, 'qbit-main', 'Movies.cross-seed', []);
if (duplicated.join(',') !== 'main') throw new Error(`duplicate category detection failed: ${duplicated.join(',')}`);

const tagged = detectCrossSeedInstanceIds(instances, 'qbit-other', '', ['secondary-cross-seed']);
if (tagged.join(',') !== 'other') throw new Error(`tag detection failed: ${tagged.join(',')}`);

const shared = detectCrossSeedInstanceIds(instances, 'qbit-other', 'cross-seed-link', []);
if (shared.join(',') !== 'main') throw new Error(`multi-client detection failed: ${shared.join(',')}`);

if (normalizeCrossSeedClientIds({ clientId: 'legacy-client' }).join(',') !== 'legacy-client') {
  throw new Error('legacy single-client settings must migrate transparently');
}

if (normalizeCrossSeedMarkers([]).join(',') !== 'cross-seed-link,cross-seed') {
  throw new Error('default cross-seed markers are missing');
}

if (cleanCrossSeedBaseUrl('http://cross-seed:2468/?apikey=secret#fragment') !== 'http://cross-seed:2468') {
  throw new Error('cross-seed base URL must discard secrets and fragments');
}

if (cleanCrossSeedBaseUrl('file:///config/cross-seed.db') !== '') {
  throw new Error('cross-seed base URL must only accept HTTP(S)');
}



const qui = { ...instances[0], id: 'qui', provider: 'qui', markers: ['qui-added'] };
if (cleanCrossSeedBaseUrl('https://example.org/prefix/cross-seed/?q=1', true) !== 'https://example.org/prefix') throw Error('qui base path');
if (cleanCrossSeedBaseUrl('https://user:pw@example.org', true)) throw Error('credentials in URL');
if (detectCrossSeedInstanceIds([...instances, qui], 'qbit-main', '', 'foo, QUI-added').join() !== 'qui') throw Error('qui tag');
if (detectCrossSeedInstanceIds([...instances, qui], 'qbit-main', 'Films.cross-seed', 'qui-added').length) throw Error('ambiguous category and tag');
if (detectCrossSeedInstanceIds([instances[0], { ...qui, markers: ['cross-seed'] }], 'qbit-main', '', 'cross-seed').length) throw Error('shared tag');
if (cleanCrossSeedBaseUrl('http://cross-seed', true) !== 'http://cross-seed') throw Error('preserve hostname');
if (normalizeCrossSeedMarkers([], 'qui').join() !== 'cross-seed') throw Error('qui marker default');
console.log('cross-seed and qui OK: compatibility, multi-client tags, collisions and safe URLs.');
