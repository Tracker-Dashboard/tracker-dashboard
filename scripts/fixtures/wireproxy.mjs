// Exécuté uniquement par check-wireproxy, dans un répertoire temporaire privé.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';

assert.deepEqual(process.argv.slice(2), ['-s', '-c', '/proc/self/fd/3']);
assert.equal(process.env.BROWSER_RUNTIME_TOKEN, undefined);
assert.equal(fs.fstatSync(3).mode & 0o777, 0o600);
assert.equal(fs.fstatSync(3).nlink, 0);
const config = fs.readFileSync(process.argv[4], 'utf8');
const field = name => new RegExp('^' + name + ' = (.+)$', 'm').exec(config)[1];
const bind = field('BindAddress');
assert.match(bind, /^127\.0\.0\.1:\d+$/);
assert.equal(config.includes('#'), false);
assert.equal(config.includes('PresharedKey = '), true);
assert.equal(field('Password').length, 64);
const auth = 'Basic ' + Buffer.from(field('Username') + ':' + field('Password')).toString('base64');
const mode = fs.readFileSync('mode', 'utf8');
fs.appendFileSync('starts', process.pid + ' ' + bind.split(':')[1] + '\n');
if (mode === 'exit') process.exit(1);
if (mode === 'collision') {
  setInterval(() => {}, 1000);
} else {
  const proxy = http.createServer();
  proxy.on('connect', (req, client) => {
    client.on('error', () => client.destroy());
    if (req.headers['proxy-authorization'] !== auth) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Proxy"\r\n\r\n');
      return;
    }
    fs.appendFileSync('connections', req.url + '\n');
    if (mode === 'broken') return client.destroy();
    if (req.url.startsWith('hang.invalid:')) return;
    const { plain, secure } = JSON.parse(fs.readFileSync('ports', 'utf8'));
    const target = net.connect(req.url.endsWith(':443') ? secure : plain, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection established\r\n\r\n');
      client.pipe(target).pipe(client);
    });
    target.on('error', () => client.destroy());
    client.once('close', () => target.destroy());
  });
  proxy.listen(Number(bind.split(':')[1]), '127.0.0.1');
}
