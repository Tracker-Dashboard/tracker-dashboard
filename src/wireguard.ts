import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { open, seal } from './observe/transport.js';

export class WireGuardError extends Error {}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new WireGuardError(message);
}

const fields = {
  Interface: ['Address', 'PrivateKey', 'DNS', 'MTU'],
  Peer: ['PublicKey', 'PresharedKey', 'Endpoint', 'AllowedIPs', 'PersistentKeepalive'],
};
const invalid = 'WireGuard · section ou directive inconnue, répétée ou interdite';
const endpointError = 'WireGuard · Endpoint public et port UDP valide requis';
const profileError = 'WireGuard · importez un profil client .conf (16 Kio maximum)';
const denied = new BlockList();
for (const subnet of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [addr, bits] = subnet.split('/');
  denied.addSubnet(addr, Number(bits), isIP(addr) === 6 ? 'ipv6' : 'ipv4');
}

function publicAddress(ip: string) {
  const family = isIP(ip);
  check((family === 4 || (family === 6 && /^[23][\da-f]{3}:/i.test(ip))) &&
    !ip.includes('%') && !denied.check(ip, family === 4 ? 'ipv4' : 'ipv6'), endpointError);
  return family === 6 ? '[' + ip + ']' : ip;
}

const nonUnicast = new BlockList();
nonUnicast.addSubnet('0.0.0.0', 8);
nonUnicast.addSubnet('127.0.0.0', 8);
nonUnicast.addSubnet('224.0.0.0', 3);
nonUnicast.addSubnet('::', 127, 'ipv6');
const mapped = new BlockList();
mapped.addSubnet('::ffff:0:0', 96, 'ipv6');
nonUnicast.addSubnet('ff00::', 8, 'ipv6');

function tunnelFamily(ip: string) {
  const family = isIP(ip);
  if (!family || (family === 6 && mapped.check(ip, 'ipv6')) || nonUnicast.check(ip, family === 4 ? 'ipv4' : 'ipv6')) return 0;
  return family;
}

function integer(value: string, min: number, max: number) {
  return /^(0|[1-9]\d{0,4})$/.test(value) && Number(value) >= min && Number(value) <= max;
}

function split(value = '') {
  return value.split(',').map(part => part.trim());
}

// Une liste blanche par section. Les commentaires, l'ordre et le texte du fichier
// d'origine ne font jamais partie de la configuration générée.
export function parseWireGuard(input: unknown) {
  check(typeof input === 'string' && input.length && Buffer.byteLength(input) <= 16_384, profileError);
  const values: Record<string, string> = Object.create(null);
  let section: keyof typeof fields | undefined;
  for (const raw of input.split(/\r?\n/)) {
    const line = raw.split('#', 1)[0].trim();
    if (!line) continue;
    if (line === '[Interface]' && !section) section = 'Interface';
    else if (line === '[Peer]' && section === 'Interface') section = 'Peer';
    else {
      const match = /^([a-zA-Z]+)\s*=\s*([a-zA-Z0-9+./=:,\[\] \t-]+)$/.exec(line);
      check(section && match && fields[section].includes(match[1]) && !(match[1] in values), invalid);
      values[match[1]] = match[2].trim();
    }
  }
  check(section === 'Peer', 'WireGuard · [Interface] et un seul [Peer] requis');
  for (const field of ['PrivateKey', 'PublicKey', 'PresharedKey']) {
    const value = values[field];
    if (field === 'PresharedKey' && value === undefined) continue;
    const bytes = Buffer.from(value || '', 'base64');
    check(bytes.length === 32 && bytes.some(Boolean) && bytes.toString('base64') === value,
      'WireGuard · clé invalide (32 octets en base64)');
  }

  const addresses = split(values.Address);
  const families = new Set<number>();
  for (const value of addresses) {
    const [ip, bits, ...extra] = value.split('/');
    const family = tunnelFamily(ip);
    check(family && !families.has(family) && !extra.length &&
      (bits === undefined || integer(bits, 0, family === 4 ? 32 : 128)),
      'WireGuard · Address invalide (une adresse par famille)');
    families.add(family);
  }
  const dns = split(values.DNS);
  check(dns.length <= 8 && dns.every(ip => families.has(tunnelFamily(ip))),
    'WireGuard · DNS requis (adresses IP du tunnel uniquement)');
  const routes = split(values.AllowedIPs);
  check(routes.length === new Set(routes).size && routes.every(r => r === '0.0.0.0/0' || r === '::/0') &&
    (!families.has(4) || routes.includes('0.0.0.0/0')) && (!families.has(6) || routes.includes('::/0')),
    'WireGuard · AllowedIPs doit contenir la route par défaut de chaque famille, sans route partielle');
  check(!values.MTU || integer(values.MTU, families.has(6) ? 1280 : 576, 65535), 'WireGuard · MTU invalide');
  check(!values.PersistentKeepalive || integer(values.PersistentKeepalive, 0, 65535),
    'WireGuard · PersistentKeepalive invalide');

  const endpoint = /^(?:\[([a-fA-F0-9:]+)\]|([a-zA-Z0-9.-]+)):(\d+)$/.exec(values.Endpoint);
  check(endpoint && integer(endpoint[3], 1, 65535), endpointError);
  const host = (endpoint[1] || endpoint[2]).toLowerCase();
  if (endpoint[1] || isIP(host)) publicAddress(host);
  else check(host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
    && !/\.(local|localhost|internal|lan)$/.test(host), endpointError);

  values.Address = addresses.join(', ');
  values.DNS = dns.join(', ');
  values.AllowedIPs = routes.join(', ');
  const port = endpoint[3];
  function render(address: string) {
    return Object.entries(fields).map(([name, keys]) => [
      '[' + name + ']',
      ...keys.filter(k => values[k]).map(k => k + ' = ' + (k === 'Endpoint' ? address + ':' + port : values[k])),
    ].join('\n')).join('\n\n') + '\n';
  }
  const canonical = render(isIP(host) === 6 ? '[' + host + ']' : host);
  // WireGuard normalise ces bits avant d'utiliser la clé privée.
  const key = Buffer.from(values.PrivateKey, 'base64');
  key[0] &= 248;
  key[31] = (key[31] & 127) | 64;
  return {
    canonical,
    ipv6Only: !families.has(4),
    id: createHash('sha256').update(canonical).digest('hex'),
    peer: createHash('sha256').update(key).digest('hex'),
    // Seul le serveur VPN est résolu hors tunnel. Épingler le résultat contrôlé.
    async config() {
      if (isIP(host)) return canonical;
      const result = await lookup(host, { all: true }).catch(() => []);
      check(result.length, 'WireGuard · résolution de l’Endpoint impossible');
      return render(result.map(item => publicAddress(item.address))[0]);
    },
  };
}

export type WireGuardProfile = ReturnType<typeof parseWireGuard>;

export function importWireGuard(input: unknown, saved?: string) {
  if ((input === undefined || input === '') && saved) return saved;
  const { canonical } = parseWireGuard(input);
  try { return seal(canonical); }
  catch { throw new WireGuardError('WireGuard · chiffrement impossible, vérifiez config/observe.key'); }
}

export function readWireGuard(saved?: string) {
  check(saved, profileError);
  try { return parseWireGuard(open(saved)); }
  catch { throw new WireGuardError('WireGuard · profil illisible, vérifiez config/observe.key ou réimportez le fichier'); }
}
