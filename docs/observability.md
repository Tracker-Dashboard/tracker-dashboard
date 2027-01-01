# BitTorrent and Usenet observability

[Français](observabilite.md) · [Home](../README.en.md)

## Setup

Open **Observability → Collectors** as administrator. Enter a label, service type, base URL and credentials. Save with collection off, click **Test**, then edit the source to enable polling. Use **Collect** for an immediate snapshot. Testing reads service APIs without recording events.

**Collectors and applications.** A collector reads a service you configure. The **Applications** tab shows names from Prowlarr history. Tracker Dashboard uses the reported source, falling back to the User-Agent without its version. A label such as Sonarr does not prove that the program is installed or identify the machine. The Collector column names the Prowlarr instance that recorded the calls. Jackett only supplies the indexer list.

| Example | Internal URL | Credential | Suggested interval |
|---|---|---|---|
| Prowlarr | `http://prowlarr:9696` | API key | 5 minutes |
| Jackett | `http://jackett:9117` | API key | 60 minutes |
| qBittorrent | `http://qbittorrent:8080` | WebUI credentials or API key | 10 minutes |
| Hydranos | `http://hydranos:8199/api/engines/hoard` | Hydranos credentials | 10 minutes |
| cross-seed | `http://cross-seed:2468` | optional v7 session | 15 min |
| Cross-Seed-Enhanced | `http://enhanced:2469` | optional service | 15 min |
| qui | `http://qui:7476` | `crossSeed` · `read` | 15 min |
| [autobrr](#autobrr) | `http://autobrr:7474` | read-only API key | 5 min |
| SABnzbd | `http://sabnzbd:8080` | full API key | 5 minutes |

If your version of qBittorrent supports API keys, select **API key** and paste the key without the `Bearer` prefix. Use the WebUI address. Your proxy must forward the `Authorization` header. Both modules encrypt the key on disk. Back up `config/observe.key` with the database and protect both files. Import keeps the saved authentication method and credentials. Test the collector before enabling it.

**WebUI account** — BitTorrent clients and Observability reuse an in-memory session when the WebUI address and credentials match. Hydranos engine inventories stay separate. Editing credentials in a client does not update its imported copy.

If a read returns HTTP 401 or 403 after a successful read, both modules coordinate a single login and retry the read once. Continuing failures trigger a cooldown from 30 seconds to 15 minutes. A 403 at login may indicate a WebUI restriction or IP ban. Check the qBittorrent logs before retrying.

**Which URL should I use?** Enter the HTTP or HTTPS address reachable from Tracker Dashboard, including the service port and any path prefix. All collectors accept Docker names, domains, public and private IPv4 and IPv6 addresses. Examples include `http://prowlarr:9696`, `https://media.example.org/prowlarr` and `http://[::1]:9696`. Existing collectors retain their history. Click **Collect** to retry immediately.

`localhost`, `127.0.0.1` and `[::1]` refer to the loopback interface of Tracker Dashboard. For a service in a separate container with its own network namespace, use its name on a shared Docker network or an address reachable from Tracker Dashboard.

Use a trusted service and prefer HTTPS for remote connections. The collector reuses DNS answers for the duration of a sample, retains the TLS hostname and does not follow redirects. Enter the final URL without credentials, query parameters or fragments. Collectors connect directly, independently of the tracker scraping proxy. External searches use the selected service's own networking.

**If a request fails**, the card shows the known cause (DNS, connection refused, timeout, TLS, HTTP status or unexpected response). **Test** checks access without changing the last sample. Enable collection and click **Collect** to update the card.

**Import** creates an independent, disabled copy of a configured qBittorrent client. Leave credential fields empty to retain values. Disable the old source and create a new one when changing servers. Avoid multiple aliases for a single instance. Use the mapping controls to associate indexers and announce domains with accounts or a reference indexer.

Back up the configuration volume including `config/observe.key` and a consistent SQLite backup. New secrets use AES-256-GCM and a local key created with mode 0600. The key protects a database copied separately. Access to the full volume allows decryption. Jackett requires a query key. Disable parameter logging on intermediaries. Treat titles, indexer names, categories, comparison queries and exported files as private.

### Hydranos engines

Select Hydranos and enter an address such as `http://hydranos:8199/api/engines/hoard`. Use the exact case-sensitive identifier from the native `/api/engines` endpoint and your Hydranos credentials. Add one entry per engine. Avoid adding the server root alongside these entries because it includes every engine.

The native inventory selects which hashes to keep from the qBittorrent statistics. Empty engines stay empty. A native API error or missing hashes fail the sample to prevent accidental inclusion of other engines. Attribution uses the primary announce URL. Engine moves can appear at different times across polling intervals.

## Metric reference

The main views use local calculations. A dash means unavailable. UTC periods include the current partial hour or day. A partial period can distort a change against the previous window. Snapshots are independent of historical filters. Click a bar to zoom, an app to isolate its trend, or an indexer to see its sources and linked account.

| Metric | Source | Calculation | Limits |
|---|---|---|---|
| Calls and failures | Prowlarr history by ID and timestamp | recognized events, failures where successful is false, successes by subtraction | includes auth, info and grab attempts. Logical requests may be cached |
| Searches, RSS, results | indexerQuery, indexerRss, queryResults | counts by type and sum of reported results | no result deduplication. No universal manual vs automatic flag |
| Grabs and yield | successful releaseGrabbed | grabs per 100 searches | RSS may trigger grabs. Yield may exceed 100% and does not indicate completion |
| Latency and error rate | elapsedTime and successful | mean of timed uncached queries and RSS, failures / calls | HTTP status only if provided |
| Application, host, category | history source, host and categories | source grouping, host fingerprint, category values | clients behind another application may be invisible |
| Native cross-check | indexerstats | most recent one-hour sample of queries, grabs, latency, user agents and hosts | separate Applications panel, independent of filters. Never add to local totals |
| Status and quotas | indexer, indexerstatus | disabledTill and first observation of each block, queryLimit if present | no active probes or universal balance. Unblocked does not imply reachable |
| Jackett | configured Torznab indexers | catalog only | no standard passive history. Prowlarr-mediated calls count once. Direct calls would require a separate sanitized log export, with no URLs or credentials |
| Torrents, tags, categories | qBittorrent sync/maindata with rid=0 | last snapshot, positive speed means active, error or missingFiles means error | short-lived states may be missed |
| Start, completion and seed | added_on, completion_on at 100%, upload states, seeding_time | added and completed times, first seed observation, transitions and sum of hours | added time may precede actual traffic. Stalled seeds included |
| Storage, ratio and speed | completed, uploaded, downloaded, upspeed, dlspeed | logical bytes, sum uploaded / sum downloaded when positive, current speeds | hardlinks, shared files and actual blocks are unknown |
| BitTorrent traffic | counters per instance, hash fingerprint and added time | positive changes assigned to the interval end | first observation and counter decreases establish a baseline. Deletion may lose the last delta |
| Tracker | sync announces and account mappings | single attribution only if all domains agree | ambiguous group otherwise. Announce association does not establish grab origin |
| Usenet jobs | SABnzbd queue and history | first queue observation, completed and failed events, downloaded bytes at end, duration in ms, category and PAR2/unpack errors | short jobs may skip queue observation. Failures may consume traffic |
| Providers | server_stats and queue.kbpersec | day and total bytes per pseudonymous server, speed × 1024 | optional. A provider does not identify an NZB indexer |
| Download origin | raw history, download ID or infohash | unique indexer within 30 days before the event, 5 minutes clock tolerance. Otherwise identical title from −60 to +1 minutes with a missing ID | titles only give probable links. Ambiguous and missing origins stay unknown |
| Account | existing tracker page | reported ratio, traffic, bonus and other fields | local counters and tracker rules can differ |

## Active comparison

Select two to six distinct indexers, a query of at least three characters and optionally a numeric category. Requests run sequentially through Torznab/Newznab. Cancelling stops remaining work and cannot undo requests already sent. Recognized TDCompare events remain in history and are omitted from normal aggregates. Preserve the User-Agent on intermediaries.

Results are cached for six hours. Defaults allow one launch per hour and five selections per indexer over 24 hours, including failed and cancelled runs. Local budgets supplement known service restrictions. External consumption can be invisible. No scheduled searches. Only the first 100 entries per source are compared. CSV and JSON exclude download URLs.

Conflicting infohashes veto a match. Equal hashes or URL GUIDs identify exact matches. Otherwise, titles must share at least 85% of the distinct normalized words across both titles by default, with a 1% size tolerance, known sizes and compatible edition markers. Each entry must match all members of its group, once per source. Greedy grouping may depend on ordering. Marginal contribution counts exclusive groups. Redundancy divides shared entries by the source total. Pair similarity divides intersection by union. The two-circle diagram is schematic. Conclusions are specific to the selected query and category.

## Retention and alerts

The existing SQLite database gains additive obs_* tables. Two concurrent collectors, 15 seconds per request, 90 seconds per collection and delayed retries bound resource use. Prowlarr refreshes the head and backfills 500-row pages. SABnzbd reads up to four pages of 250. Long gaps and changing remote history can leave holes. Full qBittorrent snapshots are capped at 32 MiB. Increase the polling interval on large installations.

An hourly purge defaults to 365 days for both windows. Compact event identities remain until aggregates expire to prevent duplicates after shorter raw retention. Titles, references and details expire with raw history, as do comparisons. Last snapshots and baseline counters persist. Shortening retention deletes older data on the next purge.

Alerts are optional. Latency and errors require 20 calls over the past day. Other signals include blocks, stale collectors, repeated failures, traffic bursts, rare usage, 80% of comparison budget and redundancy across three samples of at least ten entries. Existing notification channels can receive a count when alerts change, at most hourly. Apprise can relay notifications to other destinations.

[TrackerTools](https://github.com/MrDDream/TrackerTools/blob/main/js/compare.js) inspired the comparison view. Its README lists MIT. This implementation was written independently, with no copied code or assets. See the [API references](observabilite.md#références).

## autobrr

HTTP sends the `X-API-Token` key in cleartext even on a private address. Use HTTP only on a trusted Docker network or LAN. If traffic leaves that network, use HTTPS or an encrypted tunnel. This precaution also applies to other collectors that send credentials.

1. In [autobrr](https://github.com/autobrr/autobrr/releases/tag/v1.94.0), open **Settings > API keys** and create a dedicated key. Grant `irc:read` for networks and channels. Add `releases:read` for statistics and `feeds:read` for feeds. Leave write and invoke permissions disabled.
2. In **Observability > Collectors**, select **autobrr**. Enter the UI URL with any path prefix, without `/api`, and paste the key alone. Save, test, then enable collection. An IRC-only key can produce a partial snapshot.
3. Open **Observability > autobrr**. To track calls through Prowlarr, also configure its collector. Opening this tab never queries your indexers.

**At the last snapshot**, `GET /api/irc` reports network connectivity and monitoring for each channel separately. The counts exclude disabled networks and channels. An old or missing last announce never triggers an alert. When enabled, local alerts flag disconnected or degraded networks, enabled channels without monitoring, and IRC errors. Each row includes both network and channel errors, so network errors appear on every channel.

`GET /api/feeds` shows the last and next runs for RSS, Torznab and Newznab feeds. One run may involve multiple HTTP requests. `GET /api/release/stats` shows totals from the history autobrr still retains across all sources. A single release may trigger several pushes. An approved push does not guarantee a completed download.

**For the selected period**, the requests come from Prowlarr history entries attributed to `autobrr` across all instances. These calls already appear in Applications. Direct access and IRC announces are excluded. The autobrr snapshots work independently of Prowlarr.

The log shows the latest 100 changes detected between successful snapshots. UTC timestamps indicate detection time. An interruption between polls can go unnoticed. A network disconnection produces a single entry for all of its channels. Raw event retention applies. The key travels in the `X-API-Token` header. The collector stores network, channel and feed names. It never requests conversations and discards IRC credentials, invite commands, feed URLs and error text.

## Cross-seeding

Prowlarr counts searches, RSS requests and grabs attributed to cross-seed or qui. Services report adds. Clients report which torrents are currently seeding. Adds count operations, not unique files. A dash means unavailable. Indexer names are linked only when they identify a unique reference. Use mappings to associate domains with accounts.

For qBittorrent and Hydranos, tags or categories named `cross-seed`, `cross-seed-link` and their dotted suffixes identify torrents. Enter separate comma-separated markers per service in the collector or in BitTorrent clients with the same URL. Ambiguous matches remain unattributed. Traffic uses differences between consecutive samples after activation, without backfill. Seeding size sums logical sizes. Hydranos exposes server-wide groups of shared, distinct and unmeasured files through `GET /api/dedup/stats`. These counts cannot establish bytes saved.

### cross-seed

1. Create and enable a cross-seed collector. The URL alone supports `GET /api/ping`. On v7 the optional `cross-seed-session` cookie value unlocks internal tRPC statistics, jobs and indexers through `/api/trpc/`. Keep the base URL free of the `/api` suffix. This privileged session may expire. Only use it over HTTPS on a trusted private network. The v7 query count is a global estimate.
2. Create and immediately copy the instance token in Collectors. Send cross-seed JSON notifications to the displayed path `/api/observe/cross-seed/<id>` on the private Tracker Dashboard address with the header `Authorization: Bearer <token>`. Use the webhook headers field on v7. For v6 and other versions without header support, use a private relay to add this header. Never put the token in a URL. Rotation and revocation take effect immediately.
3. Send a test notification from cross-seed. `TEST` returns 204 without recording data. Only `RESULTS` notifications count, at receipt. `INJECTED`, `SAVED` and `FAILURE` remain distinct. Identical results per hash, tracker and source count once during aggregate retention. Titles, paths and raw hashes from webhooks are discarded. No backfill.

Optionally connect Cross-Seed-Enhanced to monitor the queue, ETA and paused indexers using `/api/queue`, `/api/scan` and `/api/indexers` from Tracker Dashboard. No queue commands or searches are sent.

Local alerts also cover inbound traffic on marked torrents, torrents not seeding more than 24 hours after addition, at least three failures in 24 hours and 100 searches without measured results in 24 hours. Check intentional pauses and data coverage before interpreting alerts.

## qui

In **Observability → Collectors**, select **qui** and enter its URL including any base path. Create a dedicated API key with **Cross-seed → Read** and no instance restriction. The history endpoints require access across instances. Leave run and write permissions disabled. Test before enabling collection.

Leave instance IDs blank for RSS automation only. To include library searches, enter up to eight numeric qBittorrent instance IDs from qui, e.g. `1, 2`. The collector test checks credentials and history endpoints. The WebUI test only checks `/health`.

Each snapshot replaces the previous one. The collector reads up to 100 recent runs per list through `GET /api/cross-seed/runs` and `GET /api/cross-seed/search/runs?instanceId=…`. Dates filter run start times in UTC. A warning indicates truncated history. RSS candidates and torrents with matches are separate metrics. Totals exclude dry runs. No search or injection requests are sent. Tested with qui v1.39.0.

The `/results` routes add the tracker, reason, recheck and missing bytes where available. Each snapshot details up to 12 non-simulated runs, prioritizing the latest per list, with up to 200 rows per run. Details may be partial or expired. Totals use summaries without adding detail counts again.
