import { wireproxyArgs } from './browserRuntimeApi.js';
import { chromium } from 'playwright';
import { readings, validateLayout, type RenderRequest } from './observe/rendered.js';
export async function renderReadings({ host, layout, value, proxy }: RenderRequest) {
  validateLayout(layout);
  if (
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(host) ||
    typeof value !== 'string' ||
    !/^[\x21-\x7e]{1,4096}$/.test(value) ||
    /[;",\\]/.test(value) ||
    !/^https?:\/\/[\w.-]+:\d{1,5}$/.test(proxy.server)
  )
    throw Error();
  const origin = 'https://' + host;
  const browser = await chromium.launch({
    headless: true,
    proxy: { server: proxy.server, username: proxy.username, password: proxy.password },
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: proxy.wireproxy ? wireproxyArgs : ['--disable-background-networking', '--disable-quic', '--proxy-bypass-list=<-loopback>'],
  });
  try {
    const ctx = await browser.newContext({
      locale: 'fr-FR',
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    await ctx.routeWebSocket('**/*', (ws) => ws.close());
    await ctx.route('**/*', (route) => {
      const req = route.request();
      if (
        req.method() !== 'GET' ||
        new URL(req.url()).origin !== origin ||
        !['document', 'script', 'fetch', 'xhr', 'stylesheet'].includes(req.resourceType())
      )
        return route.abort();
      return route.continue();
    });
    await ctx.addCookies([{ name: layout.cookie, value, url: origin + '/', secure: true, httpOnly: true }]);
    const page = await ctx.newPage();
    await page.goto(origin + layout.route, { waitUntil: 'domcontentloaded', timeout: 18000 });
    await page
      .locator('css=' + layout.ready)
      .first()
      .waitFor({ state: 'attached', timeout: 12000 });
    if (new URL(page.url()).origin !== origin || (await page.locator('input[type=password]:visible').count()))
      throw Error();
    const rows = await page.evaluate(
      (selectors) =>
        selectors.map((s) =>
          Array.from(document.querySelectorAll(s))
            .slice(0, 51)
            .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 513)),
        ),
      layout.fields.map((f) => f.selector),
    );
    return readings(layout, rows);
  } finally {
    await browser.close();
  }
}
