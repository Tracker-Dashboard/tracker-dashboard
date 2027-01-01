# Advanced configuration

[Home](../README.en.md) · [Français](configuration.md)

- [Session cookies (CAPTCHA / Cloudflare sites)](#session-cookies-captcha--cloudflare-sites)
- [Statistics through tracker APIs](#statistics-through-tracker-apis)
- [Two-factor authentication (2FA / TOTP)](#two-factor-authentication-2fa--totp)
- [Multiple accounts per tracker](#multiple-accounts-per-tracker)
- [Automatic visits](#automatic-visits)
- [BitTorrent clients](#bittorrent-clients)
- [Notifications](#notifications)
- [Prometheus and Grafana](#prometheus-and-grafana)
- [Proxies](#proxies)
- [Browser runtime](#browser-runtime)
- [Web collection engine](#web-collection-engine)
- [Fast fetching (curl-impersonate)](#fast-fetching-curl-impersonate)
- [Random User-Agent](#random-user-agent)
- [Add a tracker](#add-a-tracker)

## Session cookies (CAPTCHA / Cloudflare sites)

Some trackers protect login with a CAPTCHA or anti-bot challenge (Cloudflare Turnstile…). A headless browser cannot solve these. For these sites, supply a **session cookie**: log in through your browser, export all cookies for the site, then paste them under **BitTorrent → Configure active trackers → (tracker) → Advanced options → Session cookie**. The dashboard injects them before each fetch and skips the login page. **Cookies must be created using the same outgoing IP address as that tracker uses in Tracker Dashboard**: configure your browser with the same proxy as the tracker, or use the same direct connection if no proxy is assigned. For Cloudflare-protected sites, check that `cf_clearance` is included; otherwise IP-bound sessions and anti-bot cookies will be rejected.

Three formats are detected automatically:

- **Netscape `cookies.txt`** file;
- **JSON** export from an extension such as *Cookie-Editor*;
- raw `name=value; name2=value2` string copied from DevTools.

Useful extensions: [cookies-txt](https://github.com/hrdl-github/cookies-txt), [Cookie-Editor](https://cookie-editor.com/), [Get cookies.txt LOCALLY](https://github.com/kairi003/Get-cookies.txt-LOCALLY).

Cookies are optional and specific to each tracker. When they expire, paste a fresh export.

## Statistics through tracker APIs

When a tracker definition supports it, Tracker Dashboard can supplement scraped data with its API. Under **BitTorrent → Configure active trackers → (tracker) → Advanced options**, enter your **personal API key** and API identifier if required, then choose the statistics source: **Default**, **API** or **Scraping**. A global preference can prioritize APIs when available.

See the [tracker list](trackers.md) for API support. Available fields depend on the tracker. Keys remain on the server and are not returned to the interface in plaintext.

**API reads and website visits are separate.** With web credentials configured, Tracker Dashboard still visits the website. If the login fails while the API responds, stats remain visible with a **Login KO** warning, even after a restart. **API** and **API KO** badges indicate the result of the supplementary API fetch.

### FYQ Tracker

Under **Add a tracker > Built-in tracker**, select **FYQ Tracker**. Copy your key from [Automatisation > Torznab](https://fyq-tracker.net/rss?tab=torznab), click **Save the key** and then **Add**. If APIs are disabled globally, select **API** as the source in **Advanced options**.

The dashboard uses `GET /api/user` with a Bearer header for transfer totals, ratio, bonus points, member class, seeding, leeching and hit-and-runs. The `https://fyq-tracker.net/api/torznab` endpoint serves indexers such as Prowlarr. Collecting statistics runs no torrent searches.

The key alone does not trigger a website visit. To visit the site and read the unread message count, also save a session cookie in **Advanced options**. A cookie alone provides transfer totals, ratio, points, member class and unread message count.

## Two-factor authentication (2FA / TOTP)

For trackers using time-based 2FA (TOTP), the dashboard generates the six-digit code. Enter the **2FA secret** (the base32 key shown during setup, e.g. `JBSWY3DPEHPK3PXP`) under the tracker's **Advanced options → 2FA secret (TOTP)**.

- Secrets are stored on the server and never returned in plaintext by the API.
- Codes are calculated locally (RFC 6238, HMAC-SHA1, six digits, 30-second window).
- **Two-step flow** (Laravel Fortify / UNIT3D): the code is submitted automatically on the challenge page. Supported through HTTP, curl-impersonate and the browser.
- **Single-step flow:** `login.otpField` or a `{{otp}}` placeholder in the login body.

Leave the field blank for trackers without 2FA.

## Multiple accounts per tracker

To track **multiple accounts on the same site**, duplicate a tracker: under **BitTorrent → Configure active trackers → (tracker)**, click **Duplicate**. A new "(2)" account is created, ready for its credentials.

- The duplicate uses the **same login mechanism** as the original tracker and **automatically inherits** future login fixes.
- **Credentials, cookies, 2FA, browser profiles, statistics, schedules and notifications are independent** between accounts.
- **Custom display names:** use the **Display name** field and **Rename** button on each account's configuration page (e.g. "C411", "C411 Alex", "C411 Ishem").
- In the sidebar, accounts belonging to the same site are **grouped under an expandable site name**.
- A duplicate account can be **deleted** from its configuration page; the original built-in tracker can only be disabled.

### Assigning torrents by passkey

When a site has multiple accounts, torrents from your BitTorrent clients are assigned by **passkey** from the announce URL. In an account's details, **Announce assignment** lists detected passkeys (masked); assign each to the correct account. Matching torrents and their statistics then follow that account. With only one account, automatic host-based assignment remains unchanged.

## Automatic visits

Configure schedules under **Settings → Auto-visit frequency**:

- **Global schedule:** every *X* hours, every *X* days at a fixed time, or on selected weekdays. Each cycle visits active trackers with saved credentials or a session cookie.
- **Individual schedules:** each tracker can follow the global schedule, disable automatic visits or use its own hourly interval.
- **Sync trackers** at the bottom of the sidebar starts an immediate manual refresh.

For temporary timeouts not marked as known incidents, the latest valid data remains visible with an indicator. The dashboard automatically retries three times at ten-minute intervals, then three times at hourly intervals, before the next scheduled visit.

## BitTorrent clients

Under **BitTorrent → BitTorrent clients**, add one or more **qBittorrent** or **ruTorrent/rTorrent** clients (API URL and credentials). The dashboard groups torrents by announce host and matches them to your trackers, populating each tracker's details.

- An **Open** link leads to the client interface.
- Each client has an **Auto (d / h)** refresh interval (`0` disables it). Data is also exposed to Prometheus as `tracker_qbit_*`.

### Cross-seed instances and qui

In **BitTorrent clients → Cross-seed instances**, select [cross-seed](https://github.com/cross-seed/cross-seed) or [qui](https://github.com/autobrr/qui), name the service and select its clients. Existing entries keep using cross-seed.

1. Enter the WebUI root reachable from your browser, such as `http://server:2468` or `http://server:7476`. **Test** checks service availability from the container.
2. Enter the markers applied to the torrents. Tracker Dashboard matches tags, categories and suffixes such as `Movies.cross-seed`. When both services feed the same client, set distinct markers in each tool, such as `cross-seed-link` and `qui-added`. Torrents matching multiple services remain unattributed.
3. Save and sync your clients. Click a badge to open the corresponding WebUI, directly at `/cross-seed` for qui. Badges work without an API key.

![Cross-seed and qui settings for a demo client](../screens/qui/settings-en.png)

To track additions, matches and failures, configure the [read-only qui collector](observability.md#qui) separately. Open **Observability → Cross-seeding** to view the results.

<details>
<summary>View detailed results for cross-seed and qui</summary>

![Demo injections, engines and storage](../screens/qui/cross-seeding-en.png)

</details>

## Notifications

Under **Settings → Notifications**, settings are split into three sections:

- **Channels:** **Discord**, **Apprise**, **email** or **ntfy** destinations (server URL + topic, username/password or access token).
- **Global notifications:** failures, successes, recovery after failure, statistics and unread private messages.
- **Per tracker:** specific settings (failures, successes, statistics, messages and ratio / buffer / session-age thresholds) that supplement global settings.

During a single refresh, a failure, success or threshold alert already covered by the global notification is not sent again unchanged by per-tracker settings. Additional details (statistics, unread messages) and alerts with different thresholds are still sent separately. This applies to both automatic visits and manual refreshes according to their respective options, while preserving delivery to every enabled channel. Notifications from later refreshes are not suppressed.

When a tracker read fails and its home page shows a maintenance page (keywords such as "maintenance", "temporarily unavailable", "we'll be back"… in the visible text), the tracker gets a **Maintenance** badge instead of "Site unreachable". Maintenance never triggers a notification on its own and is not counted as a failure: an "Under maintenance: …" line is only added to a notification already sent by that refresh. Login pages, hidden text and generic partial-unavailability messages do not establish maintenance. Session-age alerts are also suspended during maintenance.

## Prometheus and Grafana

The `tracker_seed_bonus` and `tracker_points` metrics follow the dashboard points convention: text `12,345` or `12.345` means 12345, while `12,5` means 12.5. Numeric values retain their precision; ratios are unaffected.

The `/metrics` endpoint exposes statistics for enabled trackers (`tracker_*`) and BitTorrent clients (`tracker_qbit_*`). The `tracker_api_up` metric reports the result of API fetches when configured.

Set **`METRICS_TOKEN`** on the main service and use it as a Bearer token in Prometheus. Without a token, the export is disabled by default and returns HTTP 503. Import [grafana/dashboard.json](../grafana/dashboard.json) into Grafana; see the [Grafana guide](../grafana/README.md) (in French) for configuration details.

## Proxies

Using a proxy is **optional**. Without an active proxy, trackers are contacted directly using the container's outgoing IP (the server's, or a VPN's if the container already uses a Gluetun-style Docker network). Enable a global proxy under **Settings → Proxies** to route tracker connections through it, and add overrides so that a given tracker uses another proxy or a direct connection.

Supported types: **HTTP**, **HTTPS**, **SOCKS4**, **SOCKS5**, **SSH** and **WireGuard (Wireproxy)**, both globally and as per-tracker overrides.

### WireGuard (Wireproxy) on Linux

This optional client runs as the dashboard user. It needs no container, sudo, TUN device, kernel module, system route or separate VPN service. Use a dedicated peer. **Running another client with the same private key can move the VPN session between the two machines.**

1. From [windtf/wireproxy v1.1.3](https://github.com/windtf/wireproxy/releases/tag/v1.1.3) (tested version), choose the Linux archive for your CPU (`uname -m`). Compare `sha256sum wireproxy_linux_amd64.tar.gz` with the published checksum before extracting it. Adapt the filename for other architectures.
2. Install the verified executable under your account and start the app from the repository root with Node 22.

```sh
umask 077
mkdir -p "$HOME/.local/bin"
tar -xzf wireproxy_linux_amd64.tar.gz wireproxy
install -m 700 wireproxy "$HOME/.local/bin/wireproxy"
export WIREPROXY_BIN="$HOME/.local/bin/wireproxy"
"$WIREPROXY_BIN" -v
test -x /usr/bin/setpriv && test -r /proc/net/tcp
npm ci
npm run build
npm start
```

Set `WIREPROXY_BIN` in the service environment or use a trusted PATH with absolute directories. The executable must belong to you or root and deny group and other writes. The app never downloads it. Linux must allow outbound UDP, reading the child’s `/proc/<pid>/fd`, and `/usr/bin/setpriv` (util-linux) for parent-death cleanup. On a shared account keep the project private, configure admin access and use HTTPS or a trusted SSH port forward.

3. In **Settings → Proxies**, select **WireGuard (Wireproxy)** globally or in an override and tick the relevant trackers. Import a client `.conf` or paste it. **Test** uses the pending profile, otherwise the saved one, and reads the exit IP over HTTPS from `api.ipify.org` (`api6.ipify.org` for IPv6-only profiles). Compare it with the address your provider assigned. Enable the route and save. An explicit **Direct** override still bypasses the global route.
4. An empty editor preserves the saved profile. A new import replaces it on save. A failed test leaves the saved settings intact. Identical profiles share one process. To test changed settings with the same private key, first pause the affected visits and disable every route using that key. Do not start a second client.

Guided setup uses the global proxy to detect the engine for a new URL and the existing accounts’ connection for a known URL. If those accounts use different routes and at least one uses WireGuard, the wizard skips the request and lets you choose the engine manually. Check the global proxy before testing the new account.

**Redacted example**

```ini
[Interface]
Address = 10.64.0.2/32, fd00::2/128
PrivateKey = <PRIVATE_KEY>
DNS = 10.64.0.1
MTU = 1380

[Peer]
PublicKey = <PUBLIC_KEY>
PresharedKey = <OPTIONAL_PRESHARED_KEY>
Endpoint = vpn.example.org:51820
AllowedIPs = 0.0.0.0/0, ::/0
PersistentKeepalive = 25
```

One `[Interface]` and one `[Peer]`, up to 16 KiB. Use one address per family and literal DNS addresses reachable inside the VPN. The three key fields take 32 bytes encoded in base64. Omit optional `PresharedKey`, `MTU` or `PersistentKeepalive` when unused. Use a public hostname, IPv4 address or bracketed IPv6 address with a UDP port. Only default routes for IPv4 and/or IPv6 are supported. Each configured family needs its route. Split routes, duplicate fields, hooks, file references and extra sections are rejected. Only the VPN endpoint uses host DNS and the validated result is pinned at startup. Tracker names pass through CONNECT to Wireproxy’s userspace DNS. Missing tunnel DNS fails validation.

The dashboard encrypts the normalized profile in SQLite using `config/observe.key`. Protect this key separately from database backups. If you lose the key, reimport each profile in any order. Requests that use an unreadable profile remain blocked. Both local listeners use authentication on `127.0.0.1`. The app checks child socket ownership before each CONNECT. An unavailable tunnel stops the request. The next request can restart a failed child after a delay of up to 30 seconds.

**Scope.** Tracker login, manual and scheduled reads, APIs, checks, logos, guided detection and Usenet operations that use the global proxy are covered. Node uses CONNECT even for HTTP. Chromium supports HTTPS through the local browser runtime only. Install Chromium with Playwright or set `CHROMIUM_PATH` to an installed browser. Run `npm run start:browser` with `BROWSER_RUNTIME_HOST=127.0.0.1` and the same strong random `BROWSER_RUNTIME_TOKEN` (at least 32 characters) as the app. Keep the default `http://127.0.0.1:3001` or specify another loopback port with `BROWSER_RUNTIME_URL` and `BROWSER_RUNTIME_PORT`. Both processes need the updated code and the same network namespace. A failed relay check, old runtime or incompatible engine blocks the browser operation. Chromium uses a fresh profile for each visit. Use a saved session cookie if necessary. Plain HTTP browser navigation, CloakBrowser, FlareSolverr and TRAWL are unsupported. The curl-impersonate shortcut is skipped. Local integrations, notifications, links opened on your own device and other apps keep their usual networking. This is application routing only.

**Manual Whatbox check.** Use a controlled HTTPS site without tracker credentials. Record `curl -fsS https://api.ipify.org` in a separate shell, compare **Test** with the dedicated IP and confirm the source address in your site logs. Try a manual and scheduled visit and a Direct override. During a slow proxied visit, identify the dashboard child with `ps -o pid,ppid,comm -u "$USER"` and send `kill -TERM <child-pid>` only to that child. Check for an error and zero direct retries in the site logs. Repeat after the backoff, check the dedicated IP again, then disable the last route and confirm the child exits. Repeat the shell check while the tunnel is active. If startup works but Test fails, check UDP access, peer registration, DNS, MTU and routes with the provider.

### SSH proxy

With the **SSH** type, the dashboard opens an SSH tunnel (local SOCKS5 with dynamic forwarding) to use the outgoing IP address of a server you can access over SSH.

- Enter **host / port / username**, then **a password OR a private key** (OpenSSH PEM, with optional passphrase).
- Secrets are stored on the server and never returned in plaintext.
- **Test** establishes the tunnel and checks the outgoing IP address.

## Browser runtime

### Unraid beta templates

Unraid templates are available to install the application, browser runtime, FlareSolverr and TRAWL separately without Docker Compose. See the [Unraid guide](../unraid/README.md) (in French). Feedback is welcome before potential publication in Community Applications.

The browser (Playwright/Chromium/CloakBrowser) runs separately in `ghcr.io/tracker-dashboard/tracker-dashboard-browser:latest`, keeping the main image smaller.

The included `docker-compose.yml` already contains this runtime. At startup, the application waits up to 30 seconds for it before refreshing trackers with `mode: browser`. Adjust this timeout with `BROWSER_RUNTIME_BOOT_WAIT_MS` on the main service.

For an existing Compose stack without the runtime, add:

```yaml
services:
  tracker-dashboard-browser:
    image: ghcr.io/tracker-dashboard/tracker-dashboard-browser:latest
    container_name: tracker-dashboard-browser
    restart: unless-stopped
    network_mode: "container:tracker-dashboard"
    volumes_from:
      - tracker-dashboard
```

The correct key is `volumes_from` (plural). `volume_from` is invalid.

Equivalent Docker command:

```bash
docker run -d \
  --name tracker-dashboard-browser \
  --restart unless-stopped \
  --network container:tracker-dashboard \
  --volumes-from tracker-dashboard \
  ghcr.io/tracker-dashboard/tracker-dashboard-browser:latest
```

With `--network container:tracker-dashboard`, Tracker Dashboard connects to the runtime automatically at `http://127.0.0.1:3001`. With `--volumes-from tracker-dashboard`, browser profiles and cookies remain on the same `./config` volume. The browser service does not access the database: the main application remains the source of truth and passes the required data through internal calls.

If the runtime is missing, trackers using `mode: browser` show a clear error and the WebUI provides the installation command. Runtime status and versions (Playwright/Chromium/CloakBrowser) appear under **Proxies → Browser engine → Browser runtime**. The WebUI also flags incompatible runtime protocols; revisions remain visible for traceability.

### Browser engine (CloakBrowser)

Browser-mode fetches use **Chromium** (Playwright) by default. An option under **Proxies → Browser engine** switches to **[CloakBrowser](https://github.com/CloakHQ/CloakBrowser)**, a modified Chromium that presents a real-browser fingerprint (TLS and browser fingerprinting) to handle more anti-bot protections. If unavailable, the application falls back to Chromium automatically.

### Web collection engine

Under **My trackers**, open the account settings, then **Advanced options > Web collection engine**. Changes apply on the next refresh, independently of the API statistics source. Each duplicate account has its own setting.

- **Automatic** is the default for new and existing accounts. It preserves fast HTTP requests, the tracker definition and the fallback order below. Metrics do not change this order.
- **Built-in browser** uses the `tracker-dashboard-browser` service with the global Chromium or CloakBrowser setting. It can submit login forms.
- **FlareSolverr** or **TRAWL** uses only the selected service to read pages with the saved cookie and tracker proxy. Neither service submits login forms. Most trackers require a valid session cookie and some HTTP definitions rely on a specific login flow. When in doubt, keep **Automatic**.

Manual selection skips fast requests and other web engines. Configured API calls remain active. The API can still supply statistics when web login fails.

**Engine results** shows account totals under advanced options and combined totals under **Proxies > Browser engine**. Each attempt by the three engines counts separately, including retries and fallbacks. Login pages and pages without usable statistics count as failures even with HTTP 200. Average duration includes failures. Direct HTTP requests, API calls, definition tests and availability checks are excluded. SQLite stores counts and durations by category without raw messages. Deleting an account also deletes its metrics.

**Check** verifies the browser runtime name and protocol version. For the other two services, it validates the initial response and the read-only `sessions.list` command on `/v1`. Redirects and HTML pages no longer pass. This check creates no sessions and does not validate the cookie or access to the tracker.

### Cloudflare fallback (FlareSolverr, then TRAWL)

Tracker Dashboard can use **[FlareSolverr](https://github.com/FlareSolverr/FlareSolverr)** as a last resort when a tracker explicitly returns a Cloudflare or anti-bot challenge. If FlareSolverr fails or cannot be reached, the application then tries **[TRAWL](https://github.com/germondai/trawl)** through its FlareSolverr-compatible API. These sidecars receive only the relevant tracker's URL, cookies and proxy, solve the challenge in a temporary session, return the HTML and destroy the session. Automatic mode also tries this fallback if the browser returns to the login page twice despite renewing its session. Explicit credential, network and extraction errors do not trigger it. A tracker known to need this fallback, such as YGGReborn, can prioritize it after lightweight HTTP fetches.

The default image comes from [smeinecke/FlareSolverr](https://github.com/smeinecke/FlareSolverr). Its weekly rebuilds pick up available security updates. The [official image](https://github.com/FlareSolverr/FlareSolverr) remains supported.

**Switching is optional.** Updating the dashboard leaves your Compose file unchanged. Update Tracker Dashboard first, then set the `image` of `tracker-dashboard-flaresolverr` to `ghcr.io/smeinecke/flaresolverr:latest`. To switch back, use `ghcr.io/flaresolverr/flaresolverr:latest`. Recreate only that service in Dockge-Enhanced or run the commands below. Keep your existing network and proxy settings.

```sh
docker compose pull tracker-dashboard-flaresolverr
docker compose up -d --no-deps tracker-dashboard-flaresolverr
```

The included `docker-compose.yml` already contains FlareSolverr and TRAWL. For an existing stack, first add FlareSolverr:

```yaml
services:
  tracker-dashboard-flaresolverr:
    image: ghcr.io/smeinecke/flaresolverr:latest
    container_name: tracker-dashboard-flaresolverr
    restart: unless-stopped
    network_mode: "container:tracker-dashboard"
    environment:
      HOST: 127.0.0.1
      # Avoid logging request bodies, which contain session cookies.
      LOG_LEVEL: warning
      TZ: Europe/Paris
```

Then add TRAWL as a fallback. The `baseline` image is chosen for compatibility with older CPUs, kernels and Synology NAS devices; it does not promise lower CPU/RAM use than FlareSolverr.

```yaml
services:
  tracker-dashboard-trawl:
    image: ghcr.io/germondai/trawl:baseline
    container_name: tracker-dashboard-trawl
    restart: unless-stopped
    network_mode: "container:tracker-dashboard"
    environment:
      PORT: 8192
      LOG_LEVEL: warn
      TZ: Europe/Paris
```

Sharing the main container's network matters: FlareSolverr is reachable internally at `http://127.0.0.1:8191`, TRAWL at `http://127.0.0.1:8192`, and both can reuse local SOCKS tunnels created by SSH proxies. No anti-bot service port is exposed on the host. Override the URLs with `FLARESOLVERR_URL` or `TRAWL_URL` if needed.

## Fast fetching (curl-impersonate)

**[curl-impersonate](https://github.com/lexiforest/curl-impersonate)** imitates Chrome's TLS/HTTP2 fingerprint to handle passive anti-bot filtering without a browser. The dashboard uses it automatically for complete HTTP login and for browser-mode trackers with a cookie. Fallback is automatic. Configure it under **Proxies → Browser engine → Fast fetching** (enabled by default).

## Random User-Agent

User-Agents are rotated automatically using `top-user-agents` for new HTTP sessions and browser contexts.

## Add a tracker

Built-in definitions are in `config/trackers/*.json` (one JSON file per site: login, page to fetch and fields to extract). New definitions are detected at startup and offered for activation.

The full list is in [Built-in trackers](trackers.md).

To help add a site, ideally provide its name, base URL, login URL and any special login method, statistics page URL, an anonymized HTML sample without session data, fields to extract and CMS if known (UNIT3D, Gazelle, Luminance…).

Common fields:

| Field | Purpose |
| --- | --- |
| `uploadedBytes` | Upload |
| `downloadedBytes` | Download |
| `ratio` | Ratio |
| `bufferBytes` | Buffer |
| `seeding` | Seeding torrents |
| `seedBonus` | Bonus points |
| `tokens` | Tokens |
| `unreadMessages` | Unread private messages |

Ratio and buffer can be calculated from upload/download if not exposed directly.

### Simplified definition format

```json
{
  "id": "example",
  "name": "Example Tracker",
  "baseUrl": "https://example.org",
  "enabled": false,
  "login": {
    "url": "login",
    "method": "POST",
    "contentType": "form",
    "body": { "username": "{{username}}", "password": "{{password}}" },
    "failurePatterns": ["login"]
  },
  "fetch": {
    "url": "account",
    "mode": "http",
    "responseType": "html",
    "fields": {
      "uploadedBytes": {
        "regex": "Upload[^0-9]*(?<value>[0-9.,]+\\s*(?:GB|GiB|TB|TiB))",
        "transform": "bytes"
      }
    }
  }
}
```

### Available transformations

| Transformation | Effect |
| --- | --- |
| `bytes` | Converts `1.5 GB`, `800 MiB`, `2 To`, `276 Gio`… to bytes |
| `number` | Decimal number |
| `integer` | Integer |
| `string` | Preserves text |

## Acknowledgments

- [Autovisit](https://github.com/Gusdezup/Autovisit) — inspiration for 2FA (TOTP) support.
- [CloakBrowser](https://github.com/CloakHQ/CloakBrowser) — optional stealth Chromium engine.
- [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr) — Cloudflare challenge solving through an optional internal sidecar.
- [TRAWL](https://github.com/germondai/trawl) — FlareSolverr-compatible anti-bot fallback when the first fallback fails.
- [qui](https://github.com/autobrr/qui) · [Official icon](https://github.com/autobrr/qui/blob/v1.39.0/web/public/favicon.png) © 2025–2026 s0up & autobrr contributors, [GPL-2.0-or-later](https://github.com/autobrr/qui/blob/v1.39.0/LICENSE).
- [cross-seed](https://github.com/cross-seed/cross-seed) — injected-torrent detection and official logo (Apache-2.0 license).
- Everyone contributing tracker definitions.
