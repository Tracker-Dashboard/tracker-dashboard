# Update history

[Home](../README.en.md) · [Français](nouveautes.md)

## December 2026

- **25 December 2026 · FlareSolverr** New installations use [smeinecke/FlareSolverr](https://github.com/smeinecke/FlareSolverr), rebuilt weekly. Existing installations can keep the official image or [switch images](configuration.en.md#cloudflare-fallback-flaresolverr-then-trawl). [#296](https://github.com/Tracker-Dashboard/tracker-dashboard/issues/296)
- **December 18 — Docker image security** · Both images refresh Debian packages weekly even when the Node base stays unchanged. HTML parsing uses `css-what` 8.1.0. The browser service includes CloakBrowser 0.6.5 and `tar` 8.1.9 without requiring a license key.
- **18 December — [Cross-seeding](observability.md#cross-seeding)** · Combined cross-seed and qui tracking, Hydranos storage and optional Cross-Seed-Enhanced queue.
- **18 December — [qui and cross-seed](configuration.en.md#bittorrent-clients)** · Service badges, shared marker warnings, RSS automation history and library searches in qui. [Request #272](https://github.com/Tracker-Dashboard/tracker-dashboard/issues/272)

- **17 December — Observability** · Multiple service instances, search and grab history, manual comparisons and transfer tracking.

- **December 5 — Draupnirr, YGGReborn and ZXX CLUB:** existing instances automatically replace the old built-in "Yggrasil" name with "Draupnirr", preserving custom names and the technical identifier. HTTP logins for YGGReborn and ZXX now submit hidden form fields, including the CSRF token.

## November 2026

- **November 13 — Optional proxy:** trackers are no longer blocked without an active proxy, and the "Explicitly allow direct connections without a proxy" checkbox is gone. Without a proxy, connections are direct; global and per-tracker proxies remain available. See [Proxies](configuration.en.md#proxies). ([#250](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/250))
- **November 13 — Expired session:** when the WebUI session has expired or was closed in another tab, the dashboard sends you to the login page instead of showing empty cards, then brings you back to the original view after you sign in again. ([#247](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/247))
- **November 13 — Draupnirr (HTTP 419):** instances still configured with `yggrasil.xyz` move automatically to `draupnirr.xyz`; a custom domain is never changed. Cookies received after a cross-domain redirect are stored for the right site. ([#246](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/246))
- **November 12 — An address for every view:** dashboard, charts, tracker details, configuration and notifications each have their own address (`#/fiche/<tracker>`, `#/trackers/<tracker>`…). Back, F5, bookmarks and opening in a new tab work; after login you return to the requested page. ([#244](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/244))
- **November 12 — ZXX CLUB and ABNormal:** ZXX CLUB added (browser login, Cloudflare Turnstile supported). Seeding torrents can now be counted on paginated lists, used in particular for ABNormal. ([#243](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/243), [#245](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/245))
- **November 8 — Tigers-DL and AstraTorrent:** Tigers-DL is read from `mon-compte.php` since `mybonus.php` is gone; AstraTorrent is also read from its mobile cockpit. Global and per-tracker notifications are no longer sent twice, the application name stays whole in the sidebar and the README is available in English. ([#240](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/240), [#241](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/241))
- **November 5 — English version:** interface, login page, error messages, notifications and container logs are translated, with a 🇫🇷 / 🇬🇧 flag selector. ([#237](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/237))
- **November 4 — 27 new trackers:** 52PT, Blutopia, BwTorrents, CarPT, HD-Space, HDVideo, HomieHelpDesk, ItaTorrents, Kufei, LST, MuseBootlegs, NetHD, New-Asgard, Nirvana, OKPT, Panda, PT分享站 (itzmx), PWTorrents, ReelFLiX, SportsCult, Team CT Game, TeamHD, Torrenteros, TribalMixes, UBits, UniOtaku and YUSCENE. ([#235](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/235))
- **November 1 — `__Host-` cookies:** pasted `__Host-` and `__Secure-` cookies are forwarded again during HTTP fallback. The expiry-date indication added in #232 has been removed: an exported cookie's date does not establish whether the tracker still accepts it. ([#233](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/233))
- **November 1 — Nostradamus, Memphis and Tigers-DL:** Nostradamus reads its new `/user/profile/` pages; Memphis login pages are recognized again with the dark theme; Tigers-DL login supports the V3 platform. ([#232](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/232))
- **November 1 — AstraTorrent V4 and SpeedApp:** AstraTorrent statistics come from the new account dashboard (actual upload/download, Karma, active seeds), while retaining V3 compatibility; SpeedApp traffic is read from profile data, now rendered with Vue. ([#231](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/231))

## October 2026

- **October 26 — MAM:** statistics read through the site's JSON API with the `mam_id` cookie only. ([#230](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/230))
- **October 24 — C411:** Zen balance shown in the Bonus box, alongside seeding. ([#226](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/226))
- **October 23–24 — Constant card height:** the "Login KO" warning opens in a popover and the badge area keeps the same height from one card to the next. ([#223](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/223), [#228](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/228))
- **October 22 — More visible login failures:** a collapsible login-failure panel when the API still provides statistics, shorter error notifications and warnings preserved after restart. ([#221](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/221), [#222](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/222))
- **October 22 — Docker images and security:** updated Node 22 base, weekly checks for base-image updates and scans of published images; weekly rebuilds only when the base changes. ([#219](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/219), [#220](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/220))
- **October 17 — AstraTorrent V3:** corrected volumes, Karma and seeds on the new portal, support for missing ratio data and preserved mappings to historical announces. ([#217](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/217))
- **October 12 — Nostradamus:** download and seeding read from the Activity page; daily rate left blank when unavailable. ([#214](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/214))
- **October 9 — API statistics:** personal keys, statistics source selection, API/API KO badges, H&R tracking where available and a persistent warning if site login fails despite a working API. Improved V3X reading and corrected units on HD-Forever and TR4KER. ([#213](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/213))
- **October 6–7 — SceneTime and TorrentBytes:** both trackers added, including member-class extraction; SceneTime uses a session cookie. ([#209](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/209), [#210](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/210), [#211](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/211))
- **October 4 — V3X:** seeding and bonus points read from "My activity". ([#206](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/206))

## September 2026

- **September 26 — TRAWL:** corrected logging level in Compose and Unraid templates. ([#204](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/204))
- **September 23 — Browser runtime:** CloakBrowser dependencies isolated from the main application, independent publishing and protocol-version compatibility checks. ([#201](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/201), [#202](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/202))
- **September 21–22 — TR4KER:** bonus points, seeding and member-class extraction. ([#199](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/199), [#200](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/200))
- **September 21 — Cookie-only scheduling:** trackers without credentials but with a saved cookie participate in automatic refreshes. ([#198](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/198))
- **September 20 — Sessions and new trackers:** C411 switches to session-cookie-only authentication; PassThePopcorn added with cookie authentication. ([#195](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/195), [#192](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/192))
- **September 17–20 — Interface:** accessible icon-based card actions and fixes for narrow card layouts and configuration fields. ([#187](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/187), [#193](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/193), [#194](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/194))
- **September 1 — Draupnirr:** new name and domain for the former Yggrasil; the technical identifier `yggrasil` is retained to preserve existing configuration.
