import axios from 'axios';
import fs from 'node:fs';
import { load } from 'cheerio';
import { resolveLogoPath, writeAuto } from '../logos.js';
import { ensureProxyReady, loadProxySettings, buildProxyConfig } from '../proxy.js';

type Target = { id: string; host: string };
const nextAttempt = new Map<string, number>();
const pending = new Map<string, Promise<boolean>>();

export function cachedIcon(id?: string) {
  if (!id) return;
  const file = resolveLogoPath('usenet-' + id);
  const stat = file && fs.statSync(file, { throwIfNoEntry: false });
  if (stat) return '/api/tracker-logo/usenet-' + id + '?v=' + Math.floor(stat.mtimeMs);
}
function format(b: Buffer) {
  if (b.length < 16) return;
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (b.readUInt32LE(0) === 65536 && b.readUInt16LE(4) > 0) return 'ico';
  if (b.readUInt16BE(0) === 0xffd8) return 'jpg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
}
async function download({ id, host }: Target, client: typeof axios) {
  const origin = 'https://' + host;
  await ensureProxyReady();
  const settings = loadProxySettings();
  if (!settings.enabled || settings.type === 'direct') return false;
  const proxy = buildProxyConfig(settings);
  if (!proxy.httpsAgent) return false;
  const read = async (path: string, limit: number) => {
    try {
      const url = new URL(path, origin);
      if (url.origin !== origin || url.username || url.password) return;
      const response = await client.get(url.href, {
        ...proxy,
        headers: {
          'User-Agent': 'Tracker-Dashboard/1.0 (+https://github.com/Tracker-Dashboard/tracker-dashboard)',
          Accept: path === '/' ? 'text/html' : 'image/*',
        },
        proxy: false,
        timeout: 5000,
        maxRedirects: 0,
        maxContentLength: limit,
        responseType: 'arraybuffer',
      });
      if (response.status === 200) return Buffer.from(response.data);
    } catch {
      /* Try the next icon on the same host. */
    }
  };
  const save = async (path: string) => {
    const data = await read(path, 256 * 1024);
    const ext = data && format(data);
    if (!data || !ext) return false;
    writeAuto('usenet-' + id, data, ext);
    return true;
  };
  if (host === 'www.nzbking.com' && await save('/static/favicon.ico')) return true;
  if ((await save('/favicon.ico')) || (await save('/favicon.png')) || (await save('/apple-touch-icon.png')))
    return true;
  const html = await read('/', 512 * 1024);
  if (html) {
    const $ = load(html.toString('utf8'));
    for (const el of $('link[rel~="icon"],link[rel="apple-touch-icon"]').slice(0, 3).toArray()) {
      const href = $(el).attr('href');
      if (href && (await save(href))) return true;
    }
  }
  return false;
}
// Only the built-in catalog supplies targets. No cookies, third-party services or direct fallback.
export async function refreshIcons(targets: Target[], force = false, client = axios) {
  let available = 0;
  for (const target of targets) {
    const { id } = target;
    const file = resolveLogoPath('usenet-' + id);
    const now = Date.now();
    if (file && (!force || !file.includes('/auto/'))) {
      available++;
      continue;
    }
    let job = pending.get(id);
    if (!job && (force || now >= (nextAttempt.get(id) || 0))) {
      nextAttempt.set(id, now + 86400000);
      job = download(target, client)
        .catch(() => false)
        .finally(() => pending.delete(id));
      pending.set(id, job);
    }
    if ((await job) || file) available++;
  }
  return { available, total: targets.length };
}
