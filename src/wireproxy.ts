import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WireGuardError, type WireGuardProfile } from './wireguard.js';
import { checkListener, createRelay, credentials, listenLocal } from './wireproxyRelay.js';

const launcher = '/usr/bin/setpriv';
const missing = 'Wireproxy introuvable. Installez wireproxy dans le PATH du serveur ou définissez WIREPROXY_BIN (chemin absolu).';
const failed = 'Wireproxy · démarrage impossible, vérifiez la version, le profil et l’accès à /proc';
const busy = 'WireGuard · cette clé est déjà utilisée par un autre profil actif';

function executable() {
  if (process.platform !== 'linux' || !fs.existsSync(launcher)) {
    throw new WireGuardError('Wireproxy nécessite Linux et /usr/bin/setpriv (util-linux)');
  }
  const override = process.env.WIREPROXY_BIN;
  const paths = override ? [override] : (process.env.PATH || '').split(':').map(dir => path.join(dir, 'wireproxy'));
  for (const candidate of paths) {
    if (!path.isAbsolute(candidate)) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const stat = fs.statSync(candidate);
      if (stat.isFile() && !(stat.mode & 0o022) && (stat.uid === 0 || stat.uid === process.getuid!())) return candidate;
    } catch { /* Essayer le répertoire suivant du PATH de l'opérateur. */ }
  }
  throw new WireGuardError(missing);
}

export function installationError() {
  try { executable(); return ''; }
  catch (error) { return error instanceof WireGuardError ? error.message : missing; }
}

// Le fichier est anonyme AVANT l'écriture des secrets. Même après SIGKILL,
// rien à récupérer sur disque. setpriv fait exec et lie la vie du fils au père.
function launch(binary: string, config: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-wireproxy-'));
  const file = path.join(dir, 'profile.conf');
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'wx+', 0o600);
    fs.unlinkSync(file);
    fs.writeFileSync(fd, config);
    return spawn(launcher, ['--pdeathsig', 'KILL', '--', binary, '-s', '-c', '/proc/self/fd/3'], {
      env: { PATH: '/usr/bin:/bin' }, shell: false, stdio: ['ignore', 'ignore', 'ignore', fd],
    });
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

type Relay = Awaited<ReturnType<typeof createRelay>>;
interface Tunnel {
  peer: string;
  life: AbortController;
  child?: ChildProcess;
  pending?: Promise<Relay>;
  relay?: Relay;
  persistent: boolean;
  tests: number;
}
const tunnels = new Map<string, Tunnel>();
const stopping = new Map<string, Promise<void>>();
const failures = new Map<string, { count: number; until: number }>();

function stop(id: string, tunnel: Tunnel) {
  if (tunnels.get(id) === tunnel) tunnels.delete(id);
  tunnel.life.abort();
  const child = tunnel.child;
  if (child?.pid && child.exitCode === null && child.signalCode === null && !child.killed) {
    // Une réimportation immédiate du même pair attend la fin réelle du fils.
    const done = new Promise<void>(resolve => child.once('exit', () => {
      stopping.delete(tunnel.peer);
      resolve();
    }));
    stopping.set(tunnel.peer, done);
    child.kill('SIGKILL');
  }
}

function failedAttempt(id: string, tunnel: Tunnel) {
  if (tunnel.life.signal.aborted) return;
  stop(id, tunnel);
  const count = Math.min(7, (failures.get(id)?.count || 0) + 1);
  if (failures.size >= 128) failures.delete(failures.keys().next().value!);
  failures.set(id, { count, until: Date.now() + Math.min(30_000, 500 * 2 ** (count - 1)) });
}

