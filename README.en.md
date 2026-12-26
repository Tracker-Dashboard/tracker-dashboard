<p align="center">
  <img src="public/logo.png" alt="Tracker Dashboard" width="260">
</p>

# Tracker Dashboard

[Français](README.md) | **English**

Track your ratio, buffer, bonus points and seeding torrents across BitTorrent trackers on one page. Tracker Dashboard schedules visits, keeps a history and can alert you when a login fails.

[Installation](#installation) · [Built-in trackers](#built-in-trackers) · [Screenshots](#screenshots) · [Guides](#guides)

## Recent updates

- **26 December 2026 · HD-Space and V3X** HD-Space reads statistics from both the new account bar and the previous table. On V3X, the browser waits for the activity page or login form before deciding whether the session is valid.
- **26 December 2026 · Accent color** Select the dot between the theme and language controls at the bottom of the sidebar. Pick one of eight colors or choose a custom shade. Your browser remembers the color and adjusts its contrast for light, dark and system themes. Select "Restore green" to reset it.
- **26 December 2026 · Compact view and Priorities filter** Under "Dashboard" in the sidebar, choose "Cards", "Rows" or "Compact". In compact view, select a card to see the 30-day ratio trend and account statistics in a side panel. On mobile, the panel opens over the grid. Close it with the close button or Escape. Your browser remembers the view. In Cards, Rows and Compact, "Priorities" narrows search results to accounts with errors, maintenance, stale data or a breach of an enabled global or per-tracker threshold for ratio, buffer or session age. The counter shows the number of affected accounts. Turn off this filter to reorder cards.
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

Under "Dashboard", select Cards, Rows or Compact and check "Full width" to use all available space. Uncheck it to center the view at a limited width. Your browser remembers the setting separately for each view. Only Compact uses full width by default. If the browser cannot save the setting, your choice stays active in the tab until you reload.

![Compact view with the side panel open and sample data](screens/compact-en.png)

## Installation

1. Import the [Docker Compose file](docker-compose.yml) into Dockge-Enhanced or run `docker compose up -d` in the folder containing the file.
2. Open `http://your-server:3000` and create your administrator account.
3. Add your trackers and schedule visits. Connections are direct by default. If you use a proxy, [configure it](docs/configuration.en.md#proxies) before your first visit.

Back up `./config`. It holds your credentials, settings and history. [Unraid installation](unraid/README.md)

## Built-in trackers

Of the [79 built-in trackers](docs/trackers.md), 27 offer an API option for statistics. [Add a missing tracker](docs/configuration.en.md#add-a-tracker)

## Screenshots

[Tracker details](screens/fiche-tracker-en.png) · [Charts](screens/graphiques-en.png) · [Configuration](screens/configuration-en.png)

[Overview](screens/observability/overview-en.png) · [Indexers](screens/observability/indexers-en.png) · [Applications](screens/observability/apps-en.png) · [Transfers](screens/observability/transfers-en.png) · [Comparison](screens/observability/compare-en.png) · [Cross-seeding](screens/qui/cross-seeding-en.png)

## Guides

- [Advanced configuration](docs/configuration.en.md): Cookies, two-factor authentication, multiple accounts, BitTorrent clients, notifications and proxies.
- [Observability](docs/observability.md): Connect collectors, identify application names reported by Prowlarr and track transfers.
- [Prometheus and Grafana](grafana/README.md): Metrics export and dashboard.

---

A [Tracker-Dashboard](https://github.com/Tracker-Dashboard) project with [Zup](https://github.com/Gusdezup) ([Autovisit-Web](https://github.com/Gusdezup/Autovisit-Web)). [Report an issue](https://github.com/Tracker-Dashboard/tracker-dashboard/issues) · [Acknowledgments](docs/configuration.en.md#acknowledgments) · [⭐ Star the project](https://github.com/Tracker-Dashboard/tracker-dashboard/stargazers)
