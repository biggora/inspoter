# Radarr, Sonarr and Lidarr dashboard widgets — research and development plan

Status: research + plan only (no code written). Date: 2026-12-11.
Scope: the three *arr media managers (Radarr, Sonarr, Lidarr). Sibling plans in this folder: `adguard.md`, `qbittorrent-myspeed.md`, `prowlarr-seerr.md`. The shared foundation (encrypted per-workspace connection, SSRF-aware fetch, TTL cache, pre-wired widget slots) is built by another session; this plan is written against it as an interface (§4.2 lists exactly what is needed).

How to read the evidence: every API or prior-art claim carries a source tag such as `[R-auth]`. Tags resolve to full URLs in the **Sources** appendix at the end, so this file stands alone. Items marked **UNVERIFIED** were not confirmed in source or a live instance and are carried through as unverified, never promoted to fact. JSON samples are marked **synthesized from schema**: the OpenAPI specs contain no `example` fields, so field names and types are real but values are invented.

## 0. Summary of decisions

1. **Three widget kinds** — `RADARR`, `SONARR`, `LIDARR` — implemented once as a shared "arr widget" (one client core, one set of UI building blocks, one config schema factory). Not one generic `ARR` kind with an `app` option: the repo's kind model is one config schema, one icon, one i18n title and one catalogue entry per kind, and a kind per app lets an operator add the same app twice with different sections.
2. **One widget per app with selectable sections**: `stats` (counters), `health`, `queue`, `upcoming` (calendar), `disk`. Default sections `stats + health + queue`; default counters `missing + queued`. Library totals are an opt-in counter because the only way to get them is to download the whole library (§2.5).
3. **Freshness comes from server-side TTL tiers, not from per-widget polling.** The dashboard has one 60 s poll for the whole board and `resolveWidgetData` awaits every widget (`dashboard-view.tsx` `REFRESH_INTERVAL_MS = 60_000`, `Promise.all` in `dashboard-widget-data.ts`). Live data (queue, health) is cached 30 s, `wanted/missing` counts 5 min, calendar 15 min, library totals 30 min.
4. **Never let one arr instance stall the board.** Per-widget hard deadline, parallel calls, per-section failure instead of whole-tile failure, stale-if-error, heavy sections served from cache while refreshing in the background.
5. **API key only as the `X-Api-Key` header**, never in the URL. The widget config stores a `connectionId`, never a URL or secret.
6. **Out of v1**: posters/cover art, mutating actions (search, grab, remove from queue), history feed, missing-item list, month calendar grid, notifications into InSpotter alerts (see §3.9).

---

## 1. Prior art

What other dashboards show for these three apps, read from source (not marketing text). Pinned refs and line numbers are in the per-tool research notes; URLs are in the Sources appendix. Where a tool has no first-party widget this is stated with the URL that was checked.

### 1.1 Homepage (gethomepage/homepage, branch `main`)

| Widget / view | Fields / metrics shown | Endpoints + response fields mapped | Config options | Refresh |
|---|---|---|---|---|
| **Radarr** stat blocks `[H-radarr]` | 4 blocks: **Wanted**, **Missing**, **Queued**, **Movies** | `GET /api/v3/movie` (whole library, counted client-side): wanted = `monitored && !hasFile && isAvailable`; missing = `monitored && !hasFile`; "Movies" = `hasFile`. `GET /api/v3/queue/status` → `totalCount` = Queued | `url`, `key`, `enableQueue` (default false), optional `fields: [wanted, missing, queued, movies]` `[H-docs-radarr]` | No interval passed to SWR; SWR defaults only (fetch on mount, revalidate on focus). Inferred from absence of `refreshInterval`, not a doc statement `[H-useapi]` |
| **Radarr** queue list (needs `enableQueue`) `[H-radarr]` `[H-queue-entry]` | One progress bar per queue item: title, progress %, "activity – timeLeft" | `GET /api/v3/queue/details`, mapped `{trackedDownloadState, trackedDownloadStatus, timeLeft←timeleft, size, sizeLeft←sizeleft, movieId, status}`; sorted `downloading` first, then by `sizeLeft/size`. Progress = `clamp((1 − sizeLeft/size) × 100, 0, 100)`. Title looked up in the full movie list by `movieId` | same | same |
| **Radarr** calendar integration `[H-cal-radarr]` | Events per release type (In Cinemas / Physical / Digital); completed = `hasFile` | `GET /api/v3/calendar` with `start,end,unmonitored`; reads `inCinemas, physicalRelease, digitalRelease, hasFile, titleSlug` | calendar widget: `integrations[].{type,service_group,service_name,color,baseUrl,params.unmonitored}` `[H-docs-calendar]` | window = shown date −3 / +3 months |
| **Sonarr** stat blocks `[H-sonarr]` | 3 blocks: **Wanted**, **Queued**, **Series** | `GET /api/v3/wanted/missing` → `totalRecords`; `GET /api/v3/queue` → `totalRecords`; `GET /api/v3/series` → array length | `url`, `key`, `enableQueue`, `fields: [wanted, queued, series]` | as above |
| **Sonarr** queue list `[H-sonarr]` | Bar per item; title "Series: Episode title" | `GET /api/v3/queue/details`, same mapping as Radarr plus `seriesId, episodeTitle` | same | same |
| **Sonarr** calendar `[H-cal-sonarr]` | "Series SxxEyy" events | `GET /api/v3/calendar?start&end&unmonitored&includeSeries=true&includeEpisodeFile=false&includeEpisodeImages=false` | as above | as above |
| **Lidarr** stat blocks `[H-lidarr]` | 3 blocks: **Wanted**, **Queued**, **Artists** (no queue list) | `GET /api/v1/wanted/missing` → `totalRecords`; `GET /api/v1/queue/status` → `totalCount`; `GET /api/v1/artist` → array length | `url`, `key` only | as above |
| **Lidarr** calendar `[H-cal-lidarr]` | "Artist – Album" events; completed = `grabbed` | `GET /api/v1/calendar?...&includeArtist=false` but dereferences `event.artist.artistName` — works only if Lidarr returns the artist anyway (UNVERIFIED against a live Lidarr) | as above | as above |

Generic machinery: key goes in the query string `?apikey=` (not a header) `[H-generic]`; optional Basic auth via `username`/`password` in the proxy `[H-generic]`; `fields` filters which blocks render `[H-container]`. Observation: Radarr counts download the whole `/movie` list on every refresh.

### 1.2 Homarr (homarr-labs/homarr; `dev` = v2.16.0, last v1 tag v1.77.2)

| Widget / view | Fields / metrics shown | Endpoints + response fields mapped | Config options | Refresh |
|---|---|---|---|---|
| **Radarr/Sonarr** `mediaMissing` widget `[HM-missing]` `[HM-radarr]` `[HM-sonarr]` | Two tabs "Missing (shown/total)" and "Queued (shown/total)": poster, title, year (Sonarr: `SxxEyy`, episode title); queued tab adds a progress ring and (advanced mode) "status · timeLeft" | Missing: Radarr `GET /api/v3/wanted/missing?page=1&pageSize=N&sortKey=title&sortDirection=ascending` → `totalRecords, records[]`; Sonarr same with `sortKey=airDateUtc&includeSeries=true`. Queue: Radarr `GET /api/v3/queue?page=1&pageSize=N&includeMovie=true`; Sonarr `…&includeSeries=true&includeEpisode=true`. Percent = `round((size − sizeleft)/size × 100)` | `showMissing`, `showQueued`, `pageSize` (10/20/30/50) `[HM-missing-index]` | server cache 60 s; client `staleTime` 60 s, no focus/reconnect refetch `[HM-missing-cmp]` `[HM-req-media]`. Effective React Query refetch interval UNVERIFIED |
| **Lidarr** in `mediaMissing` | **Not supported**: Lidarr is not in the `mediaOrganizer` category (calendar + service-version only) `[HM-definitions]` | — | — | — |
| **Calendar** widget, all three apps `[HM-calendar-index]` `[HM-radarr]` `[HM-sonarr]` `[HM-lidarr]` | Release events with poster, title, subtitle, overview, links. Radarr: one event per date type (`inCinemas`, `digitalRelease`, `physicalRelease`); Sonarr: episode title + series + `SxxEyy`; Lidarr: album + artist | `GET /api/v3/calendar?start&end&unmonitored[&includeSeries=true&includeEpisodeFile=true&includeEpisodeImages=true]` (Sonarr); `GET /api/v1/calendar?start&end&unmonitored` (Lidarr) | `viewMode` (compact/month/week/day/agenda), `hideHeader`, `releaseType` (Radarr only, default `inCinemas`+`digitalRelease`), `filterPastMonths`, `filterFutureMonths`, `showUnmonitored` (default false) | default TTL 10 s `[HM-req-handler]`; request window = month ± 6 days `[HM-req-calendar]` |
| **`stats`** widget (v2 only) `[HM-stats]` | Radarr: Movies, Monitored, Downloaded movies, Storage, Missing, Queued. Sonarr: Shows, Monitored, Downloaded episodes, Storage, Missing, Queued, Episodes. Lidarr: Artists, Monitored, "Events in the next 7 days" | Library: `GET /api/v3/movie` → length, count(`monitored`), count(`hasFile`), sum(`sizeOnDisk`); `GET /api/v3/series` → sums of `statistics.totalEpisodeCount / episodeFileCount / sizeOnDisk`; `GET /api/v1/artist` → length, count(`monitored`). Missing/Queued = `getMissingAsync(1).totalCount` / `getMediaQueueAsync(1).totalCount` | user picks any number of `{integrationId, metric, label, hidden, compact}` entries | server snapshot "fresh" for 1 h, manual refresh mutation, widget `refetchInterval: null` `[HM-req-stats]` |

Auth: API key only, sent as the `X-Api-Key` header; connection test is `GET /api`; version via `GET /api/v3/system/status` (Lidarr `/api/v1/…`) `[HM-http-auth]` `[HM-version]`. v1.77.2 has `calendar` and `mediaMissing` but not `stats` (grep-level check only).

### 1.3 Glance (glanceapp/glance)

No first-party Radarr/Sonarr/Lidarr widget: `docs/configuration.md` lists no such widget type `[G-config]` (the Go widget files could not be listed because the GitHub API was rate-limited — UNVERIFIED for Go sources). Three community `custom-api` widgets exist `[G-community]`:

| Widget | Fields / metrics shown | Endpoints + response fields mapped | Config options | Refresh |
|---|---|---|---|---|
| **Radarr Stats** `[G-radarr-stats]` | MOVIES (library count), MISSING, QUEUED | `GET /api/v3/movie?apikey=` → array length; `GET /api/v3/wanted/missing?apikey=` → `totalRecords`; `GET /api/v3/queue?apikey=` → `totalRecords` | env `RADARR_URL`, `RADARR_API_KEY`; `title`, `cache`, `refresh-interval` | example `refresh-interval: 5s`, `cache: 2s`; `refresh-interval` is not a documented common property in `[G-config]`, effect UNVERIFIED |
| **Sonarr Stats** `[G-sonarr-stats]` | SERIES, MISSING, QUEUED | `GET /api/v3/series` → length; `wanted/missing` → `totalRecords`; `queue` → `totalRecords` | `SONARR_URL`, `SONARR_API_KEY` | same |
| **arr-releases** (all three apps) `[G-arr-releases]` | `upcoming` (poster, title, `SxxEyy`/release date, overview/genres popover), `recent` ("Downloaded", optional "grabbed" button), `missing` (released but not grabbed) | Sonarr `GET /api/v3/calendar?includeSeries=true&start&end`; Radarr `…/calendar?start&end`; Lidarr `GET /api/v1/calendar?includeArtist=true&start&end`. Recent: `…/history/since?…&eventType=grabbed&date=`. Missing: `…/wanted/missing?page=1&pageSize=50[&includeSeries=true | &includeArtist=true]`. Posters from `/mediacover/…` | `service`, `type` (upcoming/recent/missing), `size`, `collapse-after`, `show-grabbed`, `interval` (days), `sort-time`, `cover-proxy`, `api-base-url`, `key`, `url` | `cache: 30m` in the example. Header `X-Api-Key` + `Accept: application/json`; poster URLs append `?apikey=` unless `cover-proxy` is set |

### 1.4 Dashy (Lissy93/dashy)

No first-party *arr widget: `docs/widgets.md` has no radarr/sonarr/lidarr entry; its "Self-Hosted Services" list has Sabnzbd as the only download-manager widget `[D-widgets]`.

| Widget | Fields / metrics shown | Endpoints + response fields mapped | Config options | Refresh |
|---|---|---|---|---|
| Generic `customapi` ("API Response") — usable for *arr but no *arr example in docs `[D-widgets]` | user-defined `mappings[]` (`field`, `label`, `format`, …); count an array with `format: size` | whatever URL the user types, e.g. `…/api/v3/wanted/missing?…` with `field: totalRecords` | `url`, `headers`, `username`/`password`, `refreshInterval` (ms, default 10 000), `useProxy`, `mappings[]` | `refreshInterval`, else widget-level `updateInterval` (10–7200 s); with neither, fetch on page load only |

### 1.5 Heimdall (linuxserver/Heimdall + Heimdall-Apps "Enhanced apps")

| Widget | Fields / metrics shown | Endpoints + response fields mapped | Config options | Refresh |
|---|---|---|---|---|
| **Radarr** `[HD-radarr]` | 2 tile stats: **Missing**, **Queue** | test: `GET api/v3/system/status`. Missing = count of `GET api/v3/movie` filtered `monitored && isAvailable && !hasFile` (downloads the whole library). Queue = `count(GET api/v3/queue → records)`. Auth `?apikey=` | URL override, API key, enable toggle, Test button; no "show queue/missing" choice | server-side `livestats()` per tile; the browser poll ramps 5 s → 30 s cap (UNVERIFIED reading of `app.js`, not documented) `[HD-appjs]`; Guzzle timeout 15 s `[HD-supported]` |
| **Sonarr** `[HD-sonarr]` | **Missing**, **Queue** | `GET api/v3/wanted/missing?sortKey=series.title` → `totalRecords`; `GET api/v3/queue?sortKey=series.title` → `totalRecords` | same | same |
| **Lidarr** `[HD-lidarr]` | **Missing**, **Queue** | `GET api/v1/wanted/missing` → `totalRecords`; `GET api/v1/queue` → `totalRecords` | same | same |

### 1.6 Homer (bastienwirtz/homer) — bonus

First-party cards `Radarr.vue`, `Sonarr.vue`, `Lidarr.vue` `[HO-radarr]` `[HO-sonarr]` `[HO-lidarr]`:

| Widget | Fields / metrics shown | Endpoints + response fields mapped | Config options | Refresh |
|---|---|---|---|---|
| **Radarr** | badges **Activity** (queue), **Missing**, **Warning**, **Error**, plus a `?` badge when unreachable; zero hidden, `99+` cap (Missing uncapped) `[HO-docs]` | `GET /api/v3/queue` → `totalRecords`; `GET /api/v3/health` → count `type == warning/error`; `GET /api/v3/queue/details` → entries with `trackedDownloadStatus` warning/error added to the counts; Missing: `wanted/missing?pageSize=1` → `totalRecords`, then the full list filtered `monitored && isAvailable && !hasFile` | `url`/`endpoint`, `apikey`, `legacyApi: true` (pre-v3 `/api/…`), `hide: [activity,missing,warnings,errors,serverError]` | fetched once on load; periodic only if `updateIntervalMs` is set (default disabled, min 1000) `[HO-docs-config]` |
| **Sonarr** | same 4 badges | `/api/v3/health`; `/api/v3/queue` → `totalRecords`; `/api/v3/wanted/missing` → `totalRecords` (no `queue/details`) | same incl. `legacyApi` | same |
| **Lidarr** | same 4 badges | `/api/v1/health`; `/api/v1/queue/status` → `totalCount`; `/api/v1/wanted/missing` → `totalRecords` | `hide`, no `legacyApi` | same |

Flame (pawelmalak/flame): no first-party widget (README lists only weather and Docker labels) `[F-readme]`.

### 1.7 What the prior art tells us