async function start(profile: WireGuardProfile, tunnel: Tunnel): Promise<Relay> {
  const signal = AbortSignal.any([tunnel.life.signal, AbortSignal.timeout(6000)]);
  try {
    const binary = executable();
    const config = await Promise.race([
      Promise.all([profile.config(), stopping.get(profile.peer)]).then(([config]) => config),
      once(signal, 'abort').then(() => { throw new WireGuardError(failed); }),
    ]);
    // Une seule nouvelle réservation si le bind échoue (port repris entre-temps).
    for (let attempt = 0; attempt < 2; attempt++) {
      const probe = net.createServer(socket => socket.destroy());
      const port = await listenLocal(probe);
      probe.close();
      signal.throwIfAborted();
      const auth = credentials();
      const child = launch(binary, config + '\n[http]\nBindAddress = 127.0.0.1:' + port +
        '\nUsername = ' + auth.username + '\nPassword = ' + auth.password + '\n');
      tunnel.child = child;
      const exited = new AbortController();
      child.on('error', () => exited.abort());
      child.once('exit', () => {
        exited.abort();
        if (tunnel.child === child && tunnel.relay) failedAttempt(profile.id, tunnel);
      });
      const startup = AbortSignal.any([signal, exited.signal]);
      while (!startup.aborted && child.pid) {
        try {
          await checkListener(child.pid, port, startup);
          startup.throwIfAborted();
          const relay = await createRelay(child.pid, port, auth.authorization, tunnel.life.signal);
          if (startup.aborted) throw new WireGuardError(failed);
          tunnel.relay = relay;
          const stable = setTimeout(() => failures.delete(profile.id), 30_000).unref();
          tunnel.life.signal.addEventListener('abort', () => clearTimeout(stable), { once: true });
          return relay;
        } catch (error) {
          if (error instanceof WireGuardError) throw error;
          if (!startup.aborted) await delay(50);
        }
      }
      signal.throwIfAborted();
      if (!child.pid || !exited.signal.aborted) break;
    }
    throw new WireGuardError(failed);
  } catch (error) {
    if (error instanceof WireGuardError && error.message === missing) stop(profile.id, tunnel);
    else failedAttempt(profile.id, tunnel);
    throw error instanceof WireGuardError ? error : new WireGuardError(failed);
  }
}

function acquire(profile: WireGuardProfile, persistent: boolean) {
  const existing = tunnels.get(profile.id);
  if (existing) {
    existing.persistent ||= persistent;
    return existing;
  }
  const previous = failures.get(profile.id);
  if (previous && previous.until > Date.now()) {
    throw new WireGuardError('Wireproxy · tunnel interrompu, réessayez dans quelques secondes');
  }
  if ([...tunnels.values()].some(t => t.peer === profile.peer)) throw new WireGuardError(busy);
  const tunnel: Tunnel = { peer: profile.peer, life: new AbortController(), persistent, tests: 0 };
  tunnels.set(profile.id, tunnel);
  tunnel.pending = start(profile, tunnel);
  return tunnel;
}

export async function ensureWireproxy(profile: WireGuardProfile) {
  await acquire(profile, true).pending;
}

export function wireproxyRelay(profile: WireGuardProfile) {
  const relay = tunnels.get(profile.id)?.relay;
  if (!relay) throw new WireGuardError('Wireproxy · tunnel indisponible, connexion directe refusée');
  return relay;
}

export async function testWireproxy<T>(profile: WireGuardProfile, test: (relay: Relay) => Promise<T>) {
  const tunnel = acquire(profile, false);
  tunnel.tests++;
  try {
    const relay = await tunnel.pending!;
    return await test(relay);
  } finally {
    tunnel.tests--;
    if (!tunnel.tests && !tunnel.persistent) stop(profile.id, tunnel);
  }
}

export function retainWireproxies(active: Set<string>) {
  for (const [id, tunnel] of tunnels) {
    if (active.has(id)) continue;
    tunnel.persistent = false;
    if (!tunnel.tests) stop(id, tunnel);
  }
  for (const id of failures.keys()) if (!active.has(id)) failures.delete(id);
}

export function closeWireproxies() {
  for (const [id, tunnel] of tunnels) stop(id, tunnel);
}
