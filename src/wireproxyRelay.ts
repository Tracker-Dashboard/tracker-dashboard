import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readdir, readFile, readlink } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { relayPassword, relayProof } from './browserRuntimeApi.js';
import { WireGuardError } from './wireguard.js';

const loopback = '127.0.0.1';
const failed = 'Wireproxy · tunnel indisponible, vérifiez le pair et le DNS';

export async function listenLocal(server: net.Server) {
  server.listen(0, loopback);
  await once(server, 'listening');
  return (server.address() as net.AddressInfo).port;
}

export function credentials(token?: string) {
  const username = randomBytes(16).toString('hex');
  const password = token ? relayPassword(token, username) : randomBytes(32).toString('hex');
  const authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  return { username, password, authorization };
}

// Le port a pu être repris entre sa réservation et le bind, ou après une
// panne. Vérifier le socket *accepté* du fils, avant le moindre octet secret.
async function ownedSocket(pid: number, port: number, signal: AbortSignal) {
  const socket = net.connect({ host: loopback, port });
  const abort = () => socket.destroy();
  signal.addEventListener('abort', abort, { once: true });
  socket.once('close', () => signal.removeEventListener('abort', abort));
  socket.on('error', () => socket.destroy());
  try {
    signal.throwIfAborted();
    socket.setTimeout(2000, () => socket.destroy(new WireGuardError(failed)));
    await once(socket, 'connect', { signal });
    const address = (p: number) => '0100007F:' + p.toString(16).toUpperCase().padStart(4, '0');
    const local = address(port), remote = address(socket.localPort!);
    const dir = '/proc/' + pid + '/fd';
    // Le noyau peut terminer le handshake avant accept(2).
    for (let attempt = 0; attempt < 8 && !socket.destroyed; attempt++) {
      const table = await readFile('/proc/net/tcp', 'utf8');
      const row = table.split('\n').map(line => line.trim().split(/\s+/))
        .find(cols => cols[1] === local && cols[2] === remote && cols[3] === '01');
      if (row && row[9] !== '0') {
        const fds = await readdir(dir);
        const links = await Promise.all(fds.map(fd => readlink(dir + '/' + fd).catch(() => '')));
        if (links.includes('socket:[' + row[9] + ']') && !socket.destroyed) return socket;
      }
      await delay(10, undefined, { signal });
    }
    throw new WireGuardError('Wireproxy · impossible de vérifier le processus propriétaire du port local');
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export async function checkListener(pid: number, port: number, signal: AbortSignal) {
  const socket = await ownedSocket(pid, port, signal);
  try {
    socket.write('CONNECT check.invalid:443 HTTP/1.1\r\nHost: check.invalid:443\r\n\r\n');
    const [data] = await once(socket, 'data', { signal });
    if (!/^HTTP\/1\.[01] 407 /.test(data.toString())) throw new WireGuardError(failed);
  } finally { socket.destroy(); }
}

// Wireproxy 1.1.3 accepte aussi GET, sans retirer Proxy-Authorization.
// On n'expose aux clients qu'un relais CONNECT, avec des identifiants distincts.
// Aucun client ne connaît le port ni le mot de passe du processus enfant.
export async function createRelay(pid: number, port: number, auth: string, lifetime: AbortSignal) {
  const login = credentials(process.env.BROWSER_RUNTIME_TOKEN);
  const proof = relayProof(login.password);
  const sockets = new Set<net.Socket>();
  const server = http.createServer({ headersTimeout: 5000, requestTimeout: 5000 }, (req, res) => {
    if (req.method === 'HEAD' && req.url === '/') res.writeHead(204, { 'X-Wireproxy': proof });
    else res.writeHead(405);
    res.end();
  });
  server.maxConnections = 128;
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('connect', async (req, client, head) => {
    const supplied = Buffer.from(req.headers['proxy-authorization'] || '');
    const expected = Buffer.from(login.authorization);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Tracker"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const target = req.url || '';
    if (!/^(?:[a-zA-Z0-9._-]+|\[[0-9a-fA-F:]+\]):\d{1,5}$/.test(target) || head.length) {
      client.destroy();
      return;
    }
    try {
      const upstream = await ownedSocket(pid, port, AbortSignal.any([lifetime]));
      upstream.setTimeout(12_000, () => upstream.destroy());
      upstream.once('data', () => upstream.setTimeout(0));
      if (client.destroyed) { upstream.destroy(); return; }
      client.once('close', () => upstream.destroy());
      upstream.once('close', () => client.destroy());
      upstream.write('CONNECT ' + target + ' HTTP/1.1\r\nHost: ' + target +
        '\r\nProxy-Authorization: ' + auth + '\r\n\r\n');
      upstream.pipe(client);
      client.pipe(upstream);
    } catch { client.destroy(); }
  });
  const relayPort = await listenLocal(server);
  const close = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
  };
  if (lifetime.aborted) { close(); throw new WireGuardError(failed); }
  lifetime.addEventListener('abort', close, { once: true });

  const url = 'http://' + loopback + ':' + relayPort;
  class ManagedAgent extends HttpsProxyAgent<string> {
    override async connect(...args: Parameters<HttpsProxyAgent<string>['connect']>) {
      if (!server.listening) throw new WireGuardError(failed);
      try { return await super.connect(...args); }
      catch { throw new WireGuardError(failed); }
    }
  }
  const agent = new ManagedAgent(url, {
    headers: () => ({ 'Proxy-Authorization': login.authorization }),
  });
  return {
    agent,
    browser: { server: url, username: login.username, wireproxy: true },
  };
}
