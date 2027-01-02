<p align="center">
  <img src="public/logo.png" alt="Tracker Dashboard" width="260">
</p>

# Tracker Dashboard

[Français](README.md) | **English**

Track your ratio, buffer, bonus points and seeding torrents across BitTorrent trackers on one page. Tracker Dashboard schedules visits, keeps a history and can alert you when a login fails.

[Installation](#installation) · [Built-in trackers](#built-in-trackers) · [Screenshots](#screenshots) · [Guides](#guides)

## Recent updates

- **2 January 2027 · IPTorrents** The dashboard reads the exact bonus points total with or without a browser. If only a rounded value such as "1.2K" is available, the field stays empty. Both account bar layouts still support transfer totals and ratio.
- **1 January 2027 · [Collectors](docs/observability.md)** Connect local or remote services by Docker name, domain, IPv4, IPv6 or `localhost`. Collector cards explain connection errors. Click **Collect** on an existing card to retry immediately.
- **1 January 2027 · [FYQ Tracker](docs/configuration.en.md#fyq-tracker)** Select **FYQ Tracker** from the built-in trackers, save your key from **Automatisation > Torznab** and click **Add**. The session cookie is optional. Changing the source keeps unsaved form values. If you reopen the card while saving, it shows the confirmed source as soon as the server responds.
- **30 December 2026 · [WireGuard](docs/configuration.en.md#wireguard-wireproxy-on-linux)** Under **Settings > Proxies**, import a `.conf` profile for all or selected trackers and test the exit IP. If the tunnel is unavailable, the dashboard blocks those requests. Install Wireproxy separately on Linux. The Docker image does not include the binary.
- **30 December 2026 · [LeSaloon v3](docs/trackers.md)** Under **Add a tracker > Built-in tracker**, select **LeSaloon v3**, save your session cookie from lsv3.net and click **Add**. The browser reads statistics and gold points from the home page without an API key. The v2 entry remains available. If your custom v3 entry already works, keep using it to avoid duplicate requests.
- **December 30, 2026 · [autobrr](docs/observability.md#autobrr)** Track IRC channels, last announces, status changes, feeds and pushes in Observability. If you use Prowlarr, review the requests it attributes to autobrr by indexer.
- **29 December 2026 · [Per-tracker collection engine](docs/configuration.en.md#web-collection-engine)** Automatic remains the default. Choose an engine under advanced options and compare success rates, durations and failure causes. The Proxies page also checks service compatibility. In automatic mode, if the browser cannot extract statistics from the page, that error does not trigger a request to FlareSolverr or TRAWL.
- **27 December 2026 · [Usenet login](#usenet)** Test web credentials without re-entering the API key. The card changes only when you click **Save**.
- **27 December 2026 · [Usenet profile import](#local-json-profiles)** In "My indexers", select one or more JSON files from your device.
- **27 December 2026 · [Usenet catalog](#usenet)** Expand **Add an indexer** to see available login methods or create a custom indexer in Guided or Expert mode.
- **27 December 2026 · [BitTorrent and Usenet sidebar](#screenshots)** Switch networks under "My sites" to access your trackers or indexers. The switch changes the shortcuts and the Add button. Your dashboard keeps its layout.
- **27 December 2026 · Guided wizard** The wizard remembers the selected engine. For UNIT3D trackers, click the gear next to "My trackers" under "BitTorrent", select the tracker and expand "Advanced options" to save a personal API key if the site supports `/api/user`. Recognized older entries work without recreating them or migrating the database. Unrecognized custom configurations remain unchanged.
- **26 December 2026 · Turnstile diagnostics** When a login form receives no token, the browser reports a recognized Cloudflare code or a script or iframe loading error and suggests what to check. If there is no evidence, the cause remains unknown. This failure no longer saves an HTML copy of the form.
- **26 December 2026 · HD-Space and V3X** HD-Space reads statistics from both the new account bar and the previous table. On V3X, the browser waits for the activity page or login form before deciding whether the session is valid.
- **26 December 2026 · [Usenet on the dashboard](#usenet)** Click **+ Usenet** to mix indexers and trackers in a shared grid or display them in separate sections. Cards, Rows and Compact views show subscriptions, expiry dates and quota usage. Enable daily sync through the proxy for supported accounts. Click an indexer name to open its website. [PR #309](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/309)
- **26 December 2026 · Accent color** Select the dot between the theme and language controls at the bottom of the sidebar. Pick one of eight colors or choose a custom shade. Your browser remembers the color and adjusts its contrast for light, dark and system themes. Select "Restore green" to reset it.
- **26 December 2026 · Compact view and Priorities filter** Under "Overview" in the sidebar, choose "Cards", "Rows" or "Compact". In compact view, select a card to see the 30-day ratio trend and account statistics in a side panel. On mobile, the panel opens over the grid. Close it with the close button or Escape. Your browser remembers the view. In Cards, Rows and Compact, "Priorities" narrows search results to accounts with errors, maintenance, stale data or a breach of an enabled global or per-tracker threshold for ratio, buffer or session age. The counter shows the number of affected accounts. Turn off this filter to reorder cards.
- **26 December 2026 · Dashboard sorting** On mobile and desktop, use "Sort by" next to the search field to see the lowest ratios or largest uploads first. The arrow reverses the order. Your browser remembers the setting across card and row views. Select "Manual order" and clear the search to drag cards again.
- **25 December 2026 · YGGReborn** The seeding count now uses the new active torrents page. The next refresh picks up the change without any account changes.
- **25 December 2026 · FlareSolverr** New installations use [smeinecke/FlareSolverr](https://github.com/smeinecke/FlareSolverr), rebuilt weekly. Existing installations can keep the official image or [switch images](docs/configuration.en.md#cloudflare-fallback-flaresolverr-then-trawl).
- **December 23, 2026 · PepeTorrent** Sign in to the recovery portal with your username or email address and password. Add your personal API key and enable API reads to see remaining request and download quotas alongside points and rank.
- **December 23, 2026 · SpeedApp, ZXX CLUB and Seedpool** SpeedApp reads account stats with `profile.basic` and `profile.full`. ZXX CLUB supports API reads for transfer totals and ratio. Seedpool signs in with saved credentials. Web checks continue alongside API reads.
- **December 19, 2026 · Last DL** Cards and the rows view show the latest addition per tracker among torrents still in your clients, excluding detected cross-seeds even when several services share a marker. For ruTorrent, only torrents with an `addtime` recorded by the `seedingtime` plugin count.
- **December 19, 2026 · qBittorrent**: Use an API key or a WebUI account in BitTorrent clients and Observability. Import keeps the saved authentication method and credentials.
- **December 18, 2026 · Security**: Both Docker images now pick up Debian patches weekly. Update the browser service too if you use it.
- **December 18, 2026 · qBittorrent**: BitTorrent clients and Observability share WebUI sessions and identify which request was denied.
- **December 18, 2026 · Observability**: Fixed login with qBittorrent 5.3.1. You can now delete a collector and choose whether to keep or erase its history.
- **December 18, 2026 · [Cross-seeding](docs/observability.md#cross-seeding)**: Compare Prowlarr searches, additions from cross-seed and qui, and torrents actually seeding in qBittorrent or Hydranos.
- **December 17, 2026 · [BitTorrent and Usenet observability](docs/observability.md)**: See which apps query your indexers, compare results and track transfers.

[Update history](docs/changes.md)

![Dashboard with sample data](screens/dashboard-en.png)

Under "Overview", select Cards, Rows or Compact and select the "Full width" icon to use all available space. Select it again to center the view at a limited width. Your browser remembers the setting separately for each view. Only Compact uses full width by default. If the browser cannot save the setting, your choice stays active in the tab until you reload.

![Compact view with the side panel open and sample data](screens/compact-en.png)

## Installation

1. Import the [Docker Compose file](docker-compose.yml) into Dockge-Enhanced or run `docker compose up -d` in the folder containing the file.
2. Open `http://your-server:3000` and create your administrator account.
3. Add your trackers and schedule visits. Connections are direct by default. If you use a proxy, [configure it](docs/configuration.en.md#proxies) before your first visit.

Back up `./config`. It holds your credentials, settings and history. [Unraid installation](unraid/README.md)

## Built-in trackers

Of the [81 built-in trackers](docs/trackers.md), 28 offer an API option for statistics. [Add a missing tracker](docs/configuration.en.md#add-a-tracker)

## Screenshots

[BitTorrent sidebar](screens/menu-bittorrent-en.png) · [Usenet sidebar](screens/menu-usenet-en.png)

In **BitTorrent**, open **My trackers** for account details or use the gear next to it to configure active trackers. Click **Add a tracker** to reveal the built-in catalog and the Guided and Expert modes. The chevron points down when the menu is open. **Sync trackers** only refreshes BitTorrent accounts. In **Usenet**, open **Activity and quotas** or **My indexers**. **Add an indexer** expands the catalog and both setup modes. Display, notifications, proxies and automatic visits are under **Settings**.

To hide Usenet on all devices, clear **Show the Usenet menu** under **Settings > Display** and click **Save**. The sidebar stays on BitTorrent and the **+ Usenet** button disappears from the dashboard. Data collection continues and your data is preserved. Select the checkbox again to restore your Usenet views.

[Tracker details](screens/fiche-tracker-en.png) · [Charts](screens/graphiques-en.png) · [Configuration](screens/configuration-en.png)

[Overview](screens/observability/overview-en.png) · [Indexers](screens/observability/indexers-en.png) · [Applications](screens/observability/apps-en.png) · [Transfers](screens/observability/transfers-en.png) · [Comparison](screens/observability/compare-en.png) · [Cross-seeding](screens/qui/cross-seeding-en.png)

## Usenet

On the dashboard, enable **+ Usenet** and choose **Separate sections** (default) or **Shared grid**. The browser remembers your choice across **Cards**, **Rows** and **Compact** views. Usenet activity covers the last 30 days. The **Usenet** tab keeps its own date range and layout.

In the shared grid, search and sorting by **Name** apply to both types of sites. Other sorts distribute indexers among trackers while preserving tracker order. In Rows, green column labels describe indexer data. To reorder trackers by dragging cards, switch back to separate sections in Cards.

All three views show the plan and expiry date or "Lifetime" when available. API and NZB meters show usage within the quota window. Green changes to yellow at 75% and red at 90%. The ≈ symbol marks Prowlarr estimates when the site provides no reading. They exclude cached searches. Usage without a known limit appears as a count. The ∞ symbol means unlimited. Searches and grabs follow the selected date range in the tab or the last 30 days on the combined dashboard.

Under **Usenet > Add an indexer**, open **Built-in indexer** to see available sites, including local JSON profiles. The blue server indicates Newznab API support, the green key indicates auto-login, the yellow cookie indicates a manual session and the browser marks pages that require the browser runtime. Choose a site and confirm with **Add** in **My indexers**.

For a site outside the catalog, open **Custom indexer**.

- **Guided** asks for the name and HTTPS domain, then the login method. Review the details before creating the card.
- **Expert** also lets you combine a web session and API on the same domain and specify the exact sign-out button text. Enter paths such as `/login` or `/api` without keys or query strings.

Under **My indexers > Configure > Login and sync**, enter only the credentials you want to add or replace.

1. Click **Test connection**. To verify auto-login, enter both username and password and leave the cookie blank. If an API key is already saved, leave its field blank to keep it. This web login test uses no API searches.
2. After a successful test, check the daily sync setting and click **Save** within five minutes. Saving reuses the test result without contacting the indexer again. Changing credentials requires another test.

A failed test or leaving the form without saving keeps the card unchanged. To replace just the API key, enter the new key and leave the web fields blank. **Clear credentials** removes all credentials from the card after confirmation.

With credentials, Tracker Dashboard tries to log in again when a session expires. The form must accept a simple POST with `username` (or `email` in email mode) and `password`. For CAPTCHA or two-factor authentication, use a session obtained manually. API quotas require an `apilimits` response. Each API check uses one search.

Manage standalone accounts without Prowlarr search history in **My indexers**. Removing an account clears its credentials, saved subscription and any custom definition created in the interface. Local JSON files remain in place. Manage imported indexers in Prowlarr.

Built-in favicons are cached locally using the global proxy without account credentials. Use **Refresh logos** to retry. Local PNGs take priority. Aliased profiles use neutral initials and skip remote icons.

[Usenet cards](screens/usenet-cards.png) · [Separate sections](screens/usenet-mixed-cards.png) · [Shared grid](screens/usenet-joined-cards.png)

Choose **Cards** for details, **Rows** to sort columns, or **Compact** to compare trends. Click an indexer name to open its website in a new tab. Aliased profiles hide this link. Use **Details** or click elsewhere on a compact card to view account details and edit your subscription. Press Escape to close. Search filters indexers while keeping period totals unchanged. The browser remembers card size and full width separately from tracker views.

Enable Prowlarr in **Observability > Collectors** and run a collection. The **Usenet** tab shows indexers over 7, 30, 90 or 365 UTC days. Opening the page runs no searches. Hit rate excludes errors, unknown counts, RSS and comparison queries. Exclusive and shared releases cover only Usenet indexers compared in the latest 50 successful comparisons during the period. Running a comparison may consume quota.

Use **Edit subscription** to enter a plan, expiry date, annual price in euros and missing limits. Personal values override local profile defaults, then Prowlarr settings. Remaining quotas are estimates over rolling 1 or 24 hour windows (searches plus RSS, or NZB grabs). Usage outside Prowlarr is invisible. Cards flag expiry within 14 days, remaining quota at or below 10%, and suspensions observed for at least one hour.

Enable SABnzbd to track completions. Estimated cost divides the prorated annual price by completed downloads matched by a unique ID. Title and host matches are tentative. Without a shared ID, cost remains unknown. Detail retention limits attribution and comparisons. Partial history may skew estimates.

### Login and sync

Web logins and direct Usenet indexer API requests require the global Tracker Dashboard proxy. You can use the Gluetun HTTP proxy. If the proxy is disabled or unavailable, sync fails without a direct connection.

Check the domain shown on each supported card before entering credentials. Secrets are encrypted with the local `config/observe.key` key. Back it up with the database and restrict dashboard access. Optional daily sync pauses on the first failure. If the entire sync fails, the card keeps the last reading and its original date. Opening the tab does not sync accounts. Missing logos may be fetched through the proxy. Presentation mode hides accounts in both the Usenet and combined views.

- **Quotas**. Tabula Rasa, NZBFinder and Usenet Crawler may report API and NZB limits and usage through [Newznab](https://newznab.readthedocs.io/en/latest/misc/api.html). Enter the site API key separately to enable this feature. Each sync uses one search. Tracker Dashboard reads the NZBFinder and Usenet Crawler web profiles after this search, so they may already include it. Meters, balances and alerts use the web profile for each complete quota and fall back to the API for missing quotas. Site counters reflect the last sync and appear separately from Prowlarr estimates. Tracker Dashboard does not read the Prowlarr database.
- **Web session**. Cards display recognized fields from authenticated HTML. Prowlarr can also supply a configured VIP expiry. Manual entries take precedence. NZBPlanet and Usenet Crawler support simple form login. Use your account email address for Usenet Crawler. NZBPlanet keeps sidebar counters and the membership badge if the profile is unavailable. For both sites, the collector spaces out requests. A temporary 503 may trigger one extra profile read without resubmitting the login form. The card reports HTTP errors and any manual verification required. Other built-in sites use a session cookie. Interactive checks require manual input. Tabula Rasa uses the Newznab API key only. No cookie is required.
- **Profile details**. Depending on the site, cards show membership, account dates, daily counters and lifetime downloads. NZBPlanet adds retention, invites and badges. NZBFinder shows payment dates and amounts without transaction IDs. altHUB provides 30 days of activity. A past Premium expiry is separate from the current expiry. Tabula Rasa uses Newznab quotas and ignores advertised plans. Triboo adds account status and 90-day statistics without storing titles.
- **NZBKing**. Select **NZBKing** under **Usenet > My indexers** and configure the global proxy. Test your username and password, then save with automatic sync enabled to renew expired sessions. Saving a `__Host-nzbking` cookie replaces your credentials and requires manual renewal. The card shows daily and short-term weighted units separately. RSS tokens are independent. Account monitoring works without Prowlarr.
- **Optional Newznab bridge**. Open "Newznab bridge" on the synced NZBKing card. Enter the Tracker Dashboard origin reachable by your clients and your personal RSS key. Click "Enable". Copy the base URL into Prowlarr (Generic Newznab, `/api` path) and directly into Remix (Newznab). Use the separate local key for each client. Select category 8000 (Other). The feed supports text searches and omits sizes. Avoid minimum size filters and prefer manual searches.
  - The bridge uses the global proxy and the account session for NZB downloads. Only one account per site can enable it. Use a trusted network or HTTPS, protect logs containing URLs and keep keys private. Signed links expire after 24 hours. Rotating keys revokes old links. Replacing the account credentials disables the bridge.
  - Both clients share a 24-hour search and NZB cache. Remote searches are limited to one per hour across restarts. The first uncached test searches for "ubuntu". A keepalive request after 25 idle days preserves the RSS key. The card shows the next allowed search time. The exact RSS token balance is unknown. Downloads consume account units. Refresh the card to check the latest balance.
- **Triboo**. Choose **Triboo** under **Usenet > My indexers** even without Prowlarr. Configure a proxy in Tracker Dashboard and sign in manually on [triboo.top](https://triboo.top/) through the same network exit. Enter only `PHPSESSID=…` in the session field. The card reads the NZB quota from the member menu without downloading files. There is no direct network fallback. Renew expired sessions manually.

Local profiles support two optional relative HTTPS paths on the declared host. The optional `marker` field specifies the exact logout button text. Use `"quotas": false` to hide quotas. `login` points to a simple POST form with `username` and `password` fields. `account` points to the account page. Without `login`, supply a session. Review files before installing them. Never include secrets in these files.

Profiles may include a timestamped local snapshot such as `"snapshot": {"at":"2026-01-15T12:00:00Z","fields":[{"label":"Points","value":"42"}]}`. These fields appear in the details and stay unchanged until you replace the file. Remove this block before sharing a profile.

### Local JSON profiles

In **Usenet**, open **Add an indexer** or **My indexers**. Click **Import JSON profiles** and choose one or more trusted files (up to 32 KiB each). The app shows a result for each file and selects the first available new profile. Click **Add** or **Configure** if Prowlarr already imported the site. Check the domain before entering credentials.

The app saves profiles in `config/usenet/` without a restart. Importing contacts no indexers and rejects existing domains, built-in profiles and personal readings (`snapshot`). Enter credentials only in the account form. Refreshing the indexer list keeps the current batch running.

Each import gets a new local identifier. If you delete a file on the server and import it again, click **Configure** and validate the credentials again before enabling daily sync. Existing profiles keep working.

The directory must support hard links so that only complete files appear. An existing destination file stays intact even if it is unreadable. If your volume does not support hard links, use the manual installation described below.

Set `alias` to mask the displayed name and host in Usenet and Observability reports. Account and comparison keys stay unchanged. Choose a neutral monogram. This display setting depends on the local file and does not anonymize the source database.

Local profiles can map reading labels to meters with an optional `summary` object. For example, `"summary": {"grabUsed":"Used","grabs":"Limit","periodDays":"Window"}` maps three numeric readings. Other supported keys are `queryUsed`, `queries`, `credits` and `expiry`. Set `expiry` to the batch label without the ` · YYYY-MM-DD` suffix. The card shows the credit balance and first expiry on or after today’s UTC date.

**Check Newznab access without quota counters**

For an indexer that accepts API key searches without returning quota counters, import a profile with `newznab` and `"quotas": false`. This fictional example uses a standard API path.

```json
{ "version": 1, "name": "Example", "host": "search.example.org", "monogram": "EX", "newznab": "/api", "quotas": false }
```

The relative path must end in `/api`. Check the domain and enter your API key in the account form. Click **Test connection**, then **Save**. Each test or sync runs one HTTPS search through the global proxy with a limit of one result. The card reports whether the API accepted the search, even if it returned no results. This only confirms key validity when the site requires a key for searches. The collector uses no cookies, login forms or browser. Daily sync is optional.

Before rolling back to a version that does not recognize `newznab`, click **Clear credentials** to remove the saved key and stop daily checks. If you mask a Prowlarr domain, keep a copy of the profile with its `alias` and without the `newznab` field. Replace the file with that copy before rolling back. Older versions ignore an incompatible profile, which can expose the original site name. If you have already rolled back, restore a compatible version to manage credentials.

**JSON API with a session cookie**

If the site allows automated account checks, use a `json` block without `layout`, `login`, `account`, `marker` or `snapshot`. Check the domain and route before importing. The profile contains only the cookie name. Enter its value in the account form, click **Test connection**, then **Save**.

Paste the complete cookie value without adding its name or an `=` sign. If you edit the file on the server, the session remains tied to the original JSON definition. Restoring that definition with the same installation ID can reactivate the session. To remove it permanently, click **Clear credentials** before editing the file.

Each test or sync sends one HTTPS GET to the profile domain through the global proxy. The collector rejects redirects and HTML and never launches a browser. If the session expires or a counter is missing, automatic sync stops and the last reading remains visible.

In this fictional example, `quota.count` reads an integer from a nested object. Define 1 to 20 required fields with JSON integer values from 0 to 1,000,000,000. The optional `minus` path specifies a counter to subtract, with a minimum result of zero.

```json
{
  "version": 1, "name": "Example", "host": "stats.example.org", "monogram": "EX",
  "json": {
    "route": "/v2/stats", "cookie": "sid",
    "fields": [
      { "label": "Used", "path": "quota.count" },
      { "label": "Limit", "path": "quota.max" },
      { "label": "Remaining", "path": "quota.max", "minus": "quota.count" }
    ]
  },
  "summary": { "grabUsed": "Used", "grabs": "Limit" }
}
```

For a dynamic profile, replace `login`, `account` and `snapshot` with a `layout` object. Set `route` to a relative path, `cookie` to the cookie name, `ready` to a CSS selector and `fields` to a list of objects with `label` and `selector`. Each field reads the first integer by default. Use `index` to select another integer starting at zero. Supply the session value in the account form only. The matching browser service runs the page in an isolated session through the global HTTP or HTTPS proxy. A failed daily sync pauses the schedule.

Optional fields are omitted when absent. If the interval between the earliest and latest dates exceeds the stated duration, the card flags the duration once and keeps each date as reported.

You can also place one file per indexer in `config/usenet/` on the server and refresh the tab. This fictional example matches an indexer configured in Prowlarr

```json
{
  "version": 1,
  "name": "Example",
  "host": "api.example.invalid",
  "monogram": "EX",
  "defaults": { "plan": "Free", "queries": 100, "grabs": 10, "hours": 24 }
}
```

The API host identifies the indexer. The name distinguishes profiles sharing a host. Both `defaults` and `logo` (base64 PNG without a prefix) are optional. Limits are 100 files and 32 KiB per file. Reading a profile makes no network requests. Only share permitted generic values, without keys, personal URLs or account data. Git and the Docker build context exclude these files. Values entered in the UI stay in the local database.

## Guides

- [Advanced configuration](docs/configuration.en.md): Cookies, two-factor authentication, multiple accounts, BitTorrent clients, notifications and proxies.
- [Observability](docs/observability.md): Connect collectors, identify application names reported by Prowlarr and track transfers.
- [Prometheus and Grafana](grafana/README.md): Metrics export and dashboard.

---

A [Tracker-Dashboard](https://github.com/Tracker-Dashboard) project with [Zup](https://github.com/Gusdezup) ([Autovisit-Web](https://github.com/Gusdezup/Autovisit-Web)). [Report an issue](https://github.com/Tracker-Dashboard/tracker-dashboard/issues) · [Acknowledgments](docs/configuration.en.md#acknowledgments) · [⭐ Star the project](https://github.com/Tracker-Dashboard/tracker-dashboard/stargazers)