| Observation | Source rows | Decision here |
|---|---|---|
| Universal headline counters are **Queued** and **Missing/Wanted**; Library total is the next most common | all tools | Default counters `missing` + `queued`; library total opt-in |
| Only Homer shows **health** warnings/errors; Homer also folds `queue/details` problem states into the counts | Homer | Health chip (cheap `/health`) + queue attention flag from `queue/status.errors/warnings` |
| Radarr "Wanted" in Homepage/Homer/Heimdall costs a **full library download**; Sonarr/Lidarr use `totalRecords` | Homepage, Heimdall, Homer | Never derive Radarr missing from `/movie`; use `wanted/missing?pageSize=1`, document that it includes unreleased movies (§2.6) |
| Queue list with progress bar + ETA exists in Homepage (opt-in `enableQueue`) and Homarr | Homepage, Homarr | Queue section with progress, state, ETA; opt-out by section |
| Calendar is available in Homepage/Homarr/Glance; Homarr's default hides unmonitored and defaults Radarr to cinema + digital | Homarr | Upcoming section with `daysAhead`, `showUnmonitored=false`, Radarr `releaseTypes` |
| Lidarr is second-class almost everywhere (no queue list in Homepage, no missing/queue in Homarr) | Homepage, Homarr | We still support queue + missing for Lidarr; the API has both (§2.4) |
| Posters appear in Homarr and Glance and force an image proxy (`cover-proxy`, API key in image URLs) | Homarr, Glance | No posters in v1 (§3.9, §2.6) |
| Auth: header `X-Api-Key` in Homarr and Glance arr-releases; query `?apikey=` elsewhere | — | Header only: keeps the key out of URLs and logs |
| Refresh: mostly "on load" or 10–60 s caches; nobody offers per-widget polling for these apps | all | Server TTL tiers under the board's single 60 s poll |

---

## 2. API contract

Verified from each project's OpenAPI JSON, controller and service C# source, and the Servarr wiki Markdown. The documentation sites `radarr.video/docs/api/`, `sonarr.tv/docs/api/`, `lidarr.audio/docs/api/` are navigation shells without API content when fetched, so they are not used as evidence. Spot-check performed by this plan's author: auth lookup order, `queue/status` fields, Radarr missing filter and Sonarr `develop` `/api` payload were re-read directly from source (`[R-auth]`, `[R-queuestatus]`, `[R-movierepo]`, `[S-apiinfo-dev]`).

### 2.1 Common contract (all three apps)

| Topic | Verified contract | Source |
|---|---|---|
| API version / prefix | Radarr `/api/v3`; Sonarr v4 `/api/v3`; Lidarr `/api/v1`. Route template `api/v{version}/{resource}` | `[R-versioned]` `[L-versioned]` |
| Sonarr v5 line | Sonarr `main` (v4) reports `current: v3`; Sonarr `develop` (5.0.0.x pre-release) reports `current: "v5", deprecated: ["v3"]` and has a `Sonarr.Api.V5` tree. The Sonarr spec says "The v3 API docs apply to both v3 and v4 versions of Sonarr". v3 stays the target; v5 is a risk item (§6, Q8) | `[S-apiinfo-main]` `[S-apiinfo-dev]` `[S-spec-main]` |
| Auth header | `X-Api-Key: <key>` | `[R-auth]` |
| Auth query | `?apikey=<key>`. **Lookup order in the handler: query param first, then `X-Api-Key` header, then `Authorization` (with `Bearer ` stripped).** Sending only the header is sufficient; a reverse proxy's `Authorization: Basic …` is ignored when `X-Api-Key` is present (inferred from the handler order; end-to-end not tested — UNVERIFIED) | `[R-auth]` |
| Where the key lives | Settings → General → Security → "API Key" | `[W-radarr]` `[W-lidarr]` |
| Key required for `/api/*` even with UI auth "Disabled for Local Addresses" | Yes: the fallback policy is the API-key scheme; the local-address bypass belongs to the separate UI policy | `[R-startup]` `[R-static]` |
| Bad/missing key | HTTP 401 with an **empty body**; forbidden = 403 | `[R-auth]` |
| Ping | `GET /ping` (also HEAD), **at the root, not under `/api`**, anonymous, returns `{"status":"OK"}` (500 `{"status":"Error"}` if the DB read fails). A ping does not prove the key. **Do not use `/ping` (or `GET /api`) as the widget's probe**: behind a proxy that guards everything except `/api/…` — the owner's real setup, §7 — both are redirected to the login page | `[R-ping]` `[P-2026-12-11]` |
| Authenticated probe | `GET {api}/system/status` needs the key; a 200 proves URL, base path and key together. Returns `appName, instanceName, version, urlBase, …` (full field list in the spec) | `[R-spec]` `[R-system]` |
| Version probe | `GET /api` returns `{"current":"v3","deprecated":[]}` (Radarr, Sonarr main) / `"v1"` (Lidarr); not `[AllowAnonymous]`, so needs the key | `[R-apiinfo]` `[S-apiinfo-main]` `[L-apiinfo]` |
| URL Base | Setting "URL Base" (Settings → General → Host), empty by default; example `mydomain.com/radarr` ⇒ URL Base `/radarr`, requests go to `https://host/radarr/api/v3/…` | `[W-radarr]` `[R-startup]` |
| Request without the base path when one is configured | `UrlBaseMiddleware` answers HTTP **307** with `Location: {urlBase}{path}{query}`. What an unauthenticated or wrong-prefix request returns is UNVERIFIED (401 vs 307 vs 404 vs HTML) | `[R-urlbase]` |
| App still starting | HTTP **503**; for `/api` paths JSON `{"ErrorMessage": "<App> is starting up, please try again later"}` (casing UNVERIFIED), `text/plain` for other paths. The middleware runs after authorization, so a bad key still gets 401 first | `[R-starting]` |
| Paging | Request `page` (1), `pageSize` (default **10**), `sortKey` (whitelisted per endpoint; unknown key silently falls back to the default), `sortDirection` (`default\|ascending\|descending`; **when omitted the direction is descending** — `PagingResource` sets `SortDirection = requestResource.SortDirection ?? Descending`, and the ascending default is only substituted for the explicit value `default` — so send `sortDirection=ascending` explicitly when order matters; verified by the plan's reviewer from `PagingResource.cs`). Response `{page, pageSize, sortKey, sortDirection, totalRecords, records[]}` | `[R-paging]` |
| Response enums | camelCase strings (`"type":"warning"`, `"status":"downloading"`); the `history` `eventType` **filter** is an integer array | `[R-spec]` |
| Compression | `UseResponseCompression()` is in the pipeline; Node `fetch` sends `Accept-Encoding: gzip` by default | `[R-startup]` |
| Rate limiting | None found in `Startup.cs` of any app (other places not searched) | `[R-startup]` |
| Host filtering | `UseHostFiltering()` is in the pipeline, driven by "Allowed Hosts"; the status code for a rejected Host is UNVERIFIED (ASP.NET default is 400 — general framework knowledge, not read from these repos) | `[R-startup]` `[W-radarr]` |
| Cost model of paged endpoints | `wanted/*` and `history` run **two SQL statements per call**: the page query and a separate `COUNT(DISTINCT …)` over the same filter. `totalRecords` is exact, and `pageSize=1` still pays for the full COUNT (joins, uncached) | `[R-basicrepo]` |
| `/queue` | **Not DB-backed**: filters and slices an in-memory list refreshed by download-client polling, so `queue` and `queue/status` are cheap | `[R-queue]` |

### 2.2 Shared response shapes (all three apps)

| Resource | Fields we use | Notes |
|---|---|---|
| `HealthResource` (`GET {api}/health`) | `source`, `type` (`ok\|notice\|warning\|error`), `message`, `wikiUrl` (+`id`) | Only **non-ok** results are returned: an empty array means healthy. `message` is localized to the instance's UI language, so never match on text; use `source` + `type`. `[R-healthsvc]` |
| `QueueStatusResource` (`GET {api}/queue/status`) | `totalCount`, `count`, `unknownCount`, `errors`, `warnings`, `unknownErrors`, `unknownWarnings` | Radarr: `totalCount = queue + pending`; `count = matched queue + pending`; `unknownCount = unmatched queue`; `errors`/`warnings` are booleans over **matched** items, `unknownErrors/unknownWarnings` over unmatched ones. Verified in source `[R-queuestatus]`. Sonarr counts episode rows and Lidarr album rows, not downloads (§2.4) |
| `DiskSpaceResource` (`GET {api}/diskspace`) | `path`, `label`, `freeSpace`, `totalSpace` (int64 bytes) | Mount roots of library paths plus every fixed/network mount, so noisy and duplicated (§2.6) `[R-disksvc]` |
| `TrackedDownloadStatus` | `ok\|warning\|error` | `[R-spec]` |
| `TrackedDownloadState` | `downloading\|importBlocked\|importPending\|importing\|imported\|failedPending\|failed\|ignored` | `[R-spec]` |
| `QueueStatus` enum (Radarr, Sonarr; plain string in Lidarr) | `unknown\|queued\|paused\|downloading\|completed\|failed\|warning\|delay\|downloadClientUnavailable\|fallback` | `[R-spec]` `[L-spec]` |
| Queue record common fields | `id, size, sizeleft, title, estimatedCompletionTime, status, trackedDownloadStatus, trackedDownloadState, statusMessages[{title,messages[]}], errorMessage, downloadId, protocol (unknown\|usenet\|torrent), downloadClient, indexer, outputPath, timeleft` | `title` is the **release name**, not the media title (§2.6) |

### 2.3 Endpoints we call, per app

Cost legend: trivial / cheap / moderate / expensive. `{api}` = `/api/v3` (Radarr, Sonarr) or `/api/v1` (Lidarr).

| Need | Endpoint + query | Key response fields | Cost | Source |
|---|---|---|---|---|
| Identity / probe | `GET {api}/system/status` | `appName`, `instanceName`, `version`, `urlBase` | trivial | `[R-spec]` `[S-spec-main]` `[L-spec]` |
| Health | `GET {api}/health` | array of `{source,type,message,wikiUrl}` | trivial (cached) | `[R-healthsvc]` |
| Queued count + attention flag | `GET {api}/queue/status` | `totalCount`, `errors`, `warnings`, `unknownErrors`, `unknownWarnings` | trivial (in memory) | `[R-queuestatus]` |
| Queue rows | **Radarr** `GET /api/v3/queue?page=1&pageSize=N&sortKey=timeleft&sortDirection=ascending&includeMovie=true&includeUnknownMovieItems=true` · **Sonarr** `GET /api/v3/queue?page=1&pageSize=N&sortKey=timeleft&sortDirection=ascending&includeSeries=true&includeEpisode=true&includeUnknownSeriesItems=true` · **Lidarr** `GET /api/v1/queue?page=1&pageSize=N&sortKey=timeleft&sortDirection=ascending&includeArtist=true&includeAlbum=true&includeUnknownArtistItems=true` | paging wrapper + queue records. Radarr adds `movieId`, `movie`; Sonarr `seriesId, episodeId, seasonNumber, episodeHasFile, series, episode`; Lidarr `artistId, albumId, trackFileCount, trackHasFileCount, downloadForced, artist, album`. Default `sortKey` is `timeleft`, but **with `sortDirection` omitted it sorts descending** (§2.1), hence the explicit `sortDirection=ascending` above | cheap (in memory). Each `include*` embeds full resources (no field selection) so keep `pageSize` small | `[R-queue]` `[S-queue]` `[L-queue]` |
| Missing count | `GET {api}/wanted/missing?page=1&pageSize=1&monitored=true` — **no `sortKey`** | `totalRecords` | **moderate** (page query + COUNT with joins, uncached). exportarr reports multi-second stalls on large Sonarr libraries when sorting by air date (anecdotal) `[X-298]`. **Measured 2026-12-11 (§7.5): `pageSize=0` is accepted by Radarr 7.0.3, Sonarr 4.0.20 and Lidarr 3.1.0 and returns `totalRecords` with `records: []` in ~130 B / 12–20 ms**, versus 3–9 KB and 20–160 ms for `pageSize=1`. The client sends `pageSize=0` and falls back to `pageSize=1` if the answer is a 4xx or lacks `totalRecords` | `[R-missing]` `[S-missing]` `[L-missing]` |
| Upcoming | **Radarr** `GET /api/v3/calendar?start=&end=&unmonitored=false` · **Sonarr** `GET /api/v3/calendar?start=&end=&unmonitored=false&includeSeries=true` · **Lidarr** `GET /api/v1/calendar?start=&end=&unmonitored=false&includeArtist=true` | Radarr: `title, year, inCinemas, digitalRelease, physicalRelease, monitored, hasFile`. Sonarr: `seasonNumber, episodeNumber, title, airDateUtc, hasFile, monitored, series.title`. Lidarr: `title, releaseDate, albumType, monitored, statistics, artist.artistName` | cheap for short windows (date-range query) but returns full resources; defaults to only today → today+2 d, so always pass `start`/`end` | `[R-calendar]` `[S-calendar]` `[L-calendar]` |
| Library totals | Radarr `GET /api/v3/movie?excludeLocalCovers=true` · Sonarr `GET /api/v3/series` · Lidarr `GET /api/v1/artist` | Radarr: `monitored`, `hasFile`, `sizeOnDisk`, `statistics.{movieFileCount,sizeOnDisk}`. Sonarr: `monitored`, `statistics.{episodeFileCount,episodeCount,totalEpisodeCount,sizeOnDisk,seasonCount}`. Lidarr: `monitored`, `statistics.{albumCount,trackFileCount,trackCount,totalTrackCount,sizeOnDisk}` | **expensive**: **no paging, no field selection, no count-only variant exists in any of the three specs**; the whole library comes back with images, alternate titles etc. Payload size and latency UNMEASURED (UNVERIFIED) | `[R-movie]` `[S-series]` `[L-artist]` |
| Disk space | `GET {api}/diskspace` | `path, label, freeSpace, totalSpace` | cheap to moderate (OS call per mount; slow if a network mount hangs) — Radarr's service was read; Sonarr's and Lidarr's assumed identical (UNVERIFIED) | `[R-diskspace]` |

Evaluated and **rejected** for v1: `GET {api}/rootfolder` — on Radarr and Sonarr it scans the filesystem for unmapped folders with a 5 s wait per folder (`AllWithUnmappedFolders`), and `totalSpace` is missing in Radarr/Sonarr v4 specs; Lidarr's variant is cheap `[R-rootfolder]` `[L-rootfolder]`. `GET {api}/history` (moderate; unbounded table; `eventType` filter takes integers that differ per app `[R-history]` `[S-history]` `[L-history]`) — deferred (§3.9). `wanted/cutoff` (moderate to expensive) — not needed. `GET {api}/mediacover/…` — posters, deferred.

### 2.4 Per-app differences that change the UI

| Area | Radarr | Sonarr | Lidarr |
|---|---|---|---|
| Queue record unit | one per **movie** | one per **episode** (a 10-episode season pack = 10 records sharing `downloadId`, `title`, `size`, `sizeleft`) `[S-queuesvc]` | one per **album** `[L-queuesvc]` |
| Queue `totalCount`/`count` unit | movies | episode rows | album rows |
| "Missing" means | `movieFileId == 0` and metadata `year > 0` and `monitored` as requested. **No release-date/availability filter**: unreleased movies count `[R-movierepo]` | `episodeFileId == 0`, aired (air date + runtime in the past), **specials included**; "monitored" = episode AND series monitored `[S-episoderepo]` | albums released (`releaseDate <= now`) where **any** track of a monitored release lacks a file; "monitored" = album AND artist monitored `[L-albumrepo]` |
| Missing unit | movies | episodes | albums |
| Library statistics | `statistics.movieFileCount, sizeOnDisk`; top-level `hasFile, sizeOnDisk, monitored` | `statistics.episodeFileCount, episodeCount, totalEpisodeCount, sizeOnDisk, seasonCount` (`episodeCount` = monitored aired, `totalEpisodeCount` = all — from field names only) | `statistics.albumCount, trackFileCount, trackCount, totalTrackCount, sizeOnDisk` |
| Calendar key | `inCinemas`, `physicalRelease`, `digitalRelease` (match if **any** falls in the window) `[R-calendar]` | `airDateUtc` | `releaseDate` |
| Calendar `include*` | none | `includeSeries, includeEpisodeFile, includeEpisodeImages` | `includeArtist` (the controller loads **all artists** on every call `[L-calendar]`) |
| Queue filters | `status[], languages[], quality[], protocol (enum)` | same as Radarr | `quality[]`, `protocol` (string); **no** `status[]`/`languages[]` |
| Sonarr v4 vs v5 `develop` | — | `RootFolderResource.totalSpace`, `SystemResource.isContainerized`, extra `SeriesResource` fields only in `develop`; `EpisodeResource.endTime/grabDate` only in `main`; every field this plan uses is identical `[S-spec-main]` `[S-spec-dev]` | — |
| Older versions | Radarr 4/5, Lidarr 1.x/2.x, Sonarr v3 behaviour **UNVERIFIED** (only current branches checked: Radarr 7.0.3.10918 and Lidarr 3.1.6.5079 stable, Sonarr v4 latest stable number unverified `[RL-radarr]` `[RL-lidarr]` `[RL-sonarr]`) | | |

### 2.5 Getting counts cheaply — the decision

| Count | Cheapest correct path | Cost we accept |
|---|---|---|
| Queued | `queue/status.totalCount` | trivial, cached 30 s |
| Queue needs attention | `queue/status.errors \|\| warnings` (+ unknown variants) | free with the call above |
| Missing | `wanted/missing?page=1&pageSize=0&monitored=true` (fallback `pageSize=1`) → `totalRecords` | moderate; cached 5 min; no `sortKey` |
| Library total / monitored / size on disk | **only** by downloading `/movie`, `/series` or `/artist` | expensive; opt-in; cached 30 min; background refresh; body cap raised for this call only |

No stat/summary/count route exists (searched in all three specs by the research agent; grep for stat, summary, count, total, dashboard routes returned nothing). Homepage, Homarr and Glance all pay the full-library cost; Homarr hides it behind a 1 h "fresh" window and a manual refresh `[HM-req-stats]`.

### 2.6 Gotchas the plan must handle

1. **Library payloads: measured on the owner's small libraries only (§7.5)** — 24 movies = 149 KB (~6.2 KB each), 3 series = 11 KB, 118 artists = **1.49 MB (~12.6 KB each, `links` alone 2.3 KB)**, 48–460 ms warm. Linear extrapolation: 1 000 movies ≈ 6 MB, 1 000 artists ≈ 12.6 MB, so 64 MB is ample; sizes for *large* libraries remain UNVERIFIED. The foundation's default 2 MB body cap (`fetchFeedText`) would fail on any real library, so the call needs a configurable `maxBytes` (ask: 64 MB). Parse with a light reducer over `unknown[]` (typeof checks), not Zod per item.
2. **Queue title is the release name** (`QueueResource.title = RemoveFileExtension(DownloadItem.Title)`); the media title needs `include*=true` or a library lookup `[R-queuesvc]`.
3. **Sonarr/Lidarr queue rows are per episode/album**: dedupe by `downloadId` for display and never sum `size`/`sizeleft` across rows `[S-queuesvc]`.
4. **`queue` vs `queue/status` disagree by default**: `/queue` hides unmatched ("unknown") items unless `includeUnknown*Items=true`; `queue/status.totalCount` counts everything. We pass `includeUnknown…=true` so the list and the counter use the same unit `[R-queuestatus]` `[R-queue]`.
5. **`timeleft` is a .NET `date-span` string whose serialised format is UNVERIFIED — on the live Radarr all 16 queue records had `timeleft: null` and `estimatedCompletionTime` absent (14 `queued`, 2 stalled `warning`), so the ETA is often simply missing and the row must render without it (progress from `size`/`sizeleft`, state text instead)** — use `estimatedCompletionTime` (nullable date-time) and compute percent from `size`/`sizeleft` with a `size === 0` guard.
6. **Health text is localised by the arr instance** and cannot be translated by us; show `message` as-is and key all logic on `type`/`source`.
7. **`diskspace` is noisy** (every mount, bind-mount duplicates). Dedupe by `(totalSpace, freeSpace)`, drop `totalSpace === 0`, show the 3–4 fullest.
8. **Base URL with a sub-path**: `new URL("/api/v3/x", "https://h/radarr")` drops `/radarr`. The helper must keep the base path (the sibling plans ask for `joinUrl` for the same reason). A request that lost the prefix gets a 307; the resulting 404/HTML must classify as "check URL base", not as an auth error `[R-urlbase]`.
9. **http→https redirects**: `feed-fetch.ts` re-sends caller headers only to the same origin (`callerHeaders = current.origin === origin ? options.headers : {}`), so an `http://` connection redirected to `https://` loses `X-Api-Key` and looks like a 401. The foundation should surface a `REDIRECTED` error instead (sibling F5). The same-origin urlBase 307 keeps the header and works.
10. **Wrong app behind the URL**: a Sonarr URL entered for a Radarr connection also answers `GET /api/v3/system/status`. The probe must compare `appName`. The `appName` strings are verified live (2026-12-11): exactly `"Radarr"`, `"Sonarr"`, `"Lidarr"` (`instanceName` identical); still compare case-insensitively.
11. **Allowed Hosts / Basic auth / TLS**: a rejected Host header, an auth proxy in front, and self-signed certificates are connection-level matters (foundation: per-connection "allow insecure TLS", optional proxy credentials). The Servarr "Certificate Validation" setting governs only the app's outbound calls and does not help us `[W-lidarr]`.
12. **Timeouts**: no server-side request timeout was found apart from the 5 s root-folder wait; our client timeouts (6 s light, 8 s medium, 30 s library) are recommendations, not Servarr facts.
13. **Images**: `images[].url` is `{urlBase}/MediaCover/…`, served by the UI static controller under the cookie `UI` policy, **not fetchable with the API key**; the key-authenticated route is `/api/v3/mediacover/{id}/poster-250.jpg` (Lidarr `/api/v1/mediacover/artist|album/{id}/…`) `[R-mediacover]` `[R-static]`. Hence no posters in v1.
14. **Radarr "missing" includes unreleased movies**, so a tile can disagree with the user's mental model "available but not downloaded"; the UI hint says so (§3.2, §4.8 key `arr.stats.hint.missing.radarr`). Homepage's `wanted` (adds `isAvailable`) is only computable if the library list is already fetched; not offered in v1.

### 2.7 Synthesized samples (field names/types real, values invented)

Health (`GET /api/v3/health`):
```json
[{ "id": 1, "source": "IndexerStatusCheck", "type": "warning",
   "message": "Indexers unavailable due to failures: ExampleIndexer",
   "wikiUrl": "https://wiki.servarr.com/radarr/system#indexers-are-unavailable-due-to-failures" }]
```
Queue status (`GET {api}/queue/status`):
```json
{ "id": 0, "totalCount": 3, "count": 2, "unknownCount": 1,
  "errors": false, "warnings": true, "unknownErrors": false, "unknownWarnings": false }
```
Radarr queue record (`GET /api/v3/queue?includeMovie=false`, trimmed):
```json
{ "page": 1, "pageSize": 10, "sortKey": "timeleft", "sortDirection": "ascending", "totalRecords": 1,
  "records": [{ "id": 1234567, "movieId": 42, "size": 4294967296, "sizeleft": 1073741824,
    "title": "Example.Movie.2025.1080p.BluRay.x264-GRP",
    "estimatedCompletionTime": "2026-12-11T21:30:00Z", "status": "downloading",
    "trackedDownloadStatus": "ok", "trackedDownloadState": "downloading",
    "statusMessages": [], "errorMessage": null, "downloadId": "ABCDEF0123456789",
    "protocol": "torrent", "downloadClient": "qBittorrent", "timeleft": "00:12:34" }] }
```
Missing count (`GET /api/v3/wanted/missing?page=1&pageSize=1&monitored=true`, trimmed):
```json
{ "page": 1, "pageSize": 1, "totalRecords": 37,
  "records": [{ "id": 42, "title": "Example Movie", "year": 2025, "monitored": true, "hasFile": false }] }
```
Calendar items: Radarr `{ "id": 42, "title": "Example Movie", "inCinemas": "2026-12-12T00:00:00Z", "digitalRelease": "2027-02-01T00:00:00Z", "physicalRelease": null, "monitored": true, "hasFile": false }`; Sonarr `{ "id": 9001, "seriesId": 7, "seasonNumber": 2, "episodeNumber": 5, "title": "Example Episode", "airDateUtc": "2026-12-12T02:00:00Z", "hasFile": false, "monitored": true, "series": { "id": 7, "title": "Example Show" } }`; Lidarr `{ "id": 311, "title": "Example Album", "albumType": "Album", "releaseDate": "2026-12-12T00:00:00Z", "monitored": true, "artist": { "artistName": "Example Artist" } }`.
Disk space: `[{ "id": 1, "path": "/media", "label": "media", "freeSpace": 524288000000, "totalSpace": 2000000000000 }]`.

### 2.8 Call budget (to size caches)

Default tile (sections `stats + health + queue`, counters `missing + queued`) with one browser polling every 60 s: `queue/status` + `queue` + `health` — three requests per 60 s poll, because each poll finds the 30 s entries expired (≈ 3 requests/min), `wanted/missing` once per 5 min, `system/status` once per hour. Several widgets or viewers on the same connection share the cache (`connectionId` + revision + section key), so extra viewers add nothing.

---

## 3. Proposed widgets

### 3.1 Kinds

| Kind | Title | Icon | Default size | Min | Max | Section link |
|---|---|---|---|---|---|---|
| `RADARR` | Radarr | `ri-movie-2-line` | 4 × 3 | 2 × 2 | 8 × `GRID_MAX_WIDGET_ROWS` | none (external "open app" only if the foundation adds `publicUrl`, Q3) |
| `SONARR` | Sonarr | `ri-tv-2-line` | 4 × 3 | 2 × 2 | 8 × `GRID_MAX_WIDGET_ROWS` | none |
| `LIDARR` | Lidarr | `ri-music-2-line` | 4 × 3 | 2 × 2 | 8 × `GRID_MAX_WIDGET_ROWS` | none |

Icon names are Remix Icon names, consistent with `ICONS` in `widget-catalog.ts`; the app loads Remix Icon 4.5.0 from the cdnjs stylesheet in `src/app/[locale]/layout.tsx`, and all three classes (`ri-movie-2-line`, `ri-tv-2-line`, `ri-music-2-line`) exist in that stylesheet (checked by the plan's reviewer). Grid geometry: `GRID_ROW_HEIGHT = 72`, `GRID_GAP = 16` (`src/lib/dashboards/grid.ts`), so a 2 × 2 tile is 160 px tall and a 4 × 3 tile is 248 px; minus the ≈40 px frame header and ≈20 px body padding, the usable body is ≈ 100 px (2 × 2), ≈ 190 px (4 × 3) and ≈ 450 px (6 × 6). The frame body is already `overflow-auto` and a named container `@container/widget` (`dashboard-widget-frame.tsx`), so widgets adapt with container queries and need no size props.

One widget **per app** rather than separate "stats" / "queue" / "calendar" kinds: three apps × three views = nine kinds would mean nine enum values, nine catalogue entries and nine i18n titles for what is one API client. Sections cover the same need: add the kind twice with different sections and sizes.

### 3.2 Sections and metrics

| Section | Shows | Calls | Notes |
|---|---|---|---|
| `health` | Chip: green "All checks pass" or amber/red "N warnings / N errors"; top items listed when space allows (type icon + message, ≤ 5, ≤ 200 chars each) | `health` | Chip also appears in the 2 × 2 layout |
| `stats` | Counters, each with a label, an optional attention dot and a hint tooltip. Keys: `missing`, `queued`, `library`, `monitored`, `sizeOnDisk` | `wanted/missing` (missing), `queue/status` (queued; attention dot from `errors\|\|warnings\|\|unknownErrors\|\|unknownWarnings`), library fetch (library, monitored, sizeOnDisk — one shared call) | Per-app labels: library = Movies / Series / Artists; missing = Missing; queued = Queued (Sonarr: episodes, Lidarr: albums — counter unit explained in hint) |
| `queue` | Rows: title + subtitle, progress bar, state, ETA (`etaAt` rendered relative), download client, attention icon with message tooltip; "and N more" | `queue` (+ `queue/status` for the counter) | Sonarr/Lidarr rows grouped by `downloadId` ("Show Name · S02 · 10 episodes") |
| `upcoming` | Date-grouped list: title, subtitle, date kind badge, "have it" check; empty state | `calendar` | Radarr badge per release type; Sonarr `S02E05 · title`; Lidarr album + artist |
| `disk` | Up to 4 volumes as bars: path/label, free of total, colour by free % | `diskspace` | Off by default |

Rendering by tile size (container queries on `@container/widget`; breakpoints chosen so a 2-column tile gets only counters):

| Size | Body budget | What renders |
|---|---|---|
| **2 × 2 (min)** | ≈ 100 px, ≈ 1–2 columns | Health chip row, then up to two counters side by side (big number + small label). Lists (`queue`, `upcoming`, `disk`) are not rendered below `@[18rem]/widget`; if `queued` is not a selected counter but the queue section is on, the header chip shows "N downloading" |
| **4 × 3 (default)** | ≈ 190 px × ≈ 400 px | Health chip + up to 4 counters in a row, then the queue list (≈ 3 rows visible, the rest scrolls). If the selected sections do not fit, the body scrolls — no truncation of data |
| **6 × 6 / large** | ≈ 450 px × ≈ 600 px | Counters, health items expanded, queue (up to `limit`), upcoming (up to `limit`), disk bars; two-column layout for queue/upcoming at `@[40rem]/widget` |

### 3.3 Configuration options (config schema shape, §4.4)

| Option | Applies to | Default | Range / values | Meaning |
|---|---|---|---|---|
| `title` | all | — | ≤ 60 chars | existing `titleField` |
| `connectionId` | all | `null` | string or `null` | Foundation connection of the same app kind. `null` = "not configured" tile (same convention as RSS with no URL) |
| `sections` | all | `["stats","health","queue"]` | non-empty subset of `stats, health, queue, upcoming, disk` | Which sections render **and** which calls are made |
| `stats` | `stats` section | `["missing","queued"]` | subset of `missing, queued, library, monitored, sizeOnDisk` | Counters shown. `library`, `monitored`, `sizeOnDisk` trigger the heavy library fetch |
| `limit` | `queue`, `upcoming` | 5 | 1–20 (existing `listLimitField`) | Rows per list |
| `daysAhead` | `upcoming` | 7 | 1–30 | Calendar window from the start of today (UTC) |
| `showUnmonitored` | `upcoming` | `false` | boolean | `unmonitored=true` in the calendar call (Homarr default is also false `[HM-calendar-index]`) |
| `releaseTypes` | Radarr `upcoming` | `["inCinemas","digitalRelease"]` | subset of `inCinemas, digitalRelease, physicalRelease` | Which Radarr dates count (Homarr's default `[HM-calendar-index]`) |

Not offered: refresh interval (the board polls every 60 s; freshness is server TTL), poster toggle, per-section sizes.

### 3.4 Server-side cache TTLs and timeouts

| Cache entry (key = `workspaceId : connectionId : connection revision : section : params`) | Success TTL | Failure TTL | Stale-if-error kept for | Request timeout |
|---|---|---|---|---|
| `system/status` | 1 h | 1 min | 6 h | 6 s |
| `health` | 30 s | 30 s | 10 min | 6 s |
| `queue/status` | 30 s | 30 s | 10 min | 6 s |
| `queue` rows | 30 s | 30 s | 10 min | 8 s |
| `wanted/missing` count | 5 min | 1 min | 1 h | 8 s |
| `calendar` (key includes the UTC day, `daysAhead`, flags) | 15 min | 1 min | 1 h | 8 s |
| `diskspace` | 5 min | 1 min | 1 h | 8 s |
| library totals | 30 min | 5 min | 6 h | 30 s, body cap 64 MB |
| connection-level failure memo (`unreachable`, `timeout`, `blocked`) | — | 30 s | — | — |
| connection-level failure memo (`auth_failed`, `not_arr`/`NOT_FOUND`) | — | 60 s, **or until the connection revision changes** | — | — |

Behaviour rules: (a) the whole widget has a hard deadline of 9 s (the sibling plans use 10–12 s; the board poll must not wait longer than the slowest widget) — sections not finished by then are reported as failed and finish into the cache in the background; (b) light calls run in parallel, at most **2** concurrent requests per connection (Servarr apps often run on SQLite on small NAS boxes; the owner's NAS is a Celeron N3160 with 3.8 GB RAM and a load average of 14–25 on 2026-12-06 — see §7); (c) the library call is **never awaited past 1.5 s**: if the cache has no value the stat renders "…" and the next poll gets it, if a stale value exists it is served; (d) the connection-level failure memo short-circuits all sections so a dead host costs one timeout per memo window, not five; (e) editing the connection changes its revision/`updatedAt`, which changes every key, so a fixed API key recovers on the next poll.

### 3.5 States

| State | Trigger | Render |
|---|---|---|
| Not configured | `connectionId === null` | Muted text "Choose a {app} connection in the widget settings." (payload `data: null`) |
| Connection missing / wrong kind | id not in this workspace, or the connection is a different kind | Coded failure → localised "The selected connection no longer exists." / "…is not a {app} connection." |
| Unreachable | DNS failure, refused, reset, TLS error | Coded failure; hint "Check the address and that the server is running." |
| Timeout | no answer in time | Coded failure |
| Blocked address | link-local/metadata (always), private if the foundation policy says so | Coded failure "not allowed by the server's network policy" |
| Auth failed | 401/403 | Coded failure "{app} rejected the API key." |
| Starting | 503 | Coded failure "{app} is starting up. Try again in a moment." |
| Not an arr / wrong base | 404, HTML body, JSON of the wrong shape, `appName` mismatch, redirect to another origin | Coded failure "The address answered, but not like {app}. Check the address and the URL base." |
| Stale | connection-level failure but a stale snapshot exists | Last snapshot dimmed with "Showing data from {time}" + small reason icon |
| Partial | one section failed (e.g. `wanted/missing` timed out) | That counter shows "—" with the reason in a tooltip; other sections unaffected |
| Empty queue | `queue` ok, zero rows | "Nothing downloading" |
| Empty upcoming | zero items | "Nothing in the next N days" |
| Healthy | `health` returns `[]` | Green chip "All checks pass" |
| Library pending | heavy fetch not in cache yet | "…" in the counter; resolves on the next poll |
| Too large | library body exceeds the cap | "—" with tooltip "The library is too large to total up." |

All failure texts are localised from codes; the **raw upstream message, URL, response body and exception text never reach the payload** — `DashboardWidgetError` prints `message` verbatim (`dashboard-widget-frame.tsx`), so a thrown `Error("connect ECONNREFUSED 10.0.0.5:7878")` would leak internal addressing to every viewer.

### 3.6 Payload shape (summary; types in §4.3)

Connection-level failure without stale data uses the foundation's coded `WidgetError` (`{ error, code }`, sibling F7). A usable result is an `ArrSnapshot` carrying per-section data, per-section failure reasons and an optional `stale` marker. `data: null` = not configured.

### 3.7 Refresh behaviour

Client: unchanged (board-wide 60 s poll, paused when the tab is hidden, last value kept on a failed poll — `dashboard-view.tsx`). Server: TTL tiers in §3.4. A tile can therefore be up to ≈ 30 s behind the queue, 5 min behind the missing count, 15 min behind the calendar and 30 min behind library totals; the stale marker only appears when the upstream is failing.

### 3.8 Shared UI building blocks

One component set under `src/components/dashboards/widgets/arr/`, parameterised by `app` (labels, unit nouns, which options show): `ArrWidget` (layout + states), `ArrStatTile`, `ArrHealthChip`, `ArrQueueList` + `ArrQueueRow` (progress bar, state icon, ETA), `ArrUpcomingList`, `ArrDiskBars`, `ArrProblem` (coded failure, if the foundation has no shared problem tile), and `ArrConfigFields`. `radarr-widget.tsx` / `sonarr-widget.tsx` / `lidarr-widget.tsx` are one-line wrappers. The server side is equally shared: `src/lib/dashboards/arr/{endpoints,client,schemas,mappers,snapshot,probe}.ts` with an `ArrApp` parameter and a per-app endpoint table, so adding a fourth Servarr app (Readarr is retired; Prowlarr shares health/system/status/auth) is a table entry. Coordinate with the Prowlarr session: its client can reuse `client.ts`'s auth, probe and failure classification.

### 3.9 What NOT to build (v1)

- **Posters / cover art.** Needs a streaming image proxy that adds the key server-side (the `/MediaCover/` URL is UI-cookie only) and a size-capped cache; text-first is enough. If added: opt-in toggle, proxy only `poster-250.jpg`, never put `?apikey=` into a URL that reaches the browser `[R-mediacover]` `[R-static]`.
- **Mutating actions** (search missing, remove/blocklist from queue, refresh monitored downloads). A read-only widget needs no new write route, no per-member permission and no activity-log entries; the AdGuard plan reaches the same conclusion for its protection toggle.
- **History / recent grabs feed** (Glance `recent` type `[G-arr-releases]`). Moderate cost, unbounded table, integer event-type filters that differ per app. Candidate for v2 as a section.
- **Missing-item list** (Homarr, Glance). v2 candidate; `wanted/missing` rows are full resources and cost a COUNT every time.
- **Month calendar grid.** The existing `CALENDAR` kind is InSpotter's own month grid; this widget shows a short upcoming list only.
- **Wanted vs Missing split** (Homepage's `isAvailable` variant) — would force a library fetch for the default counters.
- **Multi-instance aggregation** in one tile, **Readarr/Whisparr**, **legacy `/api` (v2) Sonarr/Radarr** (Homer's `legacyApi`), **per-widget refresh interval**, **pushing health errors into InSpotter alerts** (separate feature with its own dedupe design).

---

## 4. Implementation plan

### 4.1 Slices (order and dependencies)

0. **Reconcile with the foundation** (blocking for slice 3; slices 1–2 are pure and can start now). Confirm: who adds `RADARR`, `SONARR`, `LIDARR` to the Prisma enum and the exhaustive sites (§4.2 F10), module paths and names, `WidgetError.code` set.
1. **Types and pure code**: payload types, Zod config schema factory, endpoint table, response schemas, mappers (queue grouping/progress/state, calendar, disk dedupe, health summary, library reducers), fixtures + tests. No I/O.
2. **Client + snapshot**: `client.ts` over the foundation's fetch, failure classification, `probe.ts`, `snapshot.ts` (section plan, cache, deadline, stale-if-error, concurrency cap) + tests with mocked fetch.
3. **Registry wiring**: enum + migration (unless pre-wired), `WIDGET_KIND_SPECS`, `WIDGET_KIND_ORDER`, catalogue icons/i18n keys, `WIDGET_CONFIG_SCHEMAS`, resolver cases, `WidgetBody` cases; connection ownership/kind check on widget create/update.
4. **UI**: components, `ArrConfigFields`, `WidgetTargets.connections` consumption, i18n en/ru/lv, UI tests.
5. **Verification against real instances** (manual, §5.4) and doc touch-ups.

Estimated size: ~25 new files, ~700–900 lines of source (excluding fixtures/tests). Slices 1–2 and 4 are independent enough for two engineers.

### 4.2 What this plan needs from the foundation (exact asks)

Names are placeholders; adapt names, not behaviour. Where an ask duplicates a sibling plan's ask the sibling's reference is given so the foundation owner can see the overlap.

| # | Need | Detail | Sibling overlap |
|---|---|---|---|
| F1 | **Workspace-scoped connection service** | `getConnection(workspaceId, id)` returning `{ id, kind, name, baseUrl, publicUrl \| null, updatedAt/revision, allowInsecureTls, secret: { apiKey } }` or `null` for missing **or foreign-workspace** id; `listConnections(workspaceId, kind)` returning `{id, name}` only (no secrets). Connection kinds `RADARR`, `SONARR`, `LIDARR` with secret `{ apiKey }` | Prowlarr F1, qB F1 |
| F2 | **Safe JSON fetch** | `fetchJson(connection, { path, query?, headers?, timeoutMs, maxBytes })` → `{ status, headers, json, text }`; builds the URL with `joinUrl(base, path)` **keeping the base path**; sends the connection's secret as `X-Api-Key` and `Accept: application/json`; does **not** throw on non-2xx (we need 401/503/404 + empty body to classify); throws typed errors only for transport/policy (`unreachable`, `timeout`, `tls`, `blocked`, `too_large`, `redirected`); never quotes URL query/body in messages; gzip transparent | Prowlarr F3/F5, qB F3 |
| F3 | **Configurable body cap** | 1 MB light default, **64 MB for the library call** (the current `MAX_BODY_BYTES = 2 MiB` in `feed-fetch.ts` is too small for `/movie`, `/series`, `/artist`) | Prowlarr F3 (8 MB), qB F3 (16 MiB) |
| F4 | **Address policy independent of `DASHBOARD_FEEDS_BLOCK_PRIVATE`** | LAN/private allowed for connections, link-local and metadata ranges always refused (the policy `feed-fetch.ts` encodes minus the flag). With the flag on, every arr widget would otherwise be permanently "blocked" (`DASHBOARD_FEEDS_BLOCK_PRIVATE` in `src/lib/config/env.ts`) | all siblings |
| F5 | **Redirect policy** | Same-origin redirects (the URL-base 307) keep the key; cross-origin / http→https returns a `redirected` error instead of silently dropping headers (`feed-fetch.ts` does the latter) | Prowlarr F5 |
| F6 | **Typed-failure TTL cache** | `createTtlCache<T>`: per-entry `ttl`, per-error `failureTtlMs(error)` (0 = don't cache), in-flight de-duplication, **`peek(key)`** (read without loading) and **stale-if-error** (`getStale(key)`), `deleteWhere(prefix)`/`clear()` for tests. `createFeedCache` today caches only `FeedUnavailableError` and has no peek/stale | Prowlarr F6, qB F6 |
| F7 | **Coded widget failures** | `WidgetError` gains optional `code`; `DashboardWidgetError` localises `appWidgets.errors.<code>`. Codes this plan maps onto: `CONNECTION_NOT_FOUND`, `CONNECTION_KIND_MISMATCH`, `UNREACHABLE`, `TIMEOUT`, `BLOCKED`, `AUTH_FAILED`, `NOT_FOUND`, `BAD_RESPONSE`, `REDIRECTED`, `UPSTREAM_ERROR`, plus optional `STARTING` (503) and `TOO_LARGE` (the latter is partial/section-level for us). If the foundation instead ships an `AppWidgetResult<T>` shape, map 1:1 | Prowlarr F7, qB F11 |
| F8 | **Per-widget hard deadline** in `resolveWidgetData` (it is `Promise.all` today) so a slow arr cannot stall the whole board poll; this plan assumes 9 s and also enforces its own | Prowlarr note, qB F12 |
| F9 | **Per-kind connection tester hook** | `registerConnectionTester(kind, fn)`; this plan supplies `probeArrConnection` (§4.5): `GET {api}/system/status` + `appName` check | Prowlarr F8, qB F8 |
| F10 | **Enum + exhaustive sites ownership** | Prefer: the foundation adds `RADARR`, `SONARR`, `LIDARR` (and all other kinds) to `enum DashboardWidgetKind` + **one** `ALTER TYPE "DashboardWidgetKind" ADD VALUE …` migration (pattern: `20261015120000_dashboard_feed_widgets`) and stub entries in the exhaustive maps (`WIDGET_KIND_SPECS`, `ICONS`, `WIDGET_CONFIG_SCHEMAS`, resolver `switch`, `WidgetBody` `switch`, `WidgetConfigFields` `switch`, `kinds.*` i18n). This plan then **replaces the three stubs only**. If not pre-wired, slice 3 does it, with exactly one migration for the three values | Prowlarr F10, qB F10 |
| F11 | **Config dialog support** | `WidgetTargets.connections` (list of `{id, name, kind}`) + a reusable `ConnectionSelect`; `LimitField` accepting an optional `max` (this plan uses the default 20) | Prowlarr F9, qB F9 |
| F12 | **Connection `publicUrl`** (browser-reachable address distinct from the fetch URL) and an external "open app" link slot in the frame | optional for v1 | Prowlarr F2, qB F13 |
| F13 | **Per-connection insecure TLS** (separate pooled agent, still behind the guarded DNS lookup) and optional proxy credentials | self-signed arr behind Traefik/Caddy is common | qB F5 |
| F14 | **Single-flight per key** (cache in-flight de-dupe covers it) | — | qB F7 |

### 4.3 Payload types (additions to `src/lib/dashboards/widget-payloads.ts`)

The file is deliberately dependency-free and client-safe; keep it so. Timestamps are ISO strings; byte counts are plain `number` (a 64-bit file size fits a JS double up to 9 PB, so the decimal-string convention used for BigInt columns is not needed here).

```ts
export type ArrApp = "radarr" | "sonarr" | "lidarr";
export type ArrSection = "stats" | "health" | "queue" | "upcoming" | "disk";
export type ArrStat = "missing" | "queued" | "library" | "monitored" | "sizeOnDisk";

/** Why a single section (or counter) has no data while the rest of the tile does. */
export type ArrSectionFailure =
  | "timeout" | "upstream_error" | "bad_response" | "too_large" | "unavailable";

export type ArrQueueState =
  | "downloading" | "queued" | "paused" | "importing" | "completed" | "failed" | "other";

export interface ArrQueueItem {
  /** First queue record id of the group; stable React key. */
  id: number;
  /** Media title when the include flags resolved it, otherwise the release name. */
  title: string;
  /** Radarr: "2025"; Sonarr: "S02E05 · Episode title" or "S02 · 10 episodes"; Lidarr: album title. */
  subtitle: string | null;
  /** Queue records folded into this row (1 for Radarr; N episodes/albums of one download). */
  recordCount: number;
  /** 0–100, null when size is 0/unknown. */
  progressPercent: number | null;
  sizeBytes: number | null;
  sizeLeftBytes: number | null;
  /** From estimatedCompletionTime; never from the unverified `timeleft` format. */
  etaAt: string | null;
  state: ArrQueueState;
  attention: "none" | "warning" | "error";
  /** First status/error message, plain text, ≤ 200 chars. */
  message: string | null;
  downloadClient: string | null;
  protocol: "torrent" | "usenet" | null;
}

export interface ArrQueueSection {
  items: ArrQueueItem[];
  /** Queue records not represented by `items` (same unit as the `queued` counter). */
  hiddenRecordCount: number;
}

export type ArrUpcomingDateKind =
  | "inCinemas" | "digitalRelease" | "physicalRelease" | "airDate" | "releaseDate";

export interface ArrUpcomingItem {
  id: number;
  title: string;                // movie / series / album
  subtitle: string | null;      // "S02E05 · Episode title" / artist name / year
  date: string;                 // ISO
  dateKind: ArrUpcomingDateKind;
  hasFile: boolean;
  monitored: boolean;
}

export interface ArrHealthItem {
  type: "notice" | "warning" | "error";
  source: string;
  message: string;              // ≤ 200 chars, shown as-is (localised by the arr instance)
}

export interface ArrHealthSummary {
  errors: number;
  warnings: number;
  notices: number;
  items: ArrHealthItem[];       // errors first, then warnings, then notices; ≤ 5
}

export interface ArrDiskVolume {
  path: string;
  label: string | null;
  freeBytes: number;
  totalBytes: number;
}

export interface ArrLibraryTotals {
  total: number;                // movies / series / artists
  monitored: number;
  sizeOnDiskBytes: number;
}

export interface ArrSnapshot {
  app: ArrApp;
  instanceName: string | null;
  version: string | null;
  fetchedAt: string;
  /** Set when the connection is failing and this snapshot is the last good one. */
  stale: { since: string; reason: string /* WidgetError code */ } | null;
  /** Counters. null = not requested, failed, or still loading (see `failed`/`libraryPending`). */
  stats: {
    missing: number | null;
    queued: number | null;
    queueAttention: "none" | "warning" | "error";
    library: ArrLibraryTotals | null;
    libraryPending: boolean;
  };
  health: ArrHealthSummary | null;
  queue: ArrQueueSection | null;
  upcoming: { items: ArrUpcomingItem[]; windowDays: number } | null;
  disk: ArrDiskVolume[] | null;
  /** Per-section/counter failures; keys are ArrSection or "missing" | "queued" | "library". */
  failed: Partial<Record<ArrSection | "missing" | "queued" | "library", ArrSectionFailure>>;
}

// WidgetPayload union additions:
//   | { kind: "RADARR"; data: ArrSnapshot | null }   // null = no connection chosen yet
//   | { kind: "SONARR"; data: ArrSnapshot | null }
//   | { kind: "LIDARR"; data: ArrSnapshot | null }
```

Not in the payload (by design): base URL, API key, `outputPath`, `downloadId`, indexer name, raw upstream error text.

### 4.4 Zod config schema (additions to `src/lib/validation/dashboards.ts`)

Fully defaulted, like every existing kind, so the widget can be added from the picker in one click.

```ts
export const ARR_SECTIONS = ["stats", "health", "queue", "upcoming", "disk"] as const;
export const ARR_STATS = ["missing", "queued", "library", "monitored", "sizeOnDisk"] as const;
export const RADARR_RELEASE_TYPES = ["inCinemas", "digitalRelease", "physicalRelease"] as const;

const ARR_DAYS_AHEAD_MIN = 1;
const ARR_DAYS_AHEAD_MAX = 30;

function arrConfigShape() {
  return {
    title: titleField,
    connectionId: z.string().min(1).nullable().default(null),
    sections: z
      .array(z.enum(ARR_SECTIONS))
      .min(1, { error: () => VALIDATION_MESSAGES.dashboard.sectionsRequired })
      .default(["stats", "health", "queue"]),
    stats: z.array(z.enum(ARR_STATS)).default(["missing", "queued"]),
    limit: listLimitField,
    daysAhead: z
      .number().int()
      .min(ARR_DAYS_AHEAD_MIN, { error: () => VALIDATION_MESSAGES.dashboard.daysAheadOutOfRange })
      .max(ARR_DAYS_AHEAD_MAX, { error: () => VALIDATION_MESSAGES.dashboard.daysAheadOutOfRange })
      .default(7),
    showUnmonitored: z.boolean().default(false),
  };
}

const radarrConfigSchema = z.object({
  ...arrConfigShape(),
  releaseTypes: z.array(z.enum(RADARR_RELEASE_TYPES)).default(["inCinemas", "digitalRelease"]),
});
const sonarrConfigSchema = z.object(arrConfigShape());
const lidarrConfigSchema = z.object(arrConfigShape());

// WIDGET_CONFIG_SCHEMAS: RADARR, SONARR, LIDARR; export RadarrConfig/SonarrConfig/LidarrConfig types.
```

`sectionsRequired` and `daysAheadOutOfRange` are new `VALIDATION_MESSAGES.dashboard.*` entries (`src/messages/{en,ru,lv}/validation.json`, plus the `error-map`). Unknown keys are stripped by Zod as for every existing kind.

Connection integrity is **not** expressible in Zod. Two checks (foundation F1 supplies the lookup):
1. On `addWidget`/`updateWidgetConfig` (`src/lib/services/dashboards.ts` currently only runs `parseWidgetConfig`): if `connectionId` is set, require a connection with that id **in this workspace and of this kind**, else `DashboardWidgetConfigError`.
2. In the resolver, always load by `(workspaceId, connectionId)` and treat a miss/kind mismatch as the coded failures. This is the authoritative check (a widget can outlive its connection, or be restored from a backup into another workspace).

### 4.5 Client function signatures (new `src/lib/dashboards/arr/`)

```ts
// endpoints.ts — the only per-app table
export const ARR_API: Record<ArrApp, { prefix: "/api/v3" | "/api/v1"; appName: string }> = {
  radarr: { prefix: "/api/v3", appName: "Radarr" },
  sonarr: { prefix: "/api/v3", appName: "Sonarr" },
  lidarr: { prefix: "/api/v1", appName: "Lidarr" },
};

// client.ts — thin typed calls over the foundation's fetchJson (F2). Each call:
//   - sends the key as X-Api-Key via the connection, never in the URL
//   - validates the minimum needed fields with a lenient Zod schema (schemas.ts) EXCEPT library arrays
//   - converts HTTP/transport results into ArrFailure (below)
export interface ArrCallOptions { signal?: AbortSignal }

export type ArrFailureCode =
  | "UNREACHABLE" | "TIMEOUT" | "BLOCKED" | "REDIRECTED" | "AUTH_FAILED" | "NOT_FOUND"
  | "BAD_RESPONSE" | "STARTING" | "UPSTREAM_ERROR" | "TOO_LARGE";
export class ArrError extends Error { readonly code: ArrFailureCode; readonly status?: number; }

export function getSystemStatus(c: ArrConnection, app: ArrApp, o?: ArrCallOptions):
  Promise<{ appName: string; instanceName: string | null; version: string | null; urlBase: string | null }>;
export function getHealth(c: ArrConnection, app: ArrApp, o?: ArrCallOptions): Promise<RawHealth[]>;
export function getQueueStatus(c: ArrConnection, app: ArrApp, o?: ArrCallOptions): Promise<RawQueueStatus>;
export function getQueue(c: ArrConnection, app: ArrApp, rows: number, o?: ArrCallOptions): Promise<RawQueuePage>;
export function getMissingCount(c: ArrConnection, app: ArrApp, o?: ArrCallOptions): Promise<number>;
export function getCalendar(c: ArrConnection, app: ArrApp, w: { start: Date; end: Date; unmonitored: boolean }, o?: ArrCallOptions): Promise<unknown[]>;
export function getDiskSpace(c: ArrConnection, app: ArrApp, o?: ArrCallOptions): Promise<RawDisk[]>;
export function getLibraryTotals(c: ArrConnection, app: ArrApp, o?: ArrCallOptions): Promise<ArrLibraryTotals>; // maxBytes 64 MB, reducer, no Zod per item

// probe.ts — registered as the foundation's connection tester (F9)
export function probeArrConnection(c: ArrConnection, app: ArrApp):
  Promise<{ ok: true; version: string | null; instanceName: string | null } | { ok: false; code: ArrFailureCode }>;
//   GET {prefix}/system/status; ok only if appName matches ARR_API[app].appName (case-insensitive).

// mappers.ts — pure, no I/O (queue grouping by downloadId, state/attention mapping, progress with size===0 guard,
// calendar window + per-app item mapping, disk dedupe by (total,free), health summary, library reducers)
export function mapQueue(app: ArrApp, page: RawQueuePage, limit: number): ArrQueueSection;
export function mapUpcoming(app: ArrApp, raw: unknown[], opts: { now: Date; daysAhead: number; releaseTypes: readonly string[] }): ArrUpcomingItem[];
export function mapDisk(raw: RawDisk[], max?: number): ArrDiskVolume[];
export function mapHealth(raw: RawHealth[], maxItems?: number): ArrHealthSummary;
export function calendarWindow(now: Date, daysAhead: number): { start: Date; end: Date }; // start of UTC day … +daysAhead+1 days

// snapshot.ts — orchestrator, the only module that touches the cache
export function getArrSnapshot(args: {
  workspaceId: string; app: ArrApp; config: RadarrConfig | SonarrConfig | LidarrConfig; now: Date;
}): Promise<ArrSnapshot | null /* not configured */>; // throws a coded WidgetError for connection-level failures with no stale value
export function clearArrCache(): void; // tests

// resolve.ts — called from dashboard-widget-data.ts: one case per kind, three lines each
export async function resolveArrWidget(app: ArrApp, workspaceId: string, rawConfig: unknown, now: Date): Promise<ArrSnapshot | null>;
```

Queue state/attention mapping (documented in `mappers.ts` and tested): `trackedDownloadState` `importBlocked` → `importing`, attention `warning`; `importPending|importing` → `importing`; `failed|failedPending` → `failed`, `error`; otherwise by `status`: `downloading`→`downloading`, `queued|delay`→`queued`, `paused`→`paused`, `completed`→`completed`, `failed`→`failed`, `warning`→ keep derived state + `warning`, `downloadClientUnavailable`→`other` + `error`, rest → `other`. `attention` also follows `trackedDownloadStatus` (`warning`/`error`) with `statusMessages`/`errorMessage` as `message`.

Queue request size: Radarr `pageSize = limit`; Sonarr and Lidarr `pageSize = 30` (rows are per episode/album, grouped afterwards; **lower to 10 if a live Sonarr/Lidarr queue shows the same ~4.5 KB per record as Radarr**). The embedded `movie`/`series`/`episode`/`artist`/`album` objects make these responses heavier than `queue/status`: measured on Radarr, `includeMovie=true` costs ~4.5 KB per record (10 records 45 KB / 114 ms, 16 records 72 KB) versus ~0.4–0.7 KB without it (§7.5); Sonarr/Lidarr sizes UNVERIFIED (their queues were empty); if a record lacks the embedded object the mapper falls back to the release title.

### 4.6 Files to create

| File | Purpose |
|---|---|
| `src/lib/dashboards/arr/endpoints.ts` | `ARR_API` table, TTL/timeout constants |
| `src/lib/dashboards/arr/schemas.ts` | Lenient Zod schemas for health, queue page, queue status, system status, calendar items, disk space (strip unknown keys, `.catch` defaults for fields that differ across versions) |
| `src/lib/dashboards/arr/client.ts` | typed calls + `ArrError` classification (401/403 → `AUTH_FAILED`, 503 → `STARTING`, 404/non-JSON/shape mismatch → `NOT_FOUND`/`BAD_RESPONSE`, other non-2xx → `UPSTREAM_ERROR`) |
| `src/lib/dashboards/arr/probe.ts` | `probeArrConnection` |
| `src/lib/dashboards/arr/mappers.ts` | pure mappers (§4.5) |
| `src/lib/dashboards/arr/snapshot.ts` | section plan from config, cache + deadline + stale-if-error + concurrency cap |
| `src/lib/dashboards/arr/resolve.ts` | `resolveArrWidget` glue used by the resolver |
| `src/components/dashboards/widgets/arr/arr-widget.tsx` | shared widget (layout, states, container queries) |
| `src/components/dashboards/widgets/arr/{arr-stat-tile,arr-health-chip,arr-queue-list,arr-upcoming-list,arr-disk-bars,arr-problem}.tsx` | building blocks |
| `src/components/dashboards/widgets/radarr-widget.tsx`, `sonarr-widget.tsx`, `lidarr-widget.tsx` | one-line wrappers `<ArrWidget app="radarr" data={data} />` |
| `src/components/dashboards/arr-config-fields.tsx` | shared config form for the three kinds |
| `prisma/migrations/<timestamp>_dashboard_arr_widgets/migration.sql` | `ALTER TYPE "DashboardWidgetKind" ADD VALUE 'RADARR'; … 'SONARR'; … 'LIDARR';` — **only if the foundation did not pre-wire them** (F10) |
| tests + fixtures | §5 |

### 4.7 Files to change

| File | Change |
|---|---|
| `prisma/schema.prisma` | add `RADARR`, `SONARR`, `LIDARR` to `enum DashboardWidgetKind` (if not pre-wired) |
| `src/lib/dashboards/widget-kinds.ts` | `WIDGET_KIND_SPECS` (default 4×3, min 2×2, max 8×`GRID_MAX_WIDGET_ROWS`, `needsServerData: true`) and `WIDGET_KIND_ORDER` (after `YOUTUBE` or the foundation's app group). A unit test asserts every kind's `maxSize.h === GRID_MAX_WIDGET_ROWS` |
| `src/components/dashboards/widget-catalog.ts` | `ICONS`: `ri-movie-2-line`, `ri-tv-2-line`, `ri-music-2-line` |
| `src/lib/dashboards/widget-payloads.ts` | types of §4.3 + three `WidgetPayload` union members |
| `src/lib/validation/dashboards.ts` | schemas of §4.4, registration in `WIDGET_CONFIG_SCHEMAS`, `ARR_*` constants, config types |
| `src/lib/services/dashboard-widget-data.ts` | three `case`s delegating to `resolveArrWidget`; each returns `{kind, data}`; configs that fail validation fall back to defaults via `parseWidgetConfigOrDefaults` as today |
| `src/lib/services/dashboards.ts` | connection ownership/kind check on `addWidget`/`updateWidgetConfig` (F1) |
| `src/lib/services/dashboard-widget-targets.ts` | expose connections of the three kinds (F11) |
| `src/components/dashboards/widgets/widget-body.tsx` | three `case`s |
| `src/components/dashboards/widget-config-fields.tsx` | three `case`s rendering `ArrConfigFields` |
| `src/messages/{en,ru,lv}/dashboards.json`, `validation.json` | keys of §4.8 |
| `tests/unit/validation/dashboards.test.ts` | schema cases; any test enumerating all kinds (`tests/unit/ui/dashboard-widget-config.test.tsx`, `tests/integration/services/dashboards.test.ts` mention `SERVER_METRICS`-style enumerations) |

### 4.8 i18n keys (`dashboards` namespace; English is the base language, keys must exist in `en`, `ru` and `lv` — `tests/unit/i18n/message-parity.test.ts` and `pnpm check:base-language`)

If the foundation ships shared `appWidgets.*` problem keys (F7), the `arr.problem.*` block is dropped in favour of them.

| Key | en | ru | lv |
|---|---|---|---|
| `kinds.RADARR.title` / `.description` | Radarr / Missing movies, download queue, upcoming releases and health from a Radarr server. | Radarr / Недостающие фильмы, очередь загрузок, ближайшие релизы и состояние сервера Radarr. | Radarr / Trūkstošās filmas, lejupielāžu rinda, tuvākie izlaidumi un Radarr servera stāvoklis. |
| `kinds.SONARR.title` / `.description` | Sonarr / Missing episodes, download queue, upcoming episodes and health from a Sonarr server. | Sonarr / Недостающие серии, очередь загрузок, ближайшие серии и состояние сервера Sonarr. | Sonarr / Trūkstošās sērijas, lejupielāžu rinda, tuvākās sērijas un Sonarr servera stāvoklis. |
| `kinds.LIDARR.title` / `.description` | Lidarr / Missing albums, download queue, upcoming releases and health from a Lidarr server. | Lidarr / Недостающие альбомы, очередь загрузок, ближайшие релизы и состояние сервера Lidarr. | Lidarr / Trūkstošie albumi, lejupielāžu rinda, tuvākie izlaidumi un Lidarr servera stāvoklis. |
| `arr.notConfigured` | Choose a {app} connection in the widget settings. | Выберите подключение {app} в настройках виджета. | Izvēlieties {app} savienojumu logrīka iestatījumos. |
| `arr.problem.connection_not_found` | The selected connection no longer exists. | Выбранное подключение больше не существует. | Izvēlētais savienojums vairs nepastāv. |
| `arr.problem.connection_kind_mismatch` | The selected connection is not a {app} connection. | Выбранное подключение — не {app}. | Izvēlētais savienojums nav {app} savienojums. |
| `arr.problem.unreachable` | Can't reach {app}. Check the address and that the server is running. | Не удаётся связаться с {app}. Проверьте адрес и что сервер запущен. | Nevar sasniegt {app}. Pārbaudiet adresi un vai serveris darbojas. |
| `arr.problem.timeout` | {app} did not answer in time. | {app} не ответил вовремя. | {app} neatbildēja laikā. |
| `arr.problem.blocked` | This address is not allowed by the server's network policy. | Этот адрес запрещён сетевой политикой сервера. | Šī adrese ir aizliegta servera tīkla politikā. |
| `arr.problem.auth_failed` | {app} rejected the API key. | {app} отклонил API-ключ. | {app} noraidīja API atslēgu. |
| `arr.problem.starting` | {app} is starting up. Try again in a moment. | {app} ещё запускается. Повторите чуть позже. | {app} vēl startē. Mēģiniet vēlāk. |
| `arr.problem.not_found` | The address answered, but not like {app}. Check the address and the URL base. | Адрес отвечает, но не как {app}. Проверьте адрес и URL Base. | Adrese atbild, taču ne kā {app}. Pārbaudiet adresi un URL Base. |
| `arr.problem.redirected` | The address redirects to a login page or another site, so the API key was not sent. Use an address that serves /api/ without a login. | Адрес перенаправляет на страницу входа или другой сайт, поэтому API-ключ не отправлен. Укажите адрес, который отдаёт /api/ без входа. | Adrese novirza uz pieteikšanās lapu vai citu vietni, tāpēc API atslēga netika nosūtīta. Izmantojiet adresi, kas atver /api/ bez pieteikšanās. |
| `arr.problem.upstream_error` | {app} returned an error. | {app} вернул ошибку. | {app} atgrieza kļūdu. |
| `arr.problem.bad_response` | {app} sent a response the widget could not read. | {app} прислал ответ, который виджет не смог прочитать. | {app} atsūtīja atbildi, ko logrīks nevarēja nolasīt. |
| `arr.problem.too_large` | The library is too large to total up. | Библиотека слишком велика для подсчёта. | Bibliotēka ir pārāk liela, lai to saskaitītu. |
| `arr.staleSince` | Showing data from {time} | Показаны данные от {time} | Rāda datus no {time} |
| `arr.stats.missing` / `.queued` / `.monitored` / `.sizeOnDisk` | Missing / Queued / Monitored / On disk | Не хватает / В очереди / Отслеживаются / На диске | Trūkst / Rindā / Uzraudzīti / Diskā |
| `arr.stats.library.radarr` / `.sonarr` / `.lidarr` | Movies / Series / Artists | Фильмы / Сериалы / Исполнители | Filmas / Seriāli / Izpildītāji |
| `arr.stats.hint.missing.radarr` | Monitored movies without a file, including ones not released yet. | Отслеживаемые фильмы без файла, включая ещё не вышедшие. | Uzraudzītās filmas bez faila, ieskaitot vēl neizdotās. |
| `arr.stats.hint.missing.sonarr` | Aired, monitored episodes without a file, specials included. | Вышедшие отслеживаемые серии без файла, включая спецвыпуски. | Iznākušās uzraudzītās sērijas bez faila, ieskaitot speciālās. |
| `arr.stats.hint.missing.lidarr` | Released albums where at least one track has no file. | Вышедшие альбомы, у которых хотя бы одна дорожка без файла. | Izdoti albumi, kuros vismaz vienam celiņam nav faila. |
| `arr.stats.hint.queued.radarr` / `.sonarr` / `.lidarr` | Movies being downloaded or waiting | Загружаемые и ожидающие фильмы | Lejupielādējamās un gaidošās filmas — and for Sonarr "Episodes…", Lidarr "Albums…" (one string each, translated analogously) |
| `arr.stats.libraryPending` | Loading… | Загрузка… | Notiek ielāde… |
| `arr.health.ok` | All checks pass | Все проверки пройдены | Visas pārbaudes izietas |
| `arr.health.summary` | `{errors, plural, =0 {} one {# error} other {# errors}}` + warnings variant (ICU) | ICU plural with `one/few/many/other` | ICU plural with `zero/one/other` |
| `arr.queue.title` / `arr.upcoming.title` / `arr.disk.title` / `arr.health.title` | Queue / Upcoming / Disk space / Health | Очередь / Ближайшие релизы / Место на диске / Состояние | Rinda / Tuvākie izlaidumi / Diska vieta / Stāvoklis |
| `arr.queue.empty` | Nothing downloading | Ничего не загружается | Nekas netiek lejupielādēts |
| `arr.queue.more` | and {count} more | и ещё {count} | un vēl {count} |
| `arr.queue.records` | `{count, plural, one {# episode} other {# episodes}}` (Lidarr: albums; Radarr: n/a) | ICU plural (one/few/many/other) | ICU plural (zero/one/other) |
| `arr.queue.state.{downloading,queued,paused,importing,completed,failed,other}` | Downloading / Queued / Paused / Importing / Completed / Failed / Other | Загружается / В очереди / Пауза / Импорт / Завершено / Ошибка / Другое | Lejupielādē / Rindā / Pauze / Imports / Pabeigts / Kļūda / Cits |
| `arr.queue.eta` | {time} left | осталось {time} | atlicis {time} |
| `arr.upcoming.empty` | `Nothing in the next {days, plural, one {# day} other {# days}}` | `Ничего в ближайшие {days, plural, one {# день} few {# дня} many {# дней} other {# дня}}` | `Nekā tuvākajās {days, plural, zero {# dienās} one {# dienā} other {# dienās}}` |
| `arr.upcoming.kind.{inCinemas,digitalRelease,physicalRelease,airDate,releaseDate}` | In cinemas / Digital / Physical / Airs / Release | В кино / Цифровой релиз / На дисках / Эфир / Релиз | Kinoteātros / Digitāli / Fiziski / Ēterā / Izdots |
| `arr.upcoming.hasFile` | Already downloaded | Уже загружено | Jau lejupielādēts |
| `arr.disk.free` | {free} free of {total} | свободно {free} из {total} | brīvs {free} no {total} |
| `arr.config.connection` / `.connectionPlaceholder` / `.noConnections` | Connection / Choose a connection / No {app} connections yet. Add one in the connection settings. | Подключение / Выберите подключение / Подключений {app} пока нет. Добавьте его в настройках подключений. | Savienojums / Izvēlieties savienojumu / {app} savienojumu vēl nav. Pievienojiet to savienojumu iestatījumos. |
| `arr.config.sections` / `.stats` / `.daysAhead` / `.showUnmonitored` / `.releaseTypes` | Sections / Counters / Days ahead / Include unmonitored / Release types | Разделы / Счётчики / Дней вперёд / Включая неотслеживаемые / Типы релизов | Sadaļas / Skaitītāji / Dienas uz priekšu / Iekļaut neuzraudzītos / Izlaidumu veidi |
| `arr.config.libraryHint` | Reads the whole library from {app} and refreshes every 30 minutes. | Читает всю библиотеку {app}, обновляется раз в 30 минут. | Nolasa visu {app} bibliotēku un atjaunojas ik pēc 30 minūtēm. |
| `validation.dashboard.sectionsRequired` / `.daysAheadOutOfRange` | Pick at least one section. / Days ahead must be between 1 and 30. | Выберите хотя бы один раздел. / Число дней должно быть от 1 до 30. | Izvēlieties vismaz vienu sadaļu. / Dienu skaitam jābūt no 1 līdz 30. |

The two `arr.stats.hint.queued.{sonarr,lidarr}` strings (episodes / albums) and the plural variants for `arr.health.summary` and `arr.queue.records` are to be written at implementation time with the same pattern; the parity test requires all three locales. Latvian and Russian texts above are drafts for translator review.

### 4.9 Acceptance criteria

1. **Registry**: `RADARR`, `SONARR`, `LIDARR` appear in the widget picker with title, description and icon in en/ru/lv; adding any of them creates a 4×3 tile with default config; `pnpm typecheck`, `pnpm lint`, `pnpm check:base-language`, `pnpm test:unit` pass.
2. **Not configured**: a freshly added widget (no `connectionId`) shows the "choose a connection" text and makes **zero** outbound requests.
3. **Auth and URL**: every request carries `X-Api-Key` and `Accept: application/json`; no request URL contains `apikey`; a connection base URL with a sub-path (`https://host/radarr`) produces `https://host/radarr/api/v3/…`.
4. **Counters**: `missing` equals `wanted/missing.totalRecords` fetched with `pageSize=0` (retry with `pageSize=1` on a 4xx or a missing `totalRecords`), `monitored=true` and no `sortKey`; `queued` equals `queue/status.totalCount`; neither counter triggers a library download.
5. **Library opt-in**: `/movie|/series|/artist` is requested only when `library`, `monitored` or `sizeOnDisk` is selected; its body cap is raised; the tile never waits more than 1.5 s for it; a cached value is served while it refreshes.
6. **Queue**: Sonarr/Lidarr rows with the same `downloadId` render as one row with `recordCount`; `size === 0` renders no progress bar (no `NaN`/`Infinity`); ETA comes from `estimatedCompletionTime`; `hiddenRecordCount` + shown rows = `queue/status.totalCount` when the page fit.
7. **Upcoming**: the calendar call carries explicit `start`/`end`; Radarr items honour `releaseTypes`; unmonitored items appear only with `showUnmonitored`.
8. **Health**: `[]` → green "All checks pass"; types counted correctly; arr-provided messages are shown as-is, truncated to 200 chars.
9. **Failures**: 401 → `AUTH_FAILED`; 503 → `STARTING`; 404/HTML/wrong `appName` → `NOT_FOUND`; timeout → `TIMEOUT`; refused → `UNREACHABLE`; each renders its localised text. No upstream message, URL, host or body text appears in any payload or error (asserted by a test that greps the serialised payload for the fixture hostname and key).
10. **Isolation of failure**: a dead arr widget does not delay or fail other widgets beyond the 9 s deadline; a failing section leaves the other sections rendered.
11. **Cache**: two widgets on one connection cause one upstream call per section per TTL window; editing the connection (revision change) bypasses stale entries; a failing instance is hit at most once per failure-memo window.
12. **Workspace isolation**: a widget whose `connectionId` belongs to another workspace, or to a different kind, resolves to `CONNECTION_NOT_FOUND` / `CONNECTION_KIND_MISMATCH`, and `PATCH …/widgets/:id` with such an id is rejected.
13. **UI**: at 2×2 only health chip + counters render; at 4×3 the queue list is visible and scrolls; at 6×6 all selected sections fit; keyboard focus and accessible names for counters, progress bars (`role="progressbar"` with `aria-valuenow`) and chips; light and dark themes.
14. **Real-instance check** (manual, §5.4) recorded in the PR: payload size/latency of the library call, behaviour of 307/401 with a URL base, `appName` strings, `timeleft` format not relied upon.

---

## 5. Test plan

All unit tests live under `tests/unit/` (no DB, no network). `fetch` is stubbed with `vi.stubGlobal("fetch", …)` and `Date` is faked with `vi.useFakeTimers({ toFake: ["Date"] })` exactly as in `tests/unit/dashboards/rss.test.ts`; `clearArrCache()` runs in `beforeEach`/`afterEach` (the cache is process-global). The foundation's fetch helper is exercised for real in the client tests (stubbed global `fetch` underneath) and mocked at its module boundary in snapshot/resolver tests.

### 5.1 Fixtures — **synthesized from schema**

`tests/unit/dashboards/arr/fixtures/` (JSON; field names/types from the OpenAPI specs, values invented; each file begins with a `_note` key stating it is synthesized): `radarr-queue.json` (downloading, paused, importBlocked, failed, unknown movie), `sonarr-queue-seasonpack.json` (10 episode rows sharing one `downloadId`), `lidarr-queue.json`, `queue-status-{radarr,sonarr,lidarr}.json`, `health-{empty,mixed}.json`, `missing-{radarr,sonarr,lidarr}.json` (`totalRecords` + one record), `calendar-{radarr,sonarr,lidarr}.json` (Radarr movie with three dates, one in and two out of the window), `diskspace-duplicates.json` (bind-mount duplicates, zero-total volume), `movie-library.json`, `series-library.json`, `artist-library.json` (a handful of items with `statistics`), `system-status-{radarr,sonarr,lidarr}.json`. Replace/extend with captured real responses during §5.4 after redacting.

### 5.2 Unit tests

| File | Cases |
|---|---|
| `tests/unit/dashboards/arr/client.test.ts` | request URL and sub-path join (`https://h/radarr` + `/api/v3/queue`); `X-Api-Key` header present, `apikey` absent from the URL; `Accept: application/json`; query strings per app (queue calls always send `sortKey=timeleft&sortDirection=ascending`; `includeMovie` vs `includeSeries`+`includeEpisode` vs `includeArtist`+`includeAlbum`, `includeUnknown*Items=true`, `pageSize=1` and no `sortKey` for missing); status classification 401/403→`AUTH_FAILED`, 503→`STARTING`, 404 and HTML body→`NOT_FOUND`, 500→`UPSTREAM_ERROR`, non-JSON 200→`BAD_RESPONSE`; transport errors (`TypeError: fetch failed`, `TimeoutError`) → `UNREACHABLE`/`TIMEOUT`; error messages contain neither host nor key |
| `tests/unit/dashboards/arr/probe.test.ts` | ok with matching `appName` (case-insensitive); Sonarr response on a Radarr connection → not ok `NOT_FOUND`; 401 → `AUTH_FAILED`; returns `version`/`instanceName` |
| `tests/unit/dashboards/arr/mappers-queue.test.ts` | grouping by `downloadId` (10 → 1 row, `recordCount: 10`); progress for normal/`size: 0`/`sizeleft > size`; `etaAt` from `estimatedCompletionTime`, `timeleft` ignored; state/attention table (§4.5); message truncation to 200 chars; fallback to release title when `movie`/`series`/`artist` is absent; `hiddenRecordCount`; downloading rows ordered first; paused/`downloadClientUnavailable` handling |
| `tests/unit/dashboards/arr/mappers-misc.test.ts` | `mapHealth` counts/order/truncation, empty → zeros; `mapDisk` dedupes `(total, free)` pairs, drops `totalSpace 0`, sorts by free fraction, caps at 4; library reducers for each app (`monitored`, `sizeOnDisk` sums, Sonarr `statistics` missing → 0, huge numbers stay finite); `calendarWindow` at UTC midnight boundaries |
| `tests/unit/dashboards/arr/mappers-calendar.test.ts` | Radarr: one item per in-window release date, `releaseTypes` filter, unmonitored filter; Sonarr: `S02E05 · title`, series title fallback to `seriesId` text; Lidarr: artist name present/absent; sorted by date; limit |
| `tests/unit/dashboards/arr/snapshot.test.ts` | only sections in `config.sections` are fetched (assert the fetch call list); library not fetched unless a library counter is selected; one upstream call serves two widgets (cache); TTL expiry via fake `Date`; failure memo prevents N timeouts for N sections; per-section failure keeps the others; stale-if-error returns the previous snapshot with `stale`; cache key changes with connection revision; library pending path (`libraryPending: true`, value appears on the next call); 9 s deadline marks unfinished sections failed; concurrency cap ≤ 2 |
| `tests/unit/dashboards/arr/resolve.test.ts` | `connectionId: null` → `null` and zero fetches; missing connection / foreign workspace / wrong kind → coded failure (foundation mocked); invalid stored config falls back to defaults |
| `tests/unit/dashboards/arr/no-leak.test.ts` | serialise every payload/error produced in the failure fixtures and assert it contains neither the fixture hostname, port, key, `outputPath`, `downloadId` nor raw upstream text |
| `tests/unit/validation/dashboards.test.ts` (extend) | defaults for the three kinds; `sections: []` rejected; `daysAhead` 0/31 rejected; `limit` bounds; Radarr-only `releaseTypes` (stripped on Sonarr/Lidarr); unknown keys stripped; `connectionId: ""` rejected; every kind has a spec/catalogue/schema (existing exhaustiveness tests) |
| `tests/unit/ui/arr-widget.test.tsx` (new) | renders each state of §3.5 for each app with next-intl test messages; 2×2 vs wide container behaviour (container queries are CSS, so assert structure/classes and that list sections are not rendered when `data.queue === null`); progress bar a11y attributes; no `NaN` in output |
| `tests/unit/ui/dashboard-widget-config.test.tsx` (extend) | the three config forms: connection select lists only same-kind connections, section toggles drive which sub-fields show, library hint appears when a library counter is ticked |
| i18n | existing `tests/unit/i18n/message-parity.test.ts` and `pnpm check:base-language` cover the new keys |

### 5.3 Integration tests (`tests/integration/`, need the test Postgres)

- `tests/integration/api/dashboards.test.ts` (extend): add each arr kind with no config (defaults persisted, size 4×3); PATCH config with another workspace's `connectionId` is rejected; `GET /api/dashboards/:id/data` returns `{kind, data: null}` for an unconfigured tile and a coded failure (not a raw error string) when the connection points at a closed port.
- `tests/integration/services/dashboards.test.ts` (extend): the migration's enum values are accepted by the service.
- Cross-workspace test: connection in workspace A referenced by a widget in workspace B resolves to `CONNECTION_NOT_FOUND`.

### 5.4 Manual verification against real instances (not CI)

Run Radarr, Sonarr and Lidarr containers (for example the linuxserver images) with a seeded library, one in-progress download via a real or fake client, and record in the PR:

1. Payload size and latency of `GET /movie`, `/series`, `/artist` on a **large** library (measured only on small ones: 24 movies 149 KB, 3 series 11 KB, 118 artists 1.49 MB, §7.5) and whether 64 MB is enough; CPU cost of `JSON.parse` on the event loop.
2. Behaviour with URL Base set and the prefix missing/wrong (401 vs 307 vs 404 vs HTML), with an auth proxy that requires Basic, with `http→https` redirect, with a self-signed certificate, and with Allowed Hosts rejecting the Host.
3. Property casing of the 503 body; the serialisation of a non-null `timeleft` (all 16 live queue records had `null`, §7.5). `appName` strings and `pageSize=0` acceptance are verified (§7.5).
4. Which Radarr 4/5, Sonarr v3, Lidarr 1.x versions the field set still works on (decide the documented minimum versions).
5. Look at 2×2, 4×3 and 6×6 tiles in light and dark, with an empty queue, a queue with a failed item, a health error, and an unplugged server.

A Playwright spec is optional and only worth adding if the foundation ships a stub app server; a tiny `http.createServer` stub emulating `/api/v3/queue/status`, `/api/v3/health`, `/api/v3/wanted/missing` would suffice.

---

## 6. Open questions

| # | Question | Why it matters / default |
|---|---|---|
| Q1 | Does the foundation pre-wire `RADARR`, `SONARR`, `LIDARR` (enum, specs, catalogue, schema stubs, one migration)? Which module paths and names do connection, fetch and cache use? | Decides whether §4.7's registry rows are fill-ins. Default: this plan's layout, adapted at integration. |
| Q2 | Failure carrier: `WidgetError.code` (Prowlarr/Seerr plan), typed result (qBittorrent plan) or typed `unavailable` payload (AdGuard plan)? | One mechanism for all apps; this plan's partial failures and `stale` marker live in `ArrSnapshot` regardless. |
| Q3 | `publicUrl` on connections and an "open app" link in the frame (the frame supports only internal `Link`s through `WIDGET_SECTION_HREF`)? | A header link to Radarr/Sonarr/Lidarr is the obvious affordance; the fetch URL may be a docker name unreachable from the browser. Not in v1 without it. |
| Q4 | Library totals: ship `library`/`monitored`/`sizeOnDisk` in v1 at all? | They cost a full-library download (size UNVERIFIED). Default: ship opt-in, 30 min TTL, 64 MB cap, background refresh; drop if §5.4 item 1 shows multi-second parses. |
| Q5 | Is the 9 s widget deadline acceptable, or should the foundation enforce one for all app widgets (F8)? | Sibling plans propose 10–12 s. |
| Q6 | Credential shape beyond `apiKey`: optional proxy Basic credentials, per-connection insecure TLS (F13)? | Many arr instances sit behind Traefik/Caddy/Authelia. |
| Q7 | Minimum supported app versions. | Only current branches were verified (Radarr 7.0.3.10918, Lidarr 3.1.6.5079; Sonarr v4 latest stable number UNVERIFIED). Radarr 4/5, Lidarr 1.x/2.x, Sonarr v3 differences UNVERIFIED. |
| Q8 | Sonarr v5: `develop` reports `current: v5, deprecated: [v3]`. When v5 ships stable, does v3 stay served and do the fields used here survive? | Today's contract is Sonarr v4 on `/api/v3`; `ARR_API` is the single place to add a v5 prefix. |
| Q9 | Does the "Missing" label for Radarr (includes unreleased movies) satisfy operators, or should we offer Homepage's "Wanted" (adds `isAvailable`) when the library list is already fetched? | The hint text covers v1; richer split deferred. |
| Q10 | `DASHBOARD_FEEDS_BLOCK_PRIVATE=true` deployments: acceptable that arr widgets show "blocked" unless F4 lands? | Without F4 the widgets are unusable there. |
| Q11 | Backup/restore: widget config holds a `connectionId`; restoring into another workspace/instance leaves a dangling id. | Degrades safely to `CONNECTION_NOT_FOUND`; owner of backups decides whether connections are included. |
| Q12 | Should health `error` items (or queue `importBlocked`) later feed InSpotter's own alerts? | Explicitly out of scope for v1; would need dedupe and a mapping to alert categories. |
| Q13 | Shared client with the Prowlarr session: who owns `client.ts`'s auth/probe/failure classification if both plans use it? | Prowlarr shares `X-Api-Key`, `/api/v1/system/status` and `/health`; suggest this plan's `arr/client.ts` core is lifted into the foundation or imported by Prowlarr. |
| Q14 | Still unverified (§2, §7.5): serialised `timeleft` when non-null, 503 body casing, wrong-prefix behaviour, Allowed Hosts status code, large-library payload sizes, Sonarr/Lidarr queue payloads, Sonarr/Lidarr `DiskSpaceService` and cover-resize heights, `GET /api` anonymity on old versions, `Homepage` service-level polling, Homarr's effective React Query interval, Glance Go widget sources and `refresh-interval` effect, Flame source tree. Verified 2026-12-11: `appName` strings, `pageSize=0`, header pass-through, small-library payload sizes. | Resolve in §5.4 or accept; none blocks slices 1–2. |
| Q15 | **Authenticated verification on the owner's instances — DONE 2026-12-11 (§7.4–7.5); remaining: URL-base, 503 and live Sonarr/Lidarr queue behaviour.** Originally: (needs the user's go-ahead and a key supplied by the user into a connection, never read from `config.xml` by an agent): see the checklist in §7.4. | Resolves the largest UNVERIFIED items with real data (Lidarr version, library payload sizes, header pass-through via Traefik, timings on the loaded NAS). |
| Q16 | Per-connection timeouts: should the connection form expose a timeout override? | On the owner's NAS (load average 14–25 on 2026-12-06) even small calls may exceed 6–8 s; stale-if-error (F6) is then not optional. Default stays 6/8/30 s. |

---

## 7. Real deployment notes

Evidence from the owner's home lab (repository `E:\Projects\home-server`, read-only; no `.env`, `.sops.env`, `SECRETS*.md`, Homarr backups or any `config.xml` were opened, and no API key was used). Sources `[HS-*]` and the probe `[P-2026-12-11]` are listed in the Sources appendix. Snapshot dates matter: the usage figures are from **2026-12-06**, the access setup from **2026-12-10**.

### 7.1 Versions, ports, data volume

| App | Version / image | Address | Data volume (snapshot) |
|---|---|---|---|
| Radarr | **7.0.3** (`lscr.io/linuxserver/radarr:latest`, built 2026-11-29) — matches the latest stable `7.0.3.10918` seen in §2 `[RL-radarr]` | container `172.27.27.18:7878` on the NAS-internal `arr-stack` network | 27 movies on 2026-12-06 (26 after the 2026-12-09 clean-up, all on one quality profile), queue 6 (4 × ~35 GB 4K downloads), 9 history records `[HS-usage]` `[HS-stacks]` |
| Sonarr | **4.0.20** (built 2026-12-05); Sonarr v5 is beta and deliberately not installed | `172.27.27.17:8989` | 3 series, 15 episode files, queue empty, last history 2026-01-10 `[HS-usage]` `[HS-stacks]` |
| Lidarr | `lscr.io/linuxserver/lidarr:latest` built 2025-12 — **3.1.0.4875** (live `system/status`, 2026-12-11; health says 3.1.6.5079 is available) | `172.27.27.14:8686` | **166 artists in the 2026-12-06 note, 118 monitored artists live on 2026-12-11**, 27 history records (last 2026-01-06), `lidarr.db` 210 MB (config dir 916 MB), queue 0; an import list throws exceptions in the log; the owner marks it "probably unused" `[HS-usage]` |
| Prowlarr (sibling plan) | 3.1.0 | `172.27.27.16:9696` | 12 indexers, 34 942 history records `[HS-usage]` |

**Live counts on 2026-12-11 (§7.5):** Radarr 24 movies (16 with files), 8 missing, queue 16 + 4 unmatched; Sonarr 3 series, 159 missing episodes, queue empty; Lidarr 118 monitored artists, 40 missing albums, queue empty. Radarr, Sonarr and Lidarr health each show an `IndexerLongTermStatusCheck` warning (RuTracker/UzTracker via Prowlarr down more than 6 hours), Lidarr also an update notice.

Host: QNAP TS-453A at `192.168.88.50` — Celeron N3160, 3.8 GB RAM, **load average 14–25 and ~200 MB free RAM during the 2026-12-06 sampling**, swapping `[HS-usage]`. The *arr containers are small (Radarr 83 MB, Sonarr 25 MB cgroup, Lidarr 36 MB), but any extra request competes with qBittorrent through a VPN container and the media scans.

### 7.2 Access and proxy setup (the important part)

- **Host ports 7878, 8989, 8686 (and 9696) were closed on 2026-12-10.** The apps are reachable only through the NAS Traefik (`https://radarr.nas.neutron.lv`, `sonarr.…`, `lidarr.…`, `prowlarr.…`, 443 on `192.168.88.50`, public Let's Encrypt wildcard certificate, so no insecure-TLS option is needed) or from inside the NAS `arr-stack` network `[HS-stacks]` `[HS-traefik]`. A direct `http://192.168.88.50:7878|8989|8686/ping` from the owner's PC returned no connection (curl `000`) on 2026-12-11 `[P-2026-12-11]`. **The brief's suggestion to prefer `IP:port` does not apply to this lab any more.** Inspoter runs in Proxmox CT 104 `tools` (`192.168.88.39`, `dashboard.hm.neutron.lv`, since 2026-12-10, replacing Homarr, which is stopped) `[HS-claude]`, so its connection base URLs are `https://radarr.nas.neutron.lv` etc., **no sub-path**.
- **The web UIs sit behind Authentik forward auth; the API is a bypass.** Traefik has `<app>-api` routers with `PathPrefix(/api/)` that skip Authentik for radarr, sonarr, lidarr and prowlarr; the apps run with `AuthenticationMethod=External` (own login off), and "those paths still need the app's API key (checked: 401 without a key)" `[HS-traefik]` `[HS-routes]`.
- **Stale compose variants:** `00-qnap/stacks/arr-1` and `arr-stack` are never-started variants; the live apps are the per-app stacks (`radarr/`, `lidarr/`, …). Per the parent session's correction (2026-12-11), the same Traefik pattern applies to Prowlarr (`PathPrefix(/api/)`) and Jellyseerr (`/api/v1/`); qBittorrent has **no** bypass route, which matters for the sibling qBittorrent plan, not for this one. MySpeed is at `https://myspeed.hm.neutron.lv`.
- **Unauthenticated probes, 2026-12-11, GET only, from the owner's PC** `[P-2026-12-11]`:

| Request | Result | What it tells us |
|---|---|---|
| `GET https://{radarr,sonarr}.nas.neutron.lv/api/v3/system/status` and `GET https://lidarr.nas.neutron.lv/api/v1/system/status` (no key) | `401 Unauthorized`, `Content-Length: 0`, `Server: Kestrel` | Confirms §2.1: 401 with an **empty body** on a missing key, even with `AuthenticationMethod=External`; the API reaches the app through the Authentik bypass |
| `GET https://{radarr,sonarr,lidarr}.nas.neutron.lv/ping` | `302 Found` → `https://auth.hm.neutron.lv/…`, empty body | `/ping` is **not** in the bypass (`PathPrefix(/api/)`), so it hits the login redirect |
| `GET https://{radarr,sonarr,lidarr}.nas.neutron.lv/api` (no trailing slash) | `302 Found` → `https://auth.hm.neutron.lv/…` | The unversioned `GET /api` probe also misses the bypass |
| `GET http://192.168.88.50:{7878,8989,8686}/ping` | no connection (curl code `000`) | Host ports are closed, as documented |

### 7.3 What this changes in the plan (already applied above)

1. **The probe and every widget call use `{api}/system/status` or other `/api/v…/…` paths only.** `/ping` and `GET /api` are never used (§2.1 rows annotated).
2. **A redirect to a login page is a first-class failure.** If a connection is pointed at the UI host without the API bypass, the foundation's fetch (like `feed-fetch.ts`, which follows up to 3 redirects and then drops caller headers on the cross-origin hop) would land on an HTML login page and look like `NOT_FOUND`/`BAD_RESPONSE`. The foundation must report `REDIRECTED` (F5) and the tile text says "login page or another site" (`arr.problem.redirected` reworded). Conclusion for the connection form (foundation): a "Test connection" that distinguishes 401 (key wrong, API reachable), 302 to another origin (login proxy in front, API not exempt) and a connection error.
3. **Header pass-through:** the plan sends the key as `X-Api-Key`; whether Traefik forwards it unchanged on the bypass route is **verified**: authenticated `GET` with only `X-Api-Key` returned 200 through Traefik on all three apps, and the same call without a key returned 401 (§7.5). `?apikey=` would also work through the proxy but puts the key in access logs, so the plan keeps the header.
4. **Concurrency per connection lowered from 3 to 2** (§3.4) and stale-if-error is treated as required, not nice-to-have (Q16): the NAS is a Celeron with a load average of 14–25, and a 2026-12-06 note records FlareSolverr's Chromium needing 30–170 s per request there `[HS-stacks]`.
5. **Polling lesson from the previous dashboard.** The old Homarr in CT 104 logged in to qBittorrent through Traefik **every ~4.5 s** (95 log entries in the sample) and contributed to qBittorrent's 24–54 % CPU; Jellyseerr's own "Download Sync" against Radarr every minute causes the 40 % CPU spikes `[HS-usage]`. This validates the plan's design (one shared cache entry per connection and section; 30 s floor for live data; 5 min / 15 min / 30 min tiers; failure memo so a dead host is not hammered). The default tile costs about 3 requests/min per instance (§2.8), independent of the number of viewers.
6. **Library totals are cheap on this lab except Lidarr.** Measured (§7.5): 24 movies 149 KB, 3 series 11 KB, but **118 artists 1.49 MB and 0.3–0.5 s** — keep the library counters opt-in and the 64 MB cap; do not generalise from this lab to large libraries (§5.4 item 1).
7. **Widget usefulness check (not a code change):** Sonarr is idle (no history since January) and Lidarr is marked probably unused, so the useful live tile here is **Radarr** (queue of 4K downloads with progress/ETA); the Sonarr/Lidarr tiles will mostly show "Nothing downloading" and the health chip. The empty-state design matters as much as the busy one.

### 7.4 Authenticated verification (done 2026-12-11, GET only)

At the parent session's request (live keys supplied through the owner's environment file; only the six `RADARR_*`/`SONARR_*`/`LIDARR_*` URL and key variables were read, keys sent only in the `X-Api-Key` header and never printed, saved or committed; no raw responses are stored in the repository) the §7.4 checklist of the first version of this plan was run against `https://{radarr,sonarr,lidarr}.nas.neutron.lv`. Results are in §7.5; what is still open is listed at the end of §7.5. Two scripts, kept outside the repository, issued 40 GET requests in total.

### 7.5 Measurements on the owner's instances (2026-12-11, `[P-2026-12-11-auth]`)

Timings are wall-clock from the owner's PC through Traefik (+ Authentik bypass) to the loaded NAS; bytes are decoded JSON size (the server answers `content-encoding: br`, so the wire size is smaller). `pageSize`/sort parameters are the ones the plan sends.

| Item | Radarr 7.0.3.10918 | Sonarr 4.0.20.3014 | Lidarr 3.1.0.4875 |
|---|---|---|---|
| `system/status` | 200, 113 ms, 740 B; `appName`/`instanceName` = `Radarr`, `authentication: external`, `urlBase: ""`, `isDocker: true` | 200, 79 ms, 830 B; `Sonarr` | 200, 83 ms, 833 B; `Lidarr` |
| Auth through Traefik | `X-Api-Key` header alone → 200; no key → **401** (all three) | same | same |
| `health` | 6 ms, 329 B, 1 item (`IndexerLongTermStatusCheck`, warning). Message text is **localised by the app UI language** (Russian here, English on the others) and lists indexer names | 9 ms, 330 B, 1 item (same check) | 11 ms, 543 B, 2 items (`UpdateCheck` "New update is available: v3.1.6.5079" + the indexer check). Item keys: `source, type, message, wikiUrl` |
| `diskspace` | 313 ms (slowest small call), 328 B, **4 entries: `/`, `/config`, `/data`, `/downloads`, all with identical free/total** (4.29 TB free of 6.78 TB) | 159 ms, 449 B, 4 entries, same volume | 168 ms, 442 B, 4 entries incl. `/data/music` with `label: null` (others `""`), same volume. Keys `path, label, freeSpace, totalSpace` |
| `queue/status` | 9 ms, 151 B: `totalCount 20, count 16, unknownCount 4`, `unknownWarnings: true` | 9 ms, `totalCount 0` | 16 ms, `totalCount 0` |
| `queue` (`pageSize=30`, sort `timeleft` ascending) | 14 ms; **72 KB for 16 records with `includeMovie=true` (~4.5 KB/record)**; 11 KB without it; `pageSize=10` with movie 45 KB / 114 ms, without 7 KB / 7 ms. Echoes `sortKey=timeleft`, `sortDirection=ascending` | empty, 128 B | empty, 128 B |
| Queue rows | 16 rows, 16 distinct `downloadId`s, `protocol: torrent`, `downloadClient: "qBittorrent"`, 14 × `status: queued` + 2 × `warning`; all `trackedDownloadStatus: ok`, `trackedDownloadState: downloading`. **`timeleft` was `null` and `estimatedCompletionTime` absent on all 16**; one row had progress (9.7 of 16.4 GB left) and `errorMessage` "no connections" (in Russian). `indexer` null on 12 rows | — | — |
| Unknown items | default `/queue` returns 16 = `count`; `includeUnknownMovieItems=true` returns 20 = `totalCount` (4 rows without `movieId`) — confirms §2.6 item 4 | — | — |
| `wanted/missing` | `pageSize=1`: 55/42 ms, 3.1 KB; **`pageSize=0`: 12 ms, 118 B, `totalRecords 8`, `records []`**; default sort `movieMetadata.sortTitle`, **`sortDirection` descending when omitted** | `pageSize=1`: 160/20 ms, 674 B; `pageSize=0`: 20 ms, 141 B, `totalRecords 159`; sort `episodes.airDateUtc` descending | `pageSize=1`: 122/27 ms, **9.2 KB**; `pageSize=0`: 14 ms, 132 B, `totalRecords 40`; sort `releaseDate` descending |
| `calendar` (14 days) | 47 ms, 4.5 KB, 1 movie (full movie object, 40 keys) | 52 ms, `[]` | 80 ms, `[]` |
| Library list | `/movie`: **24 movies, 149 KB (6.2 KB each)**, 59/51/48 ms; `excludeLocalCovers=true` 146 KB (−2 %); biggest fields `alternateTitles` 2.9 KB, `overview`, `images`; 16 with files | `/series`: **3 series, 11.3 KB**, 19/20/20 ms; `statistics` has `episodeFileCount, episodeCount, totalEpisodeCount, sizeOnDisk, percentOfEpisodes` | `/artist`: **118 artists, 1.49 MB (12.6 KB each)**, **302/349/460 ms**; `links` 2.4 KB, `images` 0.6 KB per artist; `statistics` has `albumCount, trackFileCount, trackCount, totalTrackCount, sizeOnDisk`, and showed 0 files / 0 bytes for the sample artist |
| Parallel calls | two small calls in parallel: 9 ms total | — | — |

What this changes:

1. **`pageSize=0` is verified** for `wanted/missing` on all three current versions and is now the plan's call (§2.5, §3.5, AC4), with a `pageSize=1` fallback for older versions.
2. **Queue payload size is dominated by the embedded object**, so the queue request lowers the page to 10 (§4.5) and the 2-request cap is more than enough on this lab.
3. **`timeleft`/ETA are frequently absent** (torrent client with queued/stalled items), so the queue row must not depend on an ETA, and the `queued`/`stalled` state needs its own text; Sonarr/Lidarr queue shape (episode/album rows, embedded objects) is still unmeasured because those queues are empty.
4. **Disk list is noisy** (four mount points of one volume per app): the `(total, free)` dedupe in `mapDisk` is required, not optional — it collapses these to one entry (§4.5, test table in §5).
5. **Server-localised strings:** health `message` and queue `errorMessage` arrive in the instance's own UI language (Russian on Radarr, English elsewhere), so they are shown as received, truncated, and never matched by text; only `source`/`type` drive logic.
6. **Library cost is real for Lidarr** (1.5 MB and 0.3–0.5 s for 118 artists; ≈ 12–13 MB for 1 000 artists), which keeps library totals opt-in with the 30 min TTL and background refresh; Radarr/Sonarr are cheap.

Still unverified after this run: the serialised format of a non-null `timeleft` (none present); 503 body casing; behaviour of the three apps with a URL base set or an Allowed-Hosts rejection; Sonarr/Lidarr queue records with real items; sizes on large libraries; older Radarr 4/5, Sonarr v3 and Lidarr 1.x/2.x.

---

## Sources

Full URLs. Branch names as read on 2026-12-11 (`develop`/`main`/`master`); line numbers are in the per-tool research notes and may drift.

**Radarr** (R-)
- `[R-spec]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/openapi.json
- `[R-auth]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/Authentication/ApiKeyAuthenticationHandler.cs (identical logic: https://github.com/Sonarr/Sonarr/blob/develop/src/Sonarr.Http/Authentication/ApiKeyAuthenticationHandler.cs, https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Http/Authentication/ApiKeyAuthenticationHandler.cs)
- `[R-startup]` https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Host/Startup.cs
- `[R-static]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/Frontend/StaticResourceController.cs · https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/Frontend/Mappers/MediaCoverMapper.cs
- `[R-urlbase]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/Middleware/UrlBaseMiddleware.cs
- `[R-starting]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/Middleware/StartingUpMiddleware.cs
- `[R-ping]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/Ping/PingController.cs
- `[R-apiinfo]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/ApiInfoController.cs
- `[R-versioned]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/VersionedApiControllerAttribute.cs
- `[R-paging]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Http/PagingResource.cs
- `[R-basicrepo]` https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/Datastore/BasicRepository.cs
- `[R-system]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/System/SystemController.cs
- `[R-healthsvc]` https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/HealthCheck/HealthCheckService.cs · https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/HealthCheck/HealthCheck.cs · https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/Health/HealthResource.cs
- `[R-queue]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/Queue/QueueController.cs
- `[R-queuestatus]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/Queue/QueueStatusController.cs
- `[R-queuesvc]` https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/Queue/QueueService.cs
- `[R-missing]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/Wanted/MissingController.cs
- `[R-movierepo]` https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/Movies/MovieRepository.cs (`MoviesWithoutFilesBuilder`)
- `[R-calendar]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/Calendar/CalendarController.cs
- `[R-movie]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/Movies/MovieController.cs
- `[R-diskspace]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/DiskSpace/DiskSpaceController.cs · https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/DiskSpace/DiskSpaceService.cs · `[R-disksvc]` same service file
- `[R-rootfolder]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/RootFolders/RootFolderController.cs · https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/RootFolders/RootFolderService.cs
- `[R-history]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/History/HistoryController.cs · https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/History/History.cs
- `[R-mediacover]` https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/MediaCovers/MediaCoverController.cs · https://github.com/Radarr/Radarr/blob/develop/src/NzbDrone.Core/MediaCover/MediaCoverService.cs
- `[RL-radarr]` https://github.com/Radarr/Radarr/releases

**Sonarr** (S-)
- `[S-spec-main]` https://github.com/Sonarr/Sonarr/blob/main/src/Sonarr.Api.V3/openapi.json · `[S-spec-dev]` https://github.com/Sonarr/Sonarr/blob/develop/src/Sonarr.Api.V3/openapi.json
- `[S-apiinfo-main]` https://github.com/Sonarr/Sonarr/blob/main/src/Sonarr.Http/ApiInfoController.cs · `[S-apiinfo-dev]` https://github.com/Sonarr/Sonarr/blob/develop/src/Sonarr.Http/ApiInfoController.cs
- `[S-queue]` https://github.com/Sonarr/Sonarr/blob/develop/src/Sonarr.Api.V3/Queue/QueueController.cs · `[S-queuesvc]` https://github.com/Sonarr/Sonarr/blob/main/src/NzbDrone.Core/Queue/QueueService.cs
- `[S-missing]` https://github.com/Sonarr/Sonarr/blob/develop/src/Sonarr.Api.V3/Wanted/MissingController.cs · `[S-episoderepo]` https://github.com/Sonarr/Sonarr/blob/develop/src/NzbDrone.Core/Tv/EpisodeRepository.cs
- `[S-calendar]` https://github.com/Sonarr/Sonarr/blob/develop/src/Sonarr.Api.V3/Calendar/CalendarController.cs
- `[S-series]` https://github.com/Sonarr/Sonarr/blob/develop/src/Sonarr.Api.V3/Series/SeriesController.cs
- `[S-history]` https://github.com/Sonarr/Sonarr/blob/main/src/NzbDrone.Core/History/EpisodeHistory.cs
- `[RL-sonarr]` https://github.com/Sonarr/Sonarr/releases
- `[X-298]` https://github.com/onedr0p/exportarr/issues/298 (anecdotal)

**Lidarr** (L-)
- `[L-spec]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Api.V1/openapi.json
- `[L-versioned]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Http/VersionedApiControllerAttribute.cs · `[L-apiinfo]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Http/ApiInfoController.cs
- `[L-queue]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Api.V1/Queue/QueueController.cs · `[L-queuesvc]` https://github.com/Lidarr/Lidarr/blob/develop/src/NzbDrone.Core/Queue/QueueService.cs
- `[L-missing]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Api.V1/Wanted/MissingController.cs · `[L-albumrepo]` https://github.com/Lidarr/Lidarr/blob/develop/src/NzbDrone.Core/Music/Repositories/AlbumRepository.cs
- `[L-calendar]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Api.V1/Calendar/CalendarController.cs
- `[L-artist]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Api.V1/Artist/ArtistController.cs
- `[L-rootfolder]` https://github.com/Lidarr/Lidarr/blob/develop/src/Lidarr.Api.V1/RootFolders/RootFolderController.cs
- `[L-history]` https://github.com/Lidarr/Lidarr/blob/develop/src/NzbDrone.Core/History/EntityHistory.cs
- `[RL-lidarr]` https://github.com/Lidarr/Lidarr/releases

**Servarr wiki** (`wiki.servarr.com` did not render through the fetch tool; read from its Markdown source)
- `[W-radarr]` https://github.com/Servarr/Wiki/blob/master/radarr/settings.md · `[W-lidarr]` https://github.com/Servarr/Wiki/blob/master/lidarr/settings.md · Sonarr: https://github.com/Servarr/Wiki/blob/master/sonarr/settings.md

**Homepage** (gethomepage/homepage, `main`)
- `[H-radarr]` https://github.com/gethomepage/homepage/blob/main/src/widgets/radarr/widget.js · https://github.com/gethomepage/homepage/blob/main/src/widgets/radarr/component.jsx
- `[H-sonarr]` https://github.com/gethomepage/homepage/blob/main/src/widgets/sonarr/widget.js · https://github.com/gethomepage/homepage/blob/main/src/widgets/sonarr/component.jsx
- `[H-lidarr]` https://github.com/gethomepage/homepage/blob/main/src/widgets/lidarr/widget.js · https://github.com/gethomepage/homepage/blob/main/src/widgets/lidarr/component.jsx
- `[H-generic]` https://github.com/gethomepage/homepage/blob/main/src/utils/proxy/handlers/generic.js · `[H-useapi]` https://github.com/gethomepage/homepage/blob/main/src/utils/proxy/use-widget-api.js · `[H-container]` https://github.com/gethomepage/homepage/blob/main/src/components/services/widget/container.jsx · `[H-queue-entry]` https://github.com/gethomepage/homepage/blob/main/src/components/widgets/queue/queueEntry.jsx
- `[H-cal-radarr]` https://github.com/gethomepage/homepage/blob/main/src/widgets/calendar/integrations/radarr.jsx · `[H-cal-sonarr]` …/integrations/sonarr.jsx · `[H-cal-lidarr]` …/integrations/lidarr.jsx
- `[H-docs-radarr]` https://github.com/gethomepage/homepage/blob/main/docs/widgets/services/radarr.md · `[H-docs-calendar]` https://github.com/gethomepage/homepage/blob/main/docs/widgets/services/calendar.md (rendered docs https://gethomepage.dev/widgets/services/radarr/ were not fetched)

**Homarr** (homarr-labs/homarr, `dev` @ 23c8161, v2.16.0; v1.77.2 for the last v1 tag)
- `[HM-radarr]` https://github.com/homarr-labs/homarr/blob/dev/packages/integrations/src/media-organizer/radarr/radarr-integration.ts · `[HM-sonarr]` …/media-organizer/sonarr/sonarr-integration.ts · `[HM-lidarr]` …/media-organizer/lidarr/lidarr-integration.ts
- `[HM-definitions]` https://github.com/homarr-labs/homarr/blob/dev/packages/definitions/src/integration.ts · `[HM-http-auth]` https://github.com/homarr-labs/homarr/blob/dev/packages/integrations/src/http-auth.ts · `[HM-version]` https://github.com/homarr-labs/homarr/blob/dev/packages/integrations/src/base/servarr-service-version.ts
- `[HM-missing]` https://github.com/homarr-labs/homarr/blob/dev/packages/widgets/src/media-missing/component.tsx · `[HM-missing-index]` …/media-missing/index.ts · `[HM-missing-cmp]` same component file
- `[HM-calendar-index]` https://github.com/homarr-labs/homarr/blob/dev/packages/widgets/src/calendar/index.ts
- `[HM-stats]` https://github.com/homarr-labs/homarr/blob/dev/packages/integrations/src/stats/existing.ts · `[HM-req-stats]` https://github.com/homarr-labs/homarr/blob/dev/packages/request-handler/src/stats.ts
- `[HM-req-media]` https://github.com/homarr-labs/homarr/blob/dev/packages/request-handler/src/media-organizer.ts · `[HM-req-calendar]` …/request-handler/src/calendar.ts · `[HM-req-handler]` https://github.com/homarr-labs/homarr/blob/dev/packages/request-handler/src/lib/request-handler.ts
- v1.77.2: https://github.com/homarr-labs/homarr/tree/v1.77.2

**Glance** — `[G-config]` https://raw.githubusercontent.com/glanceapp/glance/main/docs/configuration.md · `[G-community]` https://github.com/glanceapp/community-widgets · `[G-radarr-stats]` https://raw.githubusercontent.com/glanceapp/community-widgets/main/widgets/radarr-stats/README.md · `[G-sonarr-stats]` …/widgets/sonarr-stats/README.md · `[G-arr-releases]` …/widgets/arr-releases/README.md

**Dashy** — `[D-widgets]` https://raw.githubusercontent.com/Lissy93/dashy/master/docs/widgets.md

**Heimdall** — `[HD-radarr]` https://github.com/linuxserver/Heimdall-Apps/tree/master/Radarr · `[HD-sonarr]` …/Sonarr · `[HD-lidarr]` …/Lidarr · `[HD-appjs]` https://raw.githubusercontent.com/linuxserver/Heimdall/master/resources/assets/js/app.js · `[HD-supported]` https://raw.githubusercontent.com/linuxserver/Heimdall/master/app/SupportedApps.php

**Homer** — `[HO-radarr]` https://raw.githubusercontent.com/bastienwirtz/homer/main/src/components/services/Radarr.vue · `[HO-sonarr]` …/Sonarr.vue · `[HO-lidarr]` …/Lidarr.vue · `[HO-docs]` https://raw.githubusercontent.com/bastienwirtz/homer/main/docs/customservices.md · `[HO-docs-config]` https://raw.githubusercontent.com/bastienwirtz/homer/main/docs/configuration.md

**Flame** — `[F-readme]` https://raw.githubusercontent.com/pawelmalak/flame/master/README.md

**Owner's home lab** (local files, read-only, 2026-12-11; no secret files opened) — `[HS-usage]` `E:\Projects\home-server\00-qnap\containers-usage.md` (snapshot 2026-12-06) · `[HS-stacks]` `E:\Projects\home-server\00-qnap\stacks\README.md`, `…\stacks\radarr\docker-compose.yml`, `…\stacks\lidarr\docker-compose.yml` · `[HS-traefik]` `E:\Projects\home-server\00-qnap\stacks\traefik\README.md` § "Media apps behind Authentik (2026-12-10)" · `[HS-routes]` `E:\Projects\home-server\00-qnap\stacks\traefik\dynamic\routes.yml` · `[HS-claude]` `E:\Projects\home-server\CLAUDE.md` and `00-pve-24\traefik\dynamic\routes.yml` (Inspoter at `dashboard.hm.neutron.lv` → CT 104).
`[P-2026-12-11-auth]` — authenticated GET-only measurements by this session on 2026-12-11 against `https://{radarr,sonarr,lidarr}.nas.neutron.lv/api/{v3|v1}/…` (`X-Api-Key` header, keys never recorded); results in §7.5. The raw responses were not stored in the repository.
`[P-2026-12-11]` — unauthenticated GET probes run by this session on 2026-12-11 from the owner's PC (`curl`, 4–10 s timeouts) against `https://{radarr,sonarr,lidarr}.nas.neutron.lv/{api/v3|v1/system/status,ping,api}` and `http://192.168.88.50:{7878,8989,8686}/ping`; results in §7.2.

**This repository** (read for the plan): `src/lib/dashboards/widget-kinds.ts`, `src/components/dashboards/widget-catalog.ts`, `src/lib/dashboards/widget-payloads.ts`, `src/lib/services/dashboard-widget-data.ts`, `src/components/dashboards/widgets/widget-body.tsx`, `src/components/dashboards/widget-config-fields.tsx`, `src/components/dashboards/dashboard-widget-frame.tsx`, `src/components/dashboards/dashboard-view.tsx`, `src/lib/validation/dashboards.ts`, `src/lib/dashboards/feeds/{rss,cache}.ts`, `src/lib/net/feed-fetch.ts`, `src/lib/services/dashboards.ts`, `src/lib/services/dashboard-widget-targets.ts`, `src/lib/dashboards/grid.ts`, `prisma/schema.prisma` (`enum DashboardWidgetKind`), `prisma/migrations/20261015120000_dashboard_feed_widgets/migration.sql`, `tests/unit/dashboards/rss.test.ts`.
