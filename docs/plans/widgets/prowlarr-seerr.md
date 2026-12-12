# Dashboard widgets: Prowlarr and Seerr — research and development plan

Status: **plan only, no code written.** Author: research session, 2026-12-11.
Scope: two new widget kinds, `PROWLARR` and `SEERR`, for the Inspoter dashboard
(`src/lib/dashboards`, `src/components/dashboards`). Sibling sessions cover the
other apps (AdGuard Home, Radarr, Sonarr, Lidarr, MySpeed, qBittorrent) and the
shared foundation (workspace-scoped encrypted connection, safe fetch, TTL cache).

How to read source links: GitHub links are pinned to the commit that was read
(`seerr@a60e1da`, `prowlarr@5d73e40`, `homarr@23c8161`, `homepage@d563466`) unless
the file only exists on a moving branch (then marked `develop`/`master`/`main`).
Anything I could not verify is marked **[unverified]** and repeated in
[Open questions](#6-open-questions). Both APIs were also exercised read-only against
the owner's running instances (Prowlarr 3.1.0.5799, Seerr 3.5.2): results in
[§7 Live verification](#7-live-verification-2026-12-11).

---

## 0. TL;DR

| Decision | Choice |
| --- | --- |
| Widget kinds | **One kind per app** (`PROWLARR`, `SEERR`) that adapts to its tile size. Limits enum/migration churn across sessions. |
| Access | **GET-only.** Seerr's API key is a full admin key; no approve/decline, no Prowlarr "test all". |
| Auth header | `X-Api-Key` header only, never `?apikey=` (Homepage and Heimdall use the query form; it lands in logs). |
| Seerr compatibility | Target **Seerr** (latest v3.5.2). Overseerr 1.35.0's published spec matches on every endpoint we use except three differences handled defensively (§2.4); pre-merge Jellyseerr is best-effort (not tested). |
| Posters | Server stores only the TMDB-relative `posterPath`; the browser loads it through **an Inspoter image route** that fetches from the fixed host `image.tmdb.org`. Never hotlink, never use Seerr's own image/avatar proxy. |
| Request titles | Seerr's `/request` has **no title/poster** → N+1 lookups; cached 24 h by `type:tmdbId`, bounded concurrency, per-item fallback. |
| Polling | The board already polls every 60 s (`REFRESH_INTERVAL_MS`). Server TTL 30 s for live data, 5 min for Prowlarr stats, 24 h for TMDB metadata. |
| Largest risk | Prowlarr `GET /indexer` returns each indexer's `fields` (indexer credentials). Parse with a whitelist and test that nothing else reaches the payload. |

---

## 1. Prior art

Sources were read in code, not only in docs. "Poll" is how often the tool
refreshes; where I could not find the value in code it says so.

### 1.1 Prowlarr

| Tool | Widget | Exact fields / metrics | Config options | Refresh / cache | Source |
| --- | --- | --- | --- | --- | --- |
| **Homarr** | `indexerManager` ("Indexer manager") | Per indexer: `id`, `name`, `url` (= `indexerUrls[0]`), `enabled` (= `enable`), `status` (= **not** present in `/indexerstatus`). Display state: `healthy` / `unhealthy` / `disabled` / `unknown`. Header badges: healthy count, unknown count, unavailable (disabled or failing) count. Responsive: icon-only below 256 px wide. | Option `openIndexerSiteInNewTab` (default true). Integration selection (multiple allowed). Context action **"Test all indexers"** (POST `/api/v1/indexer/testall`, needs interact permission). | Server request handler caches per integration (`cacheNamespace: "indexer-manager:indexers"`; no TTL given, so the handler defaults apply: **10 s** TTL and **5 min** stale-if-error; the cache identity includes the integration's secret revisions, [request-handler.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/request-handler/src/lib/request-handler.ts), [integration-request-handler.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/request-handler/src/lib/integration-request-handler.ts)); widget definition sets `refetchInterval: null`; "test all" invalidates the cache. | [prowlarr-integration.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/integrations/src/prowlarr/prowlarr-integration.ts), [prowlarr-types.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/integrations/src/prowlarr/prowlarr-types.ts), [indexer-manager/index.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/widgets/src/indexer-manager/index.ts), [status.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/widgets/src/indexer-manager/status.ts), [component.tsx](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/widgets/src/indexer-manager/component.tsx), [indexer-manager.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/request-handler/src/indexer-manager.ts) |
| **Homepage** | `prowlarr` | Four numbers, each **summed over all indexers** from `/indexerstats`: `numberOfGrabs`, `numberOfQueries`, `numberOfFailedGrabs`, `numberOfFailedQueries`. (An `indexer` mapping exists in `widget.js` but the component never uses it.) | Only `url` + `key`. No field selection. Key is sent as `?apikey=` query. | SWR-driven; `SWRConfig` in [_app.jsx](https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/pages/_app.jsx) sets only a fetcher (no global `refreshInterval`); a widget may set its own. | [widget.js](https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/prowlarr/widget.js), [component.jsx](https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/prowlarr/component.jsx), [use-widget-api.js](https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/utils/proxy/use-widget-api.js) |
| **Heimdall** (Enhanced app) | `Prowlarr` livestats | `enabled_count` / `indexer_count` (shown "Enabled 12/15") and `failure_count` (= number of rows in `/indexerstatus`, labelled "Failed"). | URL + API key. `?apikey=` query. | Livestats rendered per item by the app controller; interval **not read** [unverified]. | [Prowlarr.php](https://github.com/linuxserver/Heimdall-Apps/blob/master/Prowlarr/Prowlarr.php), [livestats.blade.php](https://github.com/linuxserver/Heimdall-Apps/blob/master/Prowlarr/livestats.blade.php) |
| **Glance** | none first-party; community `custom-api` "Prowlarr Indexers" | List of indexers: name (link), `privacy`, enabled/disabled icon. Uses `/indexer` only (no failing state). | `url`, `base-url`, `api-key`, `collapse-after` (default 5). | `cache: 1m`. | [community-widgets/prowlarr-indexers](https://github.com/glanceapp/community-widgets/blob/main/widgets/prowlarr-indexers/README.md) |
| **Dashy** | none | No Prowlarr/Servarr widget in the widget catalogue (grep of `docs/widgets.md` for prowlarr, overseerr, jellyseerr, seerr, sonarr, radarr: no match). | — | — | [docs/widgets.md](https://github.com/Lissy93/dashy/blob/master/docs/widgets.md) |

**Take-aways.** Everyone agrees on "how many indexers, how many broken";
Homarr adds the per-indexer list with state; Homepage is the only one showing
grabs/queries (all-time, since `/indexerstats` defaults to all history). Nobody
shows `/health`. Our widget = Homarr's list + Heimdall's counts + Homepage's
stats **with a time window** + `/health` warnings.

### 1.2 Seerr / Overseerr / Jellyseerr

| Tool | Widget | Exact fields / metrics | Config options | Refresh / cache | Source |
| --- | --- | --- | --- | --- | --- |
| **Homarr** | `mediaRequests-requestStats` | From `/request/count`: approved, pending, processing, declined, available, tv, movie, total. Plus **top 10 requesters** (`/user?take=10&sort=requests`: id, displayName, avatar, requestCount). Small-tile layout below 256 px; integration legend when several integrations. | none | Server cache TTL **60 s**. | [media-requests/stats](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/widgets/src/media-requests/stats/component.tsx), [request-handler/media-request-stats.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/request-handler/src/media-request-stats.ts) |
| **Homarr** | `mediaRequests-requestList` | Per request: `id`, `name`, `type` (movie/tv), `status` (pending/approved/declined/failed/completed), `availability` (available/partiallyAvailable/processing/requested/pending/unknown/deleted/blacklisted), `createdAt`, `airDate`, poster (`image.tmdb.org/t/p/w154`), backdrop (`w780`), link to Seerr page, requester (displayName, avatar, link). Sorted by status position then newest. Pending rows have **Approve / Decline** buttons (needs interact permission). | `linksTargetNewTab` (true), `statusFilter` (multi-select of the five statuses, default all), `recentDays` (0–365, 0 = off). | Fetches **20 pending + 20 by `modified`** in parallel, dedups, then **one `/movie/{id}` or `/tv/{id}` per request** (N+1, shared per `type:tmdbId` within one load). Server cache TTL **60 s**. Fails only if *every* title lookup fails. | [media-requests/list](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/widgets/src/media-requests/list/index.ts), [overseerr-integration.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/integrations/src/overseerr/overseerr-integration.ts), [media-request-list.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/request-handler/src/media-request-list.ts), [media-request-types.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/integrations/src/interfaces/media-requests/media-request-types.ts), [media-requests router](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/api/src/router/widgets/media-requests.ts) |
| **Homarr** | integrations `overseerr`, `jellyseerr`, `seerr` | `SeerrIntegration extends OverseerrIntegration` with the comment "the API is compatible and no additional logic is required". Connection test = `GET /api/v1/auth/me` expecting `{id}`. | URL + API key (`X-Api-Key`). | — | [seerr-integration.ts](https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/integrations/src/seerr/seerr-integration.ts) |
| **Homepage** | `overseerr` | `/request/count`: pending, processing, approved, available (four blocks). | `url`, `key`. | SWR. | [overseerr widget](https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/overseerr/widget.js) |
| **Homepage** | `seerr` (also serves `jellyseerr`) | `/request/count`: pending, approved, available, completed, processing; `/issue/count`: `open / total` shown as "issues". Default fields `pending, approved, completed`. If the server has no `completed` it falls back to `available` ("older Seerr versions"). | `fields` (choose which blocks), `url`, `key`. | SWR. | [seerr component.jsx](https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/seerr/component.jsx), [seerr widget.js](https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/seerr/widget.js) |
| **Heimdall** | `Overseerr`, `Seerr` livestats | Overseerr: `pending`, `processing`. Seerr: **one** request count (configurable type, default `pending`) and **one** issue count (default `open`). Seerr connection test uses `/auth/me`. | URL, key, `requests` type, `issues` type. | n/a | [Overseerr.php](https://github.com/linuxserver/Heimdall-Apps/blob/master/Overseerr/Overseerr.php), [Seerr.php](https://github.com/linuxserver/Heimdall-Apps/blob/master/Seerr/Seerr.php) |
| **Glance** | community `custom-api`: "Seerr Requests", "Overseerr Requests Stats", "Overseerr Users Requests", "Overseerr Trending" | Requests list: poster, title, requester, age, for TV the picked seasons; counts grouped by type and status. | `filter` (pending/all/approved/processing/available/unavailable/failed), `sort` (added/modified), `max-requests` (10), `collapse-after`, `show-posters`, `link-url` (browser-reachable URL if different from the fetch URL), optional Home Assistant webhook for approve/decline. | `cache: 5m` (list), `1h` (counts). README states **each request costs one extra API call** for title/poster. | [seerr-requests](https://github.com/glanceapp/community-widgets/blob/main/widgets/seerr-requests/README.md), [overseerr-requests-stats](https://github.com/glanceapp/community-widgets/blob/main/widgets/overseerr-requests-stats/README.md), [index](https://github.com/glanceapp/community-widgets/blob/main/README.md) |
| **Dashy** | none | — | — | — | [docs/widgets.md](https://github.com/Lissy93/dashy/blob/master/docs/widgets.md) |

**Take-aways.** Counts are the common denominator. Only Homarr and Glance show
a recent-request list, and both pay the N+1 title cost. The valuable
differentiators: a status filter, a poster, the requester, and a combined
status badge (request status + media availability). The costly/risky ones:
approve/decline buttons and requester avatars. We skip those.

---

## 2. API contract

### 2.1 What "Seerr" is today

- **Seerr** is the merged successor of **Overseerr** and **Jellyseerr**: the two
  teams merged in Feb 2026 into one project ("Seerr"), one codebase with Plex,
  Jellyfin and Emby support, SQLite or PostgreSQL. Repo
  [`seerr-team/seerr`](https://github.com/seerr-team/seerr); docs
  [docs.seerr.dev](https://docs.seerr.dev); announcement
  [Seerr Release: Unifying Overseerr and Jellyseerr](https://docs.seerr.dev/blog/seerr-release);
  automatic in-place migration from either predecessor:
  [migration guide](https://docs.seerr.dev/migration-guide).
- **Latest release when this was written: v3.5.2** (via
  [releases/latest](https://github.com/seerr-team/seerr/releases/latest)). v3.1.0
  was a security release
  ([blog](https://docs.seerr.dev/blog)), v3.2.0/v3.3.0 followed in 2026.
- `Fallenbagel/jellyseerr` now **301-redirects to `seerr-team/seerr`**
  (checked with `curl -I`); `sct/overseerr` is "being superseded", frozen at
  [v1.35.0](https://github.com/sct/overseerr/releases/latest)
  ([README banner](https://github.com/sct/overseerr/blob/develop/README.md)).
- **API base is unchanged:** `{host}/api/v1/…`, `X-Api-Key` header. The live
  spec is served at `/api-docs` of every instance; the source is
  [`seerr-api.yml`](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml)
  (title "Seerr API", version "1.0.0" — the version field is not meaningful).
- **Base URLs/subpaths are not supported by Seerr** ("Base URLs cannot be
  configured in Seerr… only subdomain configurations are supported"; the nginx
  subfolder recipe is an unsupported workaround):
  [reverse-proxy docs](https://docs.seerr.dev/extending-seerr/reverse-proxy).

### 2.2 Seerr endpoints we call

All paths are relative to the connection's base URL + `/api/v1`. Every route
below is behind `isAuthenticated()` except `/status`
([routes/index.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/index.ts)).

| Purpose | Request | Response fields we use | Cost / notes |
| --- | --- | --- | --- |
| **Auth / connection test** | `GET /auth/me` with `X-Api-Key` | `{ id, … }` ([spec `/auth/me`](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml)) | Use this, **not** `/status`: `/status` is public (`security: []`) and succeeds with a wrong key. A wrong key yields **403** (`isAuthenticated` → `res.status(403)`; [auth.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/middleware/auth.ts)). Treat 401 **and** 403 as `AUTH_FAILED`. |
| Version (optional) | `GET /status` | `version`, `commitTag`, `updateAvailable`, `restartRequired` | Public. Pass `?checkUpdateAvailable=false` to skip the update check. Not needed by the widget. |
| **Counts** | `GET /request/count` | `total, movie, tv, pending, approved, declined, processing, available, completed` | **Eight `COUNT` queries** server-side ([request.ts `/count`](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts)). Cache ≥ 30 s. `completed` exists on Seerr, **not** on Overseerr. |
| **Recent requests** | `GET /request?take={n}&skip=0&sort=added\|modified&filter={f}` | `pageInfo { pages, pageSize, results, page }`, `results[]`: `id`, `status` (1–5), `type` (`movie`\|`tv`), `is4k`, `createdAt`, `updatedAt`, `requestedBy { id, displayName, avatar, … }`, `media { tmdbId, tvdbId, status, status4k, mediaType, downloadStatus[] }` | Default `take` is 10 when omitted. `sortDirection` (default `desc`) and `mediaType` (default `all`) exist on Seerr but **not in Overseerr's spec**, so the client does not send them. The handler also **calls every configured Sonarr/Radarr server for quality profiles** on each request, so this is the most expensive call; keep `take` ≤ 10 and TTL ≥ 30 s. **No `title`, no `posterPath`** in the response. |
| **Title / poster per request** | `GET /movie/{tmdbId}` or `GET /tv/{tmdbId}` | movie: `title`, `posterPath`, `releaseDate`; tv: `name`, `posterPath`, `firstAirDate` | One call per distinct `type:tmdbId` (N+1). Backed by TMDB; cache 24 h. |
| Issue count (optional) | `GET /issue/count` | `open`, `closed`, `total`, `video`, `audio`, `subtitles`, `others` | Cheap; toggle. |
| User count (optional) | `GET /user?take=1` | `pageInfo.results` = total users | Only the **count** is used; the user objects carry `email` and tokens (see gotchas). |
| *Not used in v1:* recently added media | `GET /media?take=&skip=&filter=all\|available\|partial\|allavailable\|processing\|pending\|deleted&sort=added\|modified\|mediaAdded` | `pageInfo`, `results[]` = `MediaInfo` (`tmdbId`, `status`, …; no title/poster either) | Candidate for a later "recently available" tab ([spec](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml)). Same N+1 title problem as `/request`. |

`filter` accepts `all, approved, available, pending, processing, unavailable,
failed, deleted, completed` ([spec](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml)).
There is **no `declined` filter**; `all` (the default) includes declined
requests. Semantics from the handler
([request.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts)):
`pending` = request status PENDING; `approved`/`processing` = APPROVED
(`processing` additionally requires media not yet available);
`unavailable` = PENDING or APPROVED with media not available;
`failed` = FAILED; `completed`/`available`/`deleted` = COMPLETED (the latter
two additionally filter on media status).

**Status codes** ([constants/media.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/constants/media.ts)):

| `MediaRequest.status` | meaning | | `Media.status` | meaning |
| --- | --- | --- | --- | --- |
| 1 | PENDING | | 1 | UNKNOWN |
| 2 | APPROVED | | 2 | PENDING |
| 3 | DECLINED | | 3 | PROCESSING |
| 4 | FAILED | | 4 | PARTIALLY_AVAILABLE |
| 5 | COMPLETED | | 5 | AVAILABLE |
| | | | 6 | **BLOCKLISTED** (Seerr) / DELETED (Overseerr) |
| | | | 7 | DELETED (Seerr only) |

The Seerr OpenAPI text still says "6 = DELETED" and "1–3" for request status
(stale); the TypeScript enum above is authoritative. For 4K requests use
`media.status4k` instead of `media.status`. `media.downloadStatus` is a
non-empty array while Sonarr/Radarr is downloading (Homarr treats
`length >= 1` as "in progress").

**Count semantics (do not add the cells together).** `approved` = requests with
status APPROVED; `processing` and `available` are **subsets** of approved
(media not yet / already AVAILABLE); `completed` = requests with status
COMPLETED; `declined` is separate; `total` is everything
([request.ts `/count`](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts)).
**Verified:** when media becomes available, Seerr's `MediaSubscriber` sets the request's status to COMPLETED (movies directly; TV once every season is completed; [MediaSubscriber.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaSubscriber.ts), also [baseScanner.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/lib/scanners/baseScanner.ts)). So on Seerr the steady-state number for "done" is **`completed`**, and `available` (APPROVED requests whose media is already available) is usually ~0; Homepage's fallback comment ("older Seerr versions expose `available` instead of `completed`") agrees. The widget therefore defaults to `completed` and, when the server has no such field (Overseerr), shows `available` in that cell. It never derives one count from another.

### 2.3 Seerr gotchas

1. **The API key is a full-admin key.** `X-Api-Key` equal to the instance key
   authenticates as user id 1 (the original administrator) and may act as any
   user via `X-API-User`
   ([auth.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/middleware/auth.ts));
   the docs warn it "can be used to gain administrator access"
   ([settings/general](https://docs.seerr.dev/using-seerr/settings/general)).
   Consequences: GET-only client; a hard-coded allowlist of paths in our
   client; never send `X-API-User`; the key is only ever stored through the
   foundation's encrypted connection. A separate "viewer" key does not exist.
   With an admin identity `/request` returns **all** users' requests
   (`ADMIN`/`MANAGE_REQUESTS`), so the widget shows other users' titles to
   whoever can see the dashboard: this must be stated in the widget's
   description and the connection help text.
2. **PII in `/user` and `/request`.** `User` carries `email`, `plexToken`,
   `jellyfinAuthToken` (columns exist in
   [User.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/User.ts);
   `toJSON` filters some, but the API client must not depend on that). We
   whitelist `requestedBy.displayName` only; `email`/avatars/tokens never enter
   the payload.
3. **Fields not in the OpenAPI schema** that the real response has and we use:
   `type` (request), `requestedBy.displayName`, `media.mediaType`,
   `media.status4k`, `media.downloadStatus`
   ([Media.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts),
   [User.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/User.ts),
   [request.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts)).
   The Zod response schemas must treat them as optional and degrade
   (`displayName` missing → `null`; `status4k` missing → use `status`).
4. **Posters.** `posterPath` is TMDB-relative (`/abc123.jpg`). The actual
   image host is `https://image.tmdb.org/t/p/{size}{path}`
   (Homarr uses `w154`/`w780`; Seerr's own proxy forwards to
   `https://image.tmdb.org`:
   [imageproxy.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/imageproxy.ts)).
   The size ladder `w92, w154, w185, w342, w500, w780, original` is from TMDB's
   image docs (the docs site is unreachable from this network). **Verified
   empirically on 2026-12-11** with a real poster path: `w92`, `w154`, `w185`,
   `w342`, `w500`, `w780` and `original` all answer 200 `image/jpeg` on
   `image.tmdb.org` (5.7 / 12 / 16 / 39 / 67 / 132 / 196 KB); a non-existent
   path answers 404.
   Seerr's `/imageproxy/tmdb/...` exists **only when "Cache images" is enabled**
   (otherwise 404 "Image caching is disabled"); do not rely on it.
   Avatars (`requestedBy.avatar`) are relative paths on the Seerr host or
   Plex/Jellyfin URLs → internal addresses the browser may not reach; skip them
   and render initials.
5. **TVDB metadata.** Seerr can use TheTVDB instead of TMDB for series ("Metadata Providers" setting, [announcement](https://docs.seerr.dev/blog/seerr-release)) and its image proxy has a second upstream, `artworks.thetvdb.com` ([imageproxy.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/imageproxy.ts)). On the owner's instance (TMDB provider) a TV `posterPath` is `/ptv0….jpg`, i.e. TMDB-shaped (§7). Whether `/tv/{id}.posterPath` then points at TVDB artwork is **not verified** [unverified]; such a path will not match the TMDB regex and the tile degrades to the placeholder, which is acceptable for v1.
6. **Links to Seerr pages.** `{publicUrl}/movie/{tmdbId}`, `/tv/{tmdbId}`,
   `/requests` (route shapes taken from Homarr's `externalUrl(...)` calls and
   the Glance README). The connection's fetch URL may be a Docker hostname the
   browser cannot open, so links need a separate optional **public URL**
   (Glance calls it `link-url`).
7. **No subpath.** Do not strip or require a path on Seerr connections, but
   build URLs by appending (§2.6) so a user who runs the unsupported nginx
   subfolder setup is not broken by us.
8. **Redirects / auth proxies.** A Seerr behind Authelia/oauth2-proxy answers
   302 to an HTML login page. That must surface as `BAD_RESPONSE`/`REDIRECTED`,
   not as a JSON parse crash or a silent follow with the key attached.

### 2.4 Overseerr / Jellyseerr compatibility matrix

Diff of [`overseerr-api.yml`](https://github.com/sct/overseerr/blob/develop/overseerr-api.yml)
(develop at fetch time, 6 571 lines) against Seerr's spec and constants:

| Item | Overseerr 1.35.0 | Seerr 3.5.x | Widget behaviour |
| --- | --- | --- | --- |
| `/auth/me`, `/request`, `/request/count`, `/movie/{movieId}`, `/tv/{tvId}`, `/user`, `/issue/count`, `/media`, `/status` | present (each path grep-checked in `overseerr-api.yml`) | present | same code path |
| `/request` query params `sortDirection`, `mediaType` | **absent from the spec** | present | not sent (defaults are `desc` / `all`) |
| `/request/count.completed` | **absent** | present | `completed: number \| null`; hide the cell when `null` |
| `/request` `filter` enum | same 9 values | same 9 values | same |
| `MediaRequestStatus` | 1–5 | 1–5 | same |
| `MediaStatus` 6 | `DELETED` | `BLOCKLISTED` (7 = `DELETED`) | map **6 and 7 → `removed`**, never throw on unknown numbers → `unknown` |
| Base path / subfolder | unsupported | unsupported | n/a |
| Jellyseerr (≤ pre-merge 2.x) | n/a | merged into Seerr | Same API; Homarr/Homepage/Heimdall treat the three as one. **Not tested by us** — claim "compatible" only for Seerr and Overseerr 1.35 spec; Jellyseerr pre-merge builds are best-effort. |

### 2.5 Prowlarr

Current release **v3.1.0.5799**
([releases/latest](https://github.com/Prowlarr/Prowlarr/releases/latest)); the
REST API is still `/api/v1`
([openapi.json](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/Prowlarr.Api.V1/openapi.json),
[rendered docs](https://prowlarr.com/docs/api/)). Auth: header **`X-Api-Key`** or
query `apikey`; both are declared as security schemes in the spec. The key is in
*Settings → General → Security*
([wiki: settings](https://wiki.servarr.com/prowlarr/settings)).

| Purpose | Request | Fields we use | Notes |
| --- | --- | --- | --- |
| Connection test + version | `GET /api/v1/system/status` | `version`, `appName`, `instanceName`, `urlBase` | Authenticated route (Heimdall uses it as its test). A missing or wrong key gives **401** (`HandleChallengeAsync` sets 401, `HandleForbiddenAsync` sets 403; the handler accepts the key from the `apikey` query **or** the header: [ApiKeyAuthenticationHandler.cs](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/Prowlarr.Http/Authentication/ApiKeyAuthenticationHandler.cs)). |
| Indexers | `GET /api/v1/indexer` | **Whitelist only:** `id`, `name`, `enable`, `protocol` (`unknown\|usenet\|torrent`), `privacy` (`public\|semiPrivate\|private`), `priority`, `indexerUrls[0]` | Body is large: each `IndexerResource` also holds `fields[]` (**indexer credentials such as API keys/cookies**), `capabilities`, `presets`, `tags`. Never forward; parse with a Zod object that names only the fields above. Measured live: 12 indexers = 57 KB (≈ 6.3 KB each decoded), and 2 of 12 carried non-empty credential-like `fields` (§7). The 2 MB default cap fits ~330 indexers, so raising it is headroom, not a requirement (§4.1 F3). |
| Blocked indexers | `GET /api/v1/indexerstatus` | `indexerId`, `disabledTill`, `mostRecentFailure`, `initialFailure` | **Returns only currently blocked providers** (`GetBlockedProviders()` = rows where `IsDisabled()`), not a row per indexer ([IndexerStatusController.cs](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/Prowlarr.Api.V1/Indexers/IndexerStatusController.cs), [ProviderStatusServiceBase.cs](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/NzbDrone.Core/ThingiProvider/Status/ProviderStatusServiceBase.cs)). So **"failing" = id present here**; disabled-by-user = `enable:false`. |
| Stats | `GET /api/v1/indexerstats?startDate={iso}&endDate={iso}` | `indexers[]`: `indexerId`, `indexerName`, `numberOfQueries`, `numberOfGrabs`, `numberOfFailedQueries`, `numberOfFailedGrabs`, `numberOfRssQueries`, `numberOfAuthQueries`, `averageResponseTime`, `averageGrabResponseTime` | **Defaults to all time**: `startDate ?? DateTime.MinValue`, `endDate ?? DateTime.Now` ([IndexerStatsController.cs](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/Prowlarr.Api.V1/Indexers/IndexerStatsController.cs)). Homepage's totals are therefore lifetime numbers. We always send `startDate` for 24h/7d/30d; `all` omits it. Aggregates the history table → cache 5 min. |
| Health | `GET /api/v1/health` | `[{ source, type: ok\|notice\|warning\|error, message, wikiUrl }]` | `message` is English text from Prowlarr; render as plain text, cap at 3 items and 200 chars. |
| (Not used) | `POST /api/v1/indexer/testall` | — | Fires real searches against every indexer and can get them rate-limited or blocked; Homarr exposes it, we do not. |

None of the Prowlarr endpoints used here is paged (plain arrays; `/history`, which is paged, is not used).

Subpaths: Prowlarr **does** support a *URL Base* (`urlBase` in
`/system/status`; wiki: "if you're using a reverse proxy, you need to add the
URL Base"
[wiki](https://wiki.servarr.com/prowlarr/settings)). The base URL a user enters
may legitimately be `https://host/prowlarr`. Per the sibling Servarr note, a request that
lacks the configured URL Base gets a **307** to `{urlBase}/api/...`, which our
same-origin-only redirect rule (F5) surfaces as `REDIRECTED` (message: include the
URL Base in the connection address).

### 2.6 URL building rule (both apps)

`new URL("/api/v1/indexer", "https://host/prowlarr")` **drops** `/prowlarr`.
Foundation must provide `joinUrl(base, "api/v1/indexer")` that normalises the
base to end with `/` and appends a *relative* path
(`new URL("api/v1/indexer", "https://host/prowlarr/")`). Unit-test it with and
without a path prefix and with a trailing slash.

---

## 3. Proposed widgets

Common to both: single connection per widget (`connectionId`, nullable,
default `null` so every schema still parses from `{}`); GET-only; compact
content decided by CSS container queries like the existing widgets
(`@[28rem]/widget:` in `youtube-widget.tsx`); size spec
`default 4×3`, `min 2×2`, `max 12×20` for both kinds.

### 3.1 `PROWLARR` — "Indexers"

**Metrics**

- Indexers: total, enabled, **failing** (blocked), user-disabled.
- Stats for a window: queries, grabs, failed queries, failed grabs, failure
  rate (`failedQueries / queries`), per-indexer queries/grabs/avg response ms.
- Health: count of `error`/`warning`, first 3 messages.
- Version in the footer line (from `/system/status`, cached 1 h).

**Config**

| Option | Type / default | Meaning |
| --- | --- | --- |
| `title` | optional string | shared |
| `connectionId` | `string \| null`, `null` | which Prowlarr connection |
| `indexerList` | `none \| attention \| all`, `all` | `attention` = failing + disabled only |
| `limit` | 1–20, 5 | rows in the list (existing `listLimitField`) |
| `showStats` | boolean, `true` | the queries/grabs block |
| `statsWindow` | `24h \| 7d \| 30d \| all`, `7d` | `startDate` for `/indexerstats` |
| `showHealth` | boolean, `true` | `/health` warnings |

**Rendering**

| Size | Content |
| --- | --- |
| **2×2** | Big `enabled/total`; red chip "N failing" (or green "All healthy"). One muted line "Q queries · G grabs (7d)" when `showStats`. No list. |
| **4×3 (default)** | Counter strip: Enabled/Total · Failing · Queries · Grabs · Failed queries. Below: indexer rows sorted **failing → disabled → healthy → name**: status dot, name, privacy glyph, "Q/G" for the window; failing rows show "blocked until {time}". "N more" line, then health line (red/amber) if present. |
| **≥ 6×4** | Adds protocol column, avg response ms, per-row failure rate, and up to 3 health messages. |

**States**

| State | Trigger | Tile |
| --- | --- | --- |
| Not configured | `connectionId === null` | `data: null` → hint "Choose a Prowlarr connection in the widget settings" |
| Connection missing/wrong kind | id not in workspace, or connection kind ≠ Prowlarr | error `CONNECTION_NOT_FOUND` / `CONNECTION_KIND_MISMATCH` |
| Unreachable | DNS/TCP failure, timeout | `UNREACHABLE` / `TIMEOUT` |
| Auth failed | 401/403 | `AUTH_FAILED` "Prowlarr rejected the API key" |
| Wrong URL | 404, HTML/non-JSON body, cross-origin redirect | `NOT_FOUND` / `BAD_RESPONSE` / `REDIRECTED` (hint: check URL base) |
| Empty | 0 indexers | "No indexers are configured in Prowlarr" (counts omitted) |
| Partial | `/indexerstats` or `/health` failed but `/indexer` + `/indexerstatus` OK | tile renders with the failed block `null` and a muted "stats unavailable" line; **not** an error card |

**Polling / cache.** Board poll stays 60 s (no per-widget interval). Server:
core (`/indexer` + `/indexerstatus` + `/health`) TTL **30 s**; stats TTL
**5 min** keyed by `window`; `/system/status` TTL 1 h; error TTL 30 s
(`UNREACHABLE`/`TIMEOUT`) and 60 s (`AUTH_FAILED`). Cache key always includes
`connectionId` **and the connection's `updatedAt`** so editing the key or URL
invalidates immediately.

**Not building:** "Test all indexers" action; indexer enable/disable toggles;
per-indexer history charts / `/history`; Prowlarr's SignalR live updates;
app-sync status (`/applications`); download-client view; aggregation across
several Prowlarr instances.

### 3.2 `SEERR` — "Media requests"

**Metrics**

- Counts from `/request/count`: pending, approved, processing, available,
  completed (when present), declined, total, movie, tv.
- Optional: open issues (`/issue/count`), total users (`/user?take=1`).
- Recent requests (list/grid): poster, title (+year), requester display name,
  relative time, a **combined badge**, 4K flag.

**Combined badge** (computed server-side; one function, unit-tested):

```
request.status 1                      → pending
request.status 3                      → declined
request.status 4                      → failed
media(4k?status4k:status) ∈ {6,7}     → removed
downloadStatus (downloadStatus4k if is4k) non-empty → downloading
media status 5                        → available
media status 4                        → partial
media status 3                        → processing
request.status 2/5 (otherwise)        → approved
anything unrecognised                 → unknown
```

**Config**

| Option | Type / default | Meaning |
| --- | --- | --- |
| `title`, `connectionId` | as above | |
| `counts` | array of `pending, approved, processing, available, completed, declined, total, movie, tv`; default `[pending, approved, processing, completed]`; may be empty | which count cells to show. If the server has no `completed` (Overseerr) the `completed` cell shows `available` instead |
| `showIssues` | boolean, `false` | open-issues cell |
| `showUserCount` | boolean, `false` | users cell |
| `showRequests` | boolean, `true` | the recent-requests block |
| `statusFilter` | `all \| pending \| unavailable \| approved \| processing \| available \| failed`, `all` | passed as `filter=` (no `declined` option: the API has none) |
| `sort` | `added \| modified`, `added` | |
| `limit` | 1–**10**, 5 | its own field (max 10, not the shared 20): each distinct title costs one upstream call |
| `showPosters` | boolean, `true` | |
| `showRequester` | boolean, `true` | |

**Rendering**

| Size | Content |
| --- | --- |
| **2×2** | Counts only: first selected count big (default *Pending*), next two as small "approved · processing". Request list hidden. |
| **4×3 (default)** | Count strip (2–4 cells) + list rows: 32 px poster, title (+year), requester · relative time, badge. 4K chip when `is4k`. Rows beyond the height are clipped like other list widgets, with an "N more" line from `requestsTotal`. |
| **≥ 6×4** | Poster grid (2:3 cards, container-query columns like `youtube-widget.tsx`) with badge overlay; counts in a side column. |

Rows link to `{publicUrl}/{movie|tv}/{tmdbId}` in a new tab (`rel="noopener
noreferrer"`) **only if** the connection has a public URL; otherwise rows are
plain text. Counts cell for `pending` links to `{publicUrl}/requests?filter=pending`.

**States**

| State | Tile |
| --- | --- |
| Not configured | `data: null` → "Choose a Seerr connection" |
| Connection missing / wrong kind / unreachable / timeout / auth failed (401, 403) / wrong URL (404, HTML, redirect) | same error codes as Prowlarr |
| Empty list | "No requests match this filter" (counts still shown) |
| Partial | `/request/count` OK but `/request` failed → counts shown, list replaced by "Requests unavailable" (and vice-versa) |
| Titles unresolved | row shows localized "Movie #{tmdbId}" / "Series #{tmdbId}", no poster; cache fill continues in the background so the next poll shows titles |

**Polling / cache.** Counts, issues, users, list: TTL **30 s**. Metadata
(`/movie|tv/{id}` → title, year, posterPath): TTL **24 h**, key
`connectionId:type:tmdbId` (the Seerr instance's TMDB language is part of the
connection, so a key per connection is correct), cap 500 entries. Error TTLs as
Prowlarr. A request list refresh costs ≈ 2 upstream calls steady-state
(`/request/count`, `/request`) + N title calls only for uncached titles.
**Time budget:** `resolveWidgetData` runs all widgets with `Promise.all`, so one
slow Seerr delays the *whole* board poll; metadata resolution gets a hard 6 s
budget (concurrency 4), unresolved rows fall back as above, and the whole
widget has an overall 10 s deadline.

**Images — safe handling (applies to Seerr; Prowlarr shows no images).**

1. Payload carries only `posterPath`, validated server-side against
   `^/[A-Za-z0-9_-]{10,64}\.(?:jpg|jpeg|png|webp)$`; anything else → `null`.
   No URL from Seerr ever reaches the browser.
2. The browser requests
   `GET /api/dashboards/widget-images/tmdb/{size}/{file}` — an Inspoter route,
   authenticated with `requireAuthWithWorkspaceHeader` from `@/lib/auth/dal`, as in `src/app/api/dashboards/[id]/data/route.ts`. `size` is
   an allowlist (`w92|w154|w185|w342`), `file` matches the regex above.
3. The route fetches `https://image.tmdb.org/t/p/{size}/{file}` from the
   **fixed host** (no user-controlled host/path ⇒ no SSRF surface), through the
   foundation's safe fetch in bytes mode, 5 s timeout, 1 MB cap, redirects not
   followed, and requires `Content-Type` `image/jpeg|png|webp`.
4. Response headers: the verified content-type, `X-Content-Type-Options:
   nosniff`, `Cache-Control: private, max-age=604800, immutable` (poster
   paths are content-addressed). In-memory LRU (≈ 200 entries / 20 MB) in front.
5. `<img loading="lazy" alt="" referrerPolicy="no-referrer" onError → neutral
   placeholder>` exactly like `Thumbnail` in
   [youtube-widget.tsx](../../../src/components/dashboards/widgets/youtube-widget.tsx).
6. Never hotlink Seerr's `/imageproxy` or avatar URLs; never render avatars
   (initials only). `showPosters: false` removes all image traffic.

Rationale for proxying instead of the repo's YouTube precedent (direct
`i.ytimg.com`): the browser may have no internet (LAN dashboards), TMDB would
learn every viewer's IP, and the route is ~80 lines on top of the safe fetch.
The client builds the URL in one function (`posterSrc(path, size)`), so the
transport can change without touching the widgets. A repo-wide search
(`img-src`, `Content-Security-Policy`, `remotePatterns`) found **no CSP and no
`next/image` remote config**, so there is no blocker either way.

**Not building:** approve/decline/delete/retry, creating requests, search,
discover/trending, issue lists, requester avatars, top-requesters leaderboard
(PII + avatars), per-user filters, multi-instance aggregation, a "recently
added" feed (`/media`) — `/media` is documented
([spec](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml))
and is a candidate for a later "recently available" tab, not v1.

---

## 4. Implementation plan

### 4.1 What this plan needs from the foundation

Express everything in these terms; if the foundation differs, adapt names, not
the requirements. **Hand-over copy of this list is in the shared notes folder.**

| # | Need | Why (specific) |
| --- | --- | --- |
| F1 | **Connection record + service**: `getConnection(workspaceId, id)` returning `{ id, kind, baseUrl, publicUrl \| null, updatedAt, secret: { apiKey } }`, always filtered by `workspaceId`; `listConnections(workspaceId, kind)` for the form. Kinds `PROWLARR`, `SEERR` registered. | Widget config stores only `connectionId`. Resolver must never accept an id from another workspace. |
| F2 | **Optional `publicUrl`** on a connection (browser-reachable address for links). | Fetch URL may be `http://seerr:5055`. |
| F3 | **`fetchJson` / `fetchBytes`** over the SSRF-aware dispatcher (`feed-fetch.ts` internals: guarded DNS lookup, manual redirects), with: caller headers (`X-Api-Key`), `timeoutMs`, **configurable `maxBytes`** (live `/indexer` is ≈ 6.3 KB per decoded indexer, so the 2 MB default holds ~330; allow 8 MB for headroom), `Accept: application/json`, `joinUrl` base-path preservation (§2.6), typed errors with the `code` set below (never quoting the response or the URL query), `status` on the error. | `fetchFeedText` is text-only, hard-codes `Accept` for RSS and 2 MB. |
| F4 | **Private-address policy independent of `DASHBOARD_FEEDS_BLOCK_PRIVATE`**: connections legitimately live on LAN/loopback/Docker; link-local + metadata ranges stay blocked. | If an operator sets the feeds flag, all arr widgets would break. |
| F5 | **Redirect rule for keyed requests**: follow ≤ 3 hops **same-origin only**; a cross-origin hop (e.g. http→https, auth proxy) ends in `REDIRECTED` instead of retrying without the key. | The existing helper silently drops caller headers on cross-origin hops, which yields confusing 401s. |
| F6 | **Generic TTL cache** `get(key, loader, { ttlMs, errorTtlMs })` with in-flight de-duplication, caching of *typed* errors (today `createFeedCache` caches only `FeedUnavailableError`), per-entry TTL, max entries. Optional `staleIfErrorMs`. | §3 TTLs; one slow upstream must not be hit by every viewer. |
| F7 | **Error codes** `NOT_CONFIGURED, CONNECTION_NOT_FOUND, CONNECTION_KIND_MISMATCH, UNREACHABLE, TIMEOUT, AUTH_FAILED, NOT_FOUND, BAD_RESPONSE, REDIRECTED, UPSTREAM_ERROR` and `WidgetError` extended to `{ error: string; code?: AppWidgetErrorCode }`; `DashboardWidgetError` renders `t("appWidgets.errors.<code>")` when `code` is set. | Today `DashboardWidgetError` prints the raw `error` string (English or an internal code like `RSS_CONFIG_INVALID`). |
| F8 | **Connection test hook** per kind (`testConnection(connection)`), which I implement: Seerr → `GET /auth/me`; Prowlarr → `GET /system/status`. | `/status` on Seerr does not validate the key. |
| F9 | **Connection picker** in the widget form: `WidgetTargets.connections: { id, name, kind }[]` and a `ConnectionSelect` component. | `widget-config-fields.tsx` currently has only `TargetSelect` over `WidgetTargets`. |
| F10 | **Ownership of cross-session files**: who adds `PROWLARR`/`SEERR` to `enum DashboardWidgetKind` in `prisma/schema.prisma` + the `ALTER TYPE … ADD VALUE` migration (pattern: `20261015120000_dashboard_feed_widgets`), and the exhaustive `Record<DashboardWidgetKind, …>` entries in `widget-kinds.ts`, `widget-catalog.ts`, `widget-config-fields.tsx`, `dashboard-widget-data.ts`, `widget-body.tsx`, `WIDGET_CONFIG_SCHEMAS`. **Recommendation:** foundation adds all kinds and stub cases in **one** migration + commit ("pre-wired slots"); each app session then replaces only its stub. | Eight sessions editing the same switch statements and one enum will conflict. TypeScript will refuse to compile until every map has an entry. |

### 4.2 Files to create

| File | Content |
| --- | --- |
| `src/lib/dashboards/apps/prowlarr-schema.ts` | Lenient Zod schemas for `/indexer`, `/indexerstatus`, `/indexerstats`, `/health`, `/system/status` (whitelist; unknown keys stripped; optional fields where §2.5 says so). |
| `src/lib/dashboards/apps/prowlarr.ts` | `getProwlarrSnapshot(connection, config)`; mapper; sorting; window → `startDate`. |
| `src/lib/dashboards/apps/seerr-schema.ts` | Zod schemas: `request/count`, `request` page, movie/tv details (title/name, posterPath, dates), `issue/count`, `user` page (only `pageInfo.results`). |
| `src/lib/dashboards/apps/seerr.ts` | `getSeerrSnapshot(connection, config)`, `deriveBadge()`, `mapRequest()`. |
| `src/lib/dashboards/apps/seerr-media-meta.ts` | `resolveMediaMeta(connection, items, { budgetMs, concurrency })` over the foundation cache, 24 h TTL, bounded concurrency. |
| `src/app/api/dashboards/widget-images/tmdb/[size]/[file]/route.ts` | Image route (§3.2 "Images"). |
| `src/components/dashboards/widgets/prowlarr-widget.tsx` | Tile (client component). |
| `src/components/dashboards/widgets/seerr-widget.tsx`, `seerr-poster.tsx` | Tile + `Poster` (fallback-on-error pattern from `youtube-widget.tsx`). |
| `tests/unit/dashboards/prowlarr.test.ts`, `seerr.test.ts`, `seerr-badge.test.ts`, `seerr-image-route.test.ts` (+ new cases in the existing `tests/unit/validation/dashboards.test.ts`) | §5. |
| `tests/unit/dashboards/fixtures/prowlarr/*.json`, `…/seerr/*.json` | Recorded-shape fixtures (§5.2). |

### 4.3 Files to change

| File | Change |
| --- | --- |
| `src/lib/dashboards/widget-kinds.ts` | `PROWLARR`, `SEERR` specs (`default 4×3, min 2×2, max 12×GRID_MAX_WIDGET_ROWS, needsServerData: true`) and `WIDGET_KIND_ORDER` entries (after `YOUTUBE`, or grouped with the other app kinds). *(foundation slot)* |
| `src/components/dashboards/widget-catalog.ts` | `ICONS`: `PROWLARR: "ri-search-eye-line"`, `SEERR: "ri-film-line"` (confirm both exist in the Remix set used by `Icon`). No `WIDGET_SECTION_HREF` entry (no internal section). |
| `src/lib/dashboards/widget-payloads.ts` | Types in §4.4 and two `WidgetPayload` members. |
| `src/lib/validation/dashboards.ts` | Schemas in §4.5, `WIDGET_CONFIG_SCHEMAS`, `ProwlarrConfig`, `SeerrConfig`; new `VALIDATION_MESSAGES.dashboard.*` keys only if a new refinement needs one (the existing `limitOutOfRange` covers limits). |
| `src/lib/services/dashboard-widget-data.ts` | Two `case`s: parse config → `connectionId === null` → `{ kind, data: null }` → load connection (workspace-scoped) → call `getProwlarrSnapshot` / `getSeerrSnapshot` → map `AppWidgetError` to `{ error, code }`. Keep the per-widget try/catch isolation. |
| `src/components/dashboards/widgets/widget-body.tsx` | Two `case`s in the `switch`. |
| `src/components/dashboards/widget-config-fields.tsx` | Two forms (connection select, `NativeSelect`s, `Checkbox`es, `LimitField` with `max` prop — the shared field hard-codes `max={20}`; Seerr needs 10, so add an optional `max` prop). |
| `src/lib/services/dashboard-widget-targets.ts` | Connections list (foundation). |
| `src/messages/en|ru|lv/dashboards.json` | §4.7. |
| `src/lib/services/dashboards.ts` — `addWidget` and `updateWidgetConfig` (both already call `parseWidgetConfig`) | After parsing, if `config.connectionId` is set, verify it belongs to the workspace and has the matching kind; reject otherwise (validation error), so a stale or foreign id cannot be stored. Resolver still re-checks. |

### 4.4 Payload types (`widget-payloads.ts`)

```ts
// --- App widgets (Prowlarr, Seerr) -----------------------------------------

export type AppWidgetErrorCode =
  | "NOT_CONFIGURED" | "CONNECTION_NOT_FOUND" | "CONNECTION_KIND_MISMATCH"
  | "UNREACHABLE" | "TIMEOUT" | "AUTH_FAILED" | "NOT_FOUND"
  | "BAD_RESPONSE" | "REDIRECTED" | "UPSTREAM_ERROR";

// WidgetError (foundation) becomes: { error: string; code?: AppWidgetErrorCode }

export type ProwlarrIndexerState = "healthy" | "failing" | "disabled";

export interface ProwlarrIndexerTile {
  id: number;
  name: string;
  state: ProwlarrIndexerState;
  protocol: "torrent" | "usenet" | "unknown";
  privacy: "public" | "semiPrivate" | "private";
  /** ISO. Set when `state === "failing"` (blocked until). */
  disabledUntil: string | null;
  /** ISO of the latest failure, when blocked. */
  lastFailureAt: string | null;
  /** Window stats; null when stats are off/unavailable or the indexer has none. */
  queries: number | null;
  grabs: number | null;
  failedQueries: number | null;
  failedGrabs: number | null;
  avgResponseMs: number | null;
}

export interface ProwlarrStatsTotals {
  window: "24h" | "7d" | "30d" | "all";
  queries: number;
  grabs: number;
  failedQueries: number;
  failedGrabs: number;
}

export interface ProwlarrHealthItem {
  level: "notice" | "warning" | "error";
  source: string | null;   // <= 60 chars
  message: string;         // <= 200 chars, plain text
}

export interface ProwlarrSnapshot {
  version: string | null;
  counts: { total: number; enabled: number; disabled: number; failing: number };
  /** null: stats switched off, or the stats call failed (partial). */
  stats: ProwlarrStatsTotals | null;
  /** null: health switched off, or the call failed. */
  health: { errors: number; warnings: number; items: ProwlarrHealthItem[] } | null;
  /** Already filtered by indexerList, sorted failing -> disabled -> healthy -> name, sliced to limit. */
  indexers: ProwlarrIndexerTile[];
  /** Number of indexers matching the filter before the slice (for "and N more"). */
  indexersTotal: number;
  /** http(s) public URL for the title link, or null. */
  appUrl: string | null;
  fetchedAt: string; // ISO
}

export type SeerrBadge =
  | "pending" | "declined" | "failed" | "downloading" | "processing"
  | "partial" | "available" | "approved" | "removed" | "unknown";

export interface SeerrCounts {
  total: number; movie: number; tv: number;
  pending: number; approved: number; declined: number;
  processing: number; available: number;
  /** null on Overseerr (no such field). */
  completed: number | null;
}

export interface SeerrRequestTile {
  id: number;
  mediaType: "movie" | "tv";
  tmdbId: number;
  /** null while the title lookup is unresolved. */
  title: string | null;
  year: number | null;
  /** TMDB-relative, validated; the browser loads it through posterSrc(). */
  posterPath: string | null;
  requester: string | null;
  requestedAt: string; // ISO
  is4k: boolean;
  badge: SeerrBadge;
  /** http(s) link into Seerr, or null when the connection has no public URL. */
  href: string | null;
}

export interface SeerrSnapshot {
  /** null: counts block off, or its call failed. */
  counts: SeerrCounts | null;
  issues: { open: number; total: number } | null;
  userCount: number | null;
  /** null: list off, or its call failed (partial). */
  requests: SeerrRequestTile[] | null;
  requestsTotal: number | null; // pageInfo.results
  appUrl: string | null;
  fetchedAt: string;
}

// WidgetPayload gains:
//   | { kind: "PROWLARR"; data: ProwlarrSnapshot | null }   // null = not configured
//   | { kind: "SEERR"; data: SeerrSnapshot | null }
```

Rules: no `Date` objects (the payload crosses `JSON.stringify` on the poll
path); no raw upstream objects; the snapshot builder constructs each tile
field by field (same discipline as `rss.ts`).

### 4.5 Zod config schemas (`validation/dashboards.ts`)

```ts
const connectionIdField = z.string().min(1).nullable().default(null);

export const PROWLARR_STATS_WINDOWS = ["24h", "7d", "30d", "all"] as const;
export const PROWLARR_INDEXER_LISTS = ["none", "attention", "all"] as const;

const prowlarrConfigSchema = z.object({
  title: titleField,
  connectionId: connectionIdField,
  indexerList: z.enum(PROWLARR_INDEXER_LISTS).default("all"),
  limit: listLimitField,
  showStats: z.boolean().default(true),
  statsWindow: z.enum(PROWLARR_STATS_WINDOWS).default("7d"),
  showHealth: z.boolean().default(true),
});

export const SEERR_COUNT_FIELDS = [
  "pending", "approved", "processing", "available", "completed",
  "declined", "total", "movie", "tv",
] as const;
export const SEERR_REQUEST_FILTERS = [
  "all", "pending", "unavailable", "approved", "processing", "available", "failed",
] as const;

const SEERR_REQUEST_LIMIT_MAX = 10;
const seerrRequestLimitField = z
  .number().int()
  .min(LIST_LIMIT_MIN, { error: () => VALIDATION_MESSAGES.dashboard.limitOutOfRange })
  .max(SEERR_REQUEST_LIMIT_MAX, { error: () => VALIDATION_MESSAGES.dashboard.limitOutOfRange })
  .default(5);

const seerrConfigSchema = z.object({
  title: titleField,
  connectionId: connectionIdField,
  counts: z.array(z.enum(SEERR_COUNT_FIELDS)).max(SEERR_COUNT_FIELDS.length)
    .default(["pending", "approved", "processing", "completed"]),
  showIssues: z.boolean().default(false),
  showUserCount: z.boolean().default(false),
  showRequests: z.boolean().default(true),
  statusFilter: z.enum(SEERR_REQUEST_FILTERS).default("all"),
  sort: z.enum(["added", "modified"]).default("added"),
  limit: seerrRequestLimitField,
  showPosters: z.boolean().default(true),
  showRequester: z.boolean().default(true),
});
```

`connectionId` is a pure shape check (like `mail.accountId`); existence and
kind are verified in the service on save and in the resolver on read. The
secret is never part of any config schema.

### 4.6 Client function signatures

```ts
// src/lib/dashboards/apps/prowlarr.ts
export function getProwlarrSnapshot(
  connection: AppConnection,            // foundation type: baseUrl, publicUrl, updatedAt, secret.apiKey
  config: ProwlarrConfig,
  now?: Date,                           // injected so tests pin the stats window
): Promise<ProwlarrSnapshot>;
export function testProwlarrConnection(connection: AppConnection): Promise<{ version: string | null }>;
export function clearProwlarrCache(): void;               // tests only
export function windowStart(window: ProwlarrStatsTotals["window"], now: Date): Date | null;

// src/lib/dashboards/apps/seerr.ts
export function getSeerrSnapshot(
  connection: AppConnection,
  config: SeerrConfig,
  now?: Date,
): Promise<SeerrSnapshot>;
export function testSeerrConnection(connection: AppConnection): Promise<{ userId: number }>;
export function deriveBadge(request: RawSeerrRequest): SeerrBadge;
export function clearSeerrCache(): void;

// src/lib/dashboards/apps/seerr-media-meta.ts
export function resolveMediaMeta(
  connection: AppConnection,
  items: ReadonlyArray<{ type: "movie" | "tv"; tmdbId: number }>,
  options?: { budgetMs?: number; concurrency?: number },   // 6000 / 4
): Promise<Map<string, { title: string; year: number | null; posterPath: string | null }>>;
// key = `${type}:${tmdbId}`; missing key = unresolved

// src/components/dashboards/widgets/seerr-poster.tsx
export function posterSrc(posterPath: string, size?: "w92" | "w154" | "w185" | "w342"): string;
// -> `/api/dashboards/widget-images/tmdb/${size}/${file}` (path prefix honours the locale-free API route)
```

Internal call plan, Prowlarr (`Promise.allSettled`): mandatory
`/indexer` + `/indexerstatus` (either failing ⇒ whole widget error with the
mapped code); optional `/indexerstats?startDate=` (if `showStats`) and
`/health` (if `showHealth`) ⇒ `null` block on failure. Seerr: mandatory block =
whichever of counts/list is enabled and **at least one** must succeed; if both
fail ⇒ error. All calls: `GET`, header `X-Api-Key`, `Accept: application/json`.

### 4.7 i18n keys (inside the `dashboards` namespace; English is the base)

`pnpm lint` rejects non-English text in `src/`, and
`tests/unit/i18n/message-parity.test.ts` requires identical key sets in
`en`, `ru`, `lv`. Plural messages use ICU like the existing `rss.moreCount`.

| Key | en | ru | lv |
| --- | --- | --- | --- |
| `kinds.PROWLARR.title` | Prowlarr indexers | Индексаторы Prowlarr | Prowlarr indeksētāji |
| `kinds.PROWLARR.description` | Indexer health, failing indexers and search/grab statistics from Prowlarr. | Состояние индексаторов, сбои и статистика поисков и захватов из Prowlarr. | Indeksētāju stāvoklis, kļūmes un meklēšanas/sagrābšanas statistika no Prowlarr. |
| `kinds.SEERR.title` | Media requests | Запросы медиа | Multivides pieprasījumi |
| `kinds.SEERR.description` | Request counts and recent requests from Seerr (or Overseerr/Jellyseerr). | Счётчики и последние запросы из Seerr (или Overseerr/Jellyseerr). | Pieprasījumu skaits un jaunākie pieprasījumi no Seerr (vai Overseerr/Jellyseerr). |
| `appWidgets.connectionLabel` | Connection | Подключение | Savienojums |
| `appWidgets.connectionPlaceholder` | Choose a connection | Выберите подключение | Izvēlieties savienojumu |
| `appWidgets.notConfigured` | Choose a connection in the widget settings. | Выберите подключение в настройках виджета. | Izvēlieties savienojumu logrīka iestatījumos. |
| `appWidgets.errors.CONNECTION_NOT_FOUND` | The connection was removed. Choose another one. | Подключение удалено. Выберите другое. | Savienojums ir dzēsts. Izvēlieties citu. |
| `appWidgets.errors.CONNECTION_KIND_MISMATCH` | This connection belongs to a different app. | Подключение относится к другому приложению. | Šis savienojums pieder citai lietotnei. |
| `appWidgets.errors.UNREACHABLE` | The server could not be reached. | Сервер недоступен. | Serveris nav sasniedzams. |
| `appWidgets.errors.TIMEOUT` | The server did not answer in time. | Сервер не ответил вовремя. | Serveris laikā neatbildēja. |
| `appWidgets.errors.AUTH_FAILED` | The API key was rejected. Update the connection. | API-ключ отклонён. Обновите подключение. | API atslēga noraidīta. Atjauniniet savienojumu. |
| `appWidgets.errors.NOT_FOUND` | The API was not found. Check the address and URL base. | API не найден. Проверьте адрес и базовый путь. | API nav atrasts. Pārbaudiet adresi un bāzes ceļu. |
| `appWidgets.errors.BAD_RESPONSE` | The server answered with unexpected data. | Сервер вернул неожиданные данные. | Serveris atgrieza negaidītus datus. |
| `appWidgets.errors.REDIRECTED` | The server redirected elsewhere. Check the address (http/https, login proxy). | Сервер перенаправил запрос. Проверьте адрес (http/https, прокси с входом). | Serveris pārsūtīja pieprasījumu citur. Pārbaudiet adresi (http/https, pieteikšanās starpniekserveris). |
| `appWidgets.errors.UPSTREAM_ERROR` | The server reported an error. | Сервер сообщил об ошибке. | Serveris ziņoja par kļūdu. |
| `prowlarr.enabledOfTotal` | {enabled} of {total} enabled | Включено {enabled} из {total} | Iespējoti {enabled} no {total} |
| `prowlarr.failing` | {count, plural, one {# failing} other {# failing}} | {count, plural, one {# сбой} few {# сбоя} many {# сбоев} other {# сбоя}} | {count, plural, zero {# kļūmju} one {# kļūme} other {# kļūmes}} |
| `prowlarr.allHealthy` | All indexers healthy | Все индексаторы работают | Visi indeksētāji darbojas |
| `prowlarr.queries` | Queries | Поиски | Meklējumi |
| `prowlarr.grabs` | Grabs | Захваты | Sagrābšanas |
| `prowlarr.failedQueries` | Failed queries | Неудачные поиски | Neveiksmīgi meklējumi |
| `prowlarr.failedGrabs` | Failed grabs | Неудачные захваты | Neveiksmīgas sagrābšanas |
| `prowlarr.window.24h` / `7d` / `30d` / `all` | Last 24 hours / Last 7 days / Last 30 days / All time | За 24 часа / За 7 дней / За 30 дней / За всё время | Pēdējās 24 stundas / Pēdējās 7 dienas / Pēdējās 30 dienas / Visu laiku |
| `prowlarr.state.healthy` / `failing` / `disabled` | Healthy / Failing / Disabled | Работает / Сбой / Отключён | Darbojas / Kļūme / Atspējots |
| `prowlarr.blockedUntil` | Blocked until {time} | Заблокирован до {time} | Bloķēts līdz {time} |
| `prowlarr.statsUnavailable` | Statistics unavailable | Статистика недоступна | Statistika nav pieejama |
| `prowlarr.healthIssues` | {count, plural, one {# health issue} other {# health issues}} | {count, plural, one {# проблема} few {# проблемы} many {# проблем} other {# проблемы}} | {count, plural, one {# problēma} other {# problēmas}} |
| `prowlarr.empty` | No indexers are configured in Prowlarr. | В Prowlarr не настроены индексаторы. | Prowlarr nav konfigurēts neviens indeksētājs. |
| `prowlarr.moreCount` | {count, plural, one {and # more} other {and # more}} | {count, plural, one {и ещё #} few {и ещё #} many {и ещё #} other {и ещё #}} | {count, plural, one {un vēl #} other {un vēl #}} |
| `prowlarr.openApp` | Open Prowlarr | Открыть Prowlarr | Atvērt Prowlarr |
| `prowlarr.indexerListLabel` / `statsWindowLabel` / `showStatsLabel` / `showHealthLabel` | Indexer list / Statistics period / Show search statistics / Show health warnings | Список индексаторов / Период статистики / Показывать статистику поисков / Показывать предупреждения | Indeksētāju saraksts / Statistikas periods / Rādīt meklēšanas statistiku / Rādīt brīdinājumus |
| `prowlarr.indexerList.none` / `attention` / `all` | Hide / Only failing and disabled / All | Скрыть / Только сбойные и отключённые / Все | Paslēpt / Tikai kļūmes un atspējotie / Visi |
| `seerr.count.<field>` (`pending`, `approved`, `processing`, `available`, `completed`, `declined`, `total`, `movie`, `tv`) | Pending / Approved / Processing / Available / Completed / Declined / Total / Movies / Series | Ожидают / Одобрено / В обработке / Доступно / Завершено / Отклонено / Всего / Фильмы / Сериалы | Gaida / Apstiprināti / Apstrādē / Pieejami / Pabeigti / Noraidīti / Kopā / Filmas / Seriāli |
| `seerr.issuesOpen` / `seerr.users` | Open issues / Users | Открытые проблемы / Пользователи | Atvērtās problēmas / Lietotāji |
| `seerr.badge.<badge>` (`pending`, `declined`, `failed`, `downloading`, `processing`, `partial`, `available`, `approved`, `removed`, `unknown`) | Pending / Declined / Failed / Downloading / Processing / Partly available / Available / Approved / Removed / Unknown | Ожидает / Отклонён / Ошибка / Загружается / В обработке / Частично доступен / Доступен / Одобрен / Удалён / Неизвестно | Gaida / Noraidīts / Kļūda / Lejupielādē / Apstrādē / Daļēji pieejams / Pieejams / Apstiprināts / Noņemts / Nezināms |
| `seerr.is4k` | 4K | 4K | 4K |
| `seerr.requestedBy` | by {name} | от {name} | no {name} |
| `seerr.untitledMovie` / `untitledSeries` | Movie #{id} / Series #{id} | Фильм №{id} / Сериал №{id} | Filma Nr. {id} / Seriāls Nr. {id} |
| `seerr.empty` | No requests match this filter. | Нет запросов, подходящих под фильтр. | Nav pieprasījumu, kas atbilst filtram. |
| `seerr.requestsUnavailable` / `seerr.countsUnavailable` | Requests unavailable / Counts unavailable | Запросы недоступны / Счётчики недоступны | Pieprasījumi nav pieejami / Skaitītāji nav pieejami |
| `seerr.moreCount` | {count, plural, one {and # more} other {and # more}} | {count, plural, one {и ещё #} few {и ещё #} many {и ещё #} other {и ещё #}} | {count, plural, one {un vēl #} other {un vēl #}} |
| `seerr.openApp` | Open Seerr | Открыть Seerr | Atvērt Seerr |
| form labels: `seerr.countsLabel`, `showIssuesLabel`, `showUserCountLabel`, `showRequestsLabel`, `statusFilterLabel`, `sortLabel`, `showPostersLabel`, `showRequesterLabel`, `limitHint` | Counts to show / Show open issues / Show user count / Show recent requests / Status filter / Sort by / Show posters / Show who requested / Up to 10 requests; each new title costs one request to Seerr. | Какие счётчики показывать / Показывать открытые проблемы / Показывать число пользователей / Показывать последние запросы / Фильтр по статусу / Сортировка / Показывать постеры / Показывать автора запроса / До 10 запросов; каждое новое название — один запрос к Seerr. | Kādus skaitītājus rādīt / Rādīt atvērtās problēmas / Rādīt lietotāju skaitu / Rādīt jaunākos pieprasījumus / Statusa filtrs / Kārtot pēc / Rādīt plakātus / Rādīt pieprasītāju / Līdz 10 pieprasījumiem; katrs jauns nosaukums ir viens pieprasījums Seerr. |
| `seerr.filter.<f>` (`all`, `pending`, `unavailable`, `approved`, `processing`, `available`, `failed`) | All / Pending / Not yet available / Approved / Processing / Available / Failed | Все / Ожидают / Ещё недоступны / Одобрены / В обработке / Доступны / С ошибкой | Visi / Gaida / Vēl nav pieejami / Apstiprināti / Apstrādē / Pieejami / Neveiksmīgi |
| `seerr.sort.added` / `modified` | Date requested / Last changed | Дата запроса / Последнее изменение | Pieprasījuma datums / Pēdējās izmaiņas |
| `seerr.adminKeyNotice` | The Seerr API key is an administrator key: everyone who can view this dashboard will see all users' requests. | Ключ API Seerr — ключ администратора: все, кто видит этот дашборд, увидят запросы всех пользователей. | Seerr API atslēga ir administratora atslēga: ikviens, kas redz šo paneli, redzēs visu lietotāju pieprasījumus. |

(The Latvian plural categories above follow CLDR `zero/one/other`; the
`message-parity` test checks keys, not plural arms, so review these once with a
native speaker. Strings go into `src/messages/lv/dashboards.json` — the
`check-base-language` script only scans `src/` outside the message files.)

---

## 5. Test plan

All new tests are **pure unit tests under `tests/unit/`**: no DB, `fetch`
stubbed with `vi.stubGlobal("fetch", …)` exactly like
[`tests/unit/dashboards/rss.test.ts`](../../../tests/unit/dashboards/rss.test.ts),
clock pinned with `vi.useFakeTimers({ toFake: ["Date"] })`, caches cleared in
`beforeEach/afterEach` via `clearProwlarrCache()` / `clearSeerrCache()` and the
foundation's cache reset. The foundation's guarded `fetch` must be exercised
through the same stub (its `dispatcher` option is ignored by the mock).

### 5.1 Unit tests

**`prowlarr.test.ts`**

1. Maps `/indexer` + `/indexerstatus` to counts: 5 indexers, 1 disabled
   (`enable:false`), 1 blocked → `total 5, enabled 4, disabled 1, failing 1`.
2. State precedence: an indexer that is both `enable:false` and in
   `/indexerstatus` is `disabled`, not `failing`.
3. **No credentials leak:** fixture `indexer.json` includes `fields:[{name:"apikey",value:"SECRET"}]`, `capabilities`, `presets`; assert
   `JSON.stringify(snapshot)` contains neither `SECRET` nor the key `fields`,
   and every tile has exactly the allowed keys (mirrors the RSS "does not carry
   raw entries" test).
4. Sorting failing → disabled → healthy → name; `indexerList: "attention"`
   filters; `limit` slices; `indexersTotal` is the pre-slice count.
5. Stats: totals are sums of per-indexer numbers; per-indexer values attached
   by `indexerId`; `windowStart("7d", now)` = `now − 7 d`; request URL
   contains `startDate=…`; `"all"` omits it.
6. Request shape: header `X-Api-Key` is set, **URL contains no `apikey`**, path
   is `/api/v1/…`; with base `https://h/prowlarr` the URL is
   `https://h/prowlarr/api/v1/indexer` (and with a trailing slash).
7. Partial failure: `/indexerstats` → 500 ⇒ `stats: null`, rest intact;
   `/health` → 500 ⇒ `health: null`; `/indexer` → 500 ⇒ throws `UPSTREAM_ERROR`.
8. Error mapping: 401 and 403 → `AUTH_FAILED`; 404 → `NOT_FOUND`; HTML body with
   200 → `BAD_RESPONSE`; fetch rejecting with `TimeoutError` → `TIMEOUT`;
   network error → `UNREACHABLE`; 302 to another origin → `REDIRECTED`.
9. Health: `type` mapped, messages truncated to 200 chars, at most 3 items,
   `ok` entries ignored.
10. Cache: two calls within 30 s hit upstream once (in-flight de-dup: two
    concurrent calls ⇒ one fetch each endpoint); advancing 31 s refetches;
    stats cache outlives core (5 min); changing `connection.updatedAt`
    bypasses the cache; a different `connectionId` does not share entries;
    errors cached for 30 s (`AUTH_FAILED` 60 s).
11. Unknown extra JSON keys and a missing optional field (`disabledTill: null`,
    `indexerUrls: []`) do not throw.

**`seerr.test.ts`**

1. Counts mapped; Overseerr-shaped response without `completed` ⇒
   `completed: null`.
2. Request list: `/request?take=5&skip=0&sort=added&filter=all` (no `sortDirection`/`mediaType`)
   built from config (assert on the stubbed URL); `statusFilter: "pending"` ⇒
   `filter=pending`.
3. N+1: 3 requests, 2 distinct `tmdbId`s ⇒ exactly 2 metadata calls
   (`/movie/{id}`, `/tv/{id}` by `type`); second snapshot within 24 h ⇒ 0.
4. Title fallback: metadata call 500 ⇒ `title: null`, `posterPath: null`, the
   rest of the row intact, no throw; budget exceeded (fake timers) ⇒ unresolved
   rows and the in-flight lookup still fills the cache for the next call.
5. Concurrency cap: with 10 distinct titles and `concurrency 4`, no more than
   4 metadata requests are in flight (counted in the stub).
6. **PII hygiene:** fixture requests include `requestedBy.email`,
   `plexToken`, `jellyfinAuthToken`, `avatar`; assert none appear in
   `JSON.stringify(snapshot)`; `requester` is `displayName` only, `null` when
   absent.
7. Poster path validation: `/ok123456789.jpg` kept; `https://evil/x.jpg`,
   `//evil/x.jpg`, `/../x.jpg`, `/a.svg`, `javascript:` ⇒ `null`.
8. `href`: built from `publicUrl` (`/movie/{tmdbId}` / `/tv/{tmdbId}`); `null`
   when no `publicUrl`; a `javascript:`/`ftp:` public URL ⇒ `null`; connection
   fetch URL is **never** used for links.
9. Request-shape: header `X-Api-Key`, no `X-API-User`, **only GET**, and every
   requested path ∈ an allowlist (`/auth/me`, `/request`, `/request/count`,
   `/movie/*`, `/tv/*`, `/issue/count`, `/user`) — a guard against someone
   adding approve/decline later without noticing.
10. Error mapping identical to Prowlarr (403 ⇒ `AUTH_FAILED`); a `/movie|tv/{id}` lookup failing with any status (live: unknown id ⇒ 500) leaves `title: null` and does not fail the widget; metadata cache is keyed `(type, id)`.
11. Partial: `/request` fails, counts OK ⇒ `requests: null`; both fail ⇒ throws.
12. `showUserCount` ⇒ `/user?take=1`, value = `pageInfo.results`, no user objects retained.

**`seerr-badge.test.ts`** (table test): request 1 → pending; 3 → declined; 4 →
failed; 2 + media 5 → available; 2 + media 4 → partial; 2 + media 3 →
processing; 2 + non-empty `downloadStatus` → downloading; 5 + media 5 →
available; `is4k` uses `status4k`; media 6 and 7 → removed; media 99 / missing
fields → unknown.

**`seerr-image-route.test.ts`**: allowed size/file ⇒ 200 with upstream bytes,
`nosniff`, long `Cache-Control`; `size=w9999`, `file=../x`, `file=a.svg`,
`file` with `%2f` ⇒ 400; upstream `text/html` ⇒ 502; upstream > 1 MB ⇒ 502;
upstream 404 ⇒ 404; the stubbed fetch is only ever called with host
`image.tmdb.org`; unauthenticated request ⇒ same 401 as other dashboard routes
(model it on `tests/unit/api/bookmarks-favicon-suggest.test.ts` and `mail-original.test.ts`); second request served from
the LRU (1 upstream call).

**config cases (extend the existing `tests/unit/validation/dashboards.test.ts`)**: `parseWidgetConfig("PROWLARR", {})` and
`("SEERR", {})` succeed with documented defaults (`connectionId === null`);
`limit: 11` fails for SEERR, `limit: 20` passes for PROWLARR; unknown enum
values rejected; unknown keys stripped; a stored `secret`/`apiKey` key in
config is stripped (never persisted); `parseWidgetConfigOrDefaults` falls back
to defaults for garbage.

**Resolver wiring** (extend the existing dashboards service tests if any, else
new `app-widget-resolve.test.ts` with the connection service mocked):
`connectionId: null` ⇒ `{kind, data:null}`; unknown id ⇒ `{error, code:"CONNECTION_NOT_FOUND"}`;
connection of the other kind ⇒ `CONNECTION_KIND_MISMATCH`; a connection from
**another workspace** is not returned by the (mocked) workspace-scoped lookup ⇒
`CONNECTION_NOT_FOUND`; one failing widget does not stop the others.

**Component tests** (only if the repo already has jsdom component tests for
widgets — match what exists): both widgets render `data: null` hint, an error
code, the empty state, and the 2×2 variant (container-query classes asserted by
class name, not layout).

### 5.2 Fixtures (`tests/unit/dashboards/fixtures/`)

Shapes taken from the OpenAPI specs; values are invented.

```jsonc
// prowlarr/indexer.json  — note the secret-bearing `fields`
[{ "id": 1, "name": "ExampleTracker", "enable": true, "protocol": "torrent",
   "privacy": "private", "priority": 25, "indexerUrls": ["https://tracker.example/"],
   "fields": [{ "name": "apikey", "value": "SECRET-DO-NOT-LEAK" }],
   "capabilities": { "categories": [] }, "presets": [], "tags": [],
   "added": "2024-01-01T00:00:00Z" }]
// prowlarr/indexerstatus.json — only blocked rows
[{ "id": 7, "indexerId": 3, "disabledTill": "2026-12-11T12:30:00Z",
   "mostRecentFailure": "2026-12-11T11:00:00Z", "initialFailure": "2026-12-11T09:00:00Z" }]
// prowlarr/indexerstats.json
{ "id": 0, "indexers": [{ "indexerId": 1, "indexerName": "ExampleTracker",
   "numberOfQueries": 120, "numberOfGrabs": 9, "numberOfFailedQueries": 4,
   "numberOfFailedGrabs": 1, "averageResponseTime": 640 }] }
// prowlarr/health.json
[{ "id": 1, "source": "IndexerStatusCheck", "type": "warning",
   "message": "Indexers unavailable due to failures: ExampleTracker", "wikiUrl": "https://wiki.servarr.com/prowlarr/system#indexers-are-unavailable-due-to-failures" }]
// seerr/request-count.json (Seerr) and request-count-overseerr.json (no `completed`)
{ "total": 40, "movie": 25, "tv": 15, "pending": 3, "approved": 12, "declined": 2,
  "processing": 4, "available": 8, "completed": 20 }
// seerr/request-page.json
{ "pageInfo": { "page": 1, "pages": 4, "pageSize": 10, "results": 38 },
  "results": [{ "id": 101, "status": 1, "type": "movie", "is4k": false,
    "createdAt": "2026-12-10T20:00:00.000Z", "updatedAt": "2026-12-10T20:00:00.000Z",
    "media": { "tmdbId": 603, "mediaType": "movie", "status": 2, "status4k": 1, "downloadStatus": [] },
    "requestedBy": { "id": 4, "displayName": "alex", "email": "alex@example.com",
                     "avatar": "/avatarproxy/4", "plexToken": "SECRET" } }] }
// seerr/movie-603.json / tv-1399.json
{ "id": 603, "title": "The Matrix", "posterPath": "/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg", "releaseDate": "1999-03-30" }
{ "id": 1399, "name": "Game of Thrones", "posterPath": "/1XS1oqL89opfnbLl8WnZY1O1uJx.jpg", "firstAirDate": "2011-04-17" }
```

### 5.3 Verification beyond unit tests (not CI-blocking)

Wrong-key behaviour and the response shapes were already exercised read-only on the owner's instances (§7); the other items still need doing. A manual smoke checklist for the PR description: real Seerr 3.x and Prowlarr
3.x in Docker, create a connection with a wrong key (expect `AUTH_FAILED`),
stop the container (expect `UNREACHABLE` then recovery within ~2 min), a
Prowlarr behind `/prowlarr` URL base, a Seerr behind an auth proxy (expect
`REDIRECTED`/`BAD_RESPONSE`), 2×2 / 4×3 / 8×5 tile screenshots in en/ru/lv,
`pnpm lint`, `pnpm check:base-language`, `pnpm typecheck`, `pnpm test:unit`.

### 5.4 Acceptance criteria

1. Adding a Prowlarr/Seerr widget from the picker works in one click with an
   empty config and shows the "choose a connection" hint (no error card).
2. With a valid connection, Prowlarr shows correct enabled/failing/disabled
   counts and a failing-first list; with `showStats` the numbers equal the sum
   of `/indexerstats?startDate=…` for the chosen window.
3. Seerr shows the configured count cells and up to `limit` recent requests
   with title, year, requester, relative time and the combined badge; posters
   load via the Inspoter route and fall back to a placeholder on error.
4. Every error state in §3 renders a **localized** message in en/ru/lv and
   never contains the API key, the URL query, or an upstream response body.
5. The API key never appears in: widget `config` JSON, payloads, `GET
   /api/dashboards/:id/data` responses, logs, error messages, or request URLs
   (verified by tests 5.1 "request shape" and a payload-scan test).
6. A `connectionId` from another workspace or of another kind cannot be saved
   (service) and cannot be resolved (resolver).
7. Prowlarr `/indexer` credentials (`fields`) and Seerr user e-mails/tokens
   never reach the payload (tests 5.1 Prowlarr-3 and Seerr-6).
8. Upstream load is bounded independently of the number of open browsers: the
   30 s TTL with a 60 s board poll means at most two refreshes per minute per
   widget (out-of-phase viewers), i.e. ≤ 6 Prowlarr calls/min (3 per refresh) +
   1 stats call per 5 min, and ≤ 4 Seerr calls/min (2 per refresh) + title
   lookups only for uncached titles.
9. One unreachable app never delays the board poll by more than the widget's
   10 s deadline and never blanks other widgets.
10. `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` (incl. i18n parity) pass.

### 5.5 Suggested order of work

1. (foundation) connection model, fetch, cache, error codes, enum + stubs.
2. `*-schema.ts` + fixtures + schema/config tests.
3. `prowlarr.ts` + tests → resolver case → tile → config form → i18n.
4. `seerr.ts`, badge, media-meta + tests → resolver case.
5. Image route + tests → `Poster` → Seerr tile → config form → i18n.
6. Smoke checklist, PR with screenshots (visible UI change per `AGENTS.md`).

---

## 6. Open questions

1. **Poster transport (recommendation: proxy).** Direct hotlink to
   `image.tmdb.org` (repo precedent: YouTube) is simpler but needs browser
   internet access and exposes viewers' IPs; the Inspoter image route (§3.2) is
   ~80 lines and is my recommendation. Needs the owner's yes/no because it adds
   a new API route.
2. **One widget kind per app vs several (recommendation: one).** Homarr ships
   separate "stats" and "list" widgets for Seerr. One adaptive kind keeps enum
   churn minimal and matches the 2×2/4×3/large requirement; if the product
   prefers separate tiles, `SEERR_STATS` / `SEERR_REQUESTS` are a trivial split
   of the same code.
3. **Who owns the enum/migration/exhaustive maps** (F10). Recommendation:
   foundation, in one commit.
4. **Stale-while-error.** Should a failed refresh keep showing the last good
   snapshot (marked "stale") for ~10 min instead of an error card? Homarr does
   (`staleIfErrorTtlMs`); the board's client already keeps old data when the
   whole poll request fails, but per-widget errors replace the tile. Needs F6
   `staleIfErrorMs` and a `stale: boolean` payload field.
5. **Public URL on connections (F2).** Required for links; if foundation does
   not add it, Seerr rows are not clickable. Confirm.
6. **Seerr admin-key exposure.** The widget reveals all users' requests to every
   dashboard viewer. Acceptable for a single-operator workspace, questionable
   with multiple roles. Options: document (current plan, `seerr.adminKeyNotice`
   in the form), or hide `requester`/titles unless the viewer has a role.
   Needs a product decision.
7. **TV requests with partially available seasons:** per `MediaSubscriber`, a TV
   request becomes COMPLETED only when every season is. Live check (§7): a TV
   request with `status 2` (APPROVED) and `media.status 4` (PARTIALLY_AVAILABLE)
   exists and is not counted in `completed`, as expected. Still open: what
   `downloadStatus` looks like while an episode downloads (no active download at
   probe time).
8. **Prowlarr expectations — resolved live (§7):** `/health.type` is lowercase
   (`error`, `warning`); `IndexerResource.status` is **absent** from `/indexer` in
   3.1.0.5799, so per-indexer failure state must come from joining
   `/indexerstatus` by `indexerId` (the plan already does this).
9. **TMDB size ladder** — resolved: all sizes in §2.3 item 4 answer 200 live; the
   plan uses `w92…w342`.
10. **Jellyseerr pre-merge builds.** Claimed "same API" on the evidence of the
    three dashboards' shared code paths, not tested. Mark as best-effort in
    the UI text or test against a 2.x container.
11. **Time-window `all` on large Prowlarr histories** can be slow
    (`/indexerstats` aggregates the whole history table). Keep `all`, or drop
    it and cap at 30 d?
12. **Latvian plural rules / copy** in §4.7 need a native review.

13. **Self-signed TLS on the app.** Prowlarr/Seerr on a LAN often use a private CA. The foundation needs a per-connection "allow insecure TLS" switch (default off) in `fetchJson`; the Prowlarr wiki setting "Certificate Validation" only governs Prowlarr's *outbound* calls and does not help us (see the sibling Servarr API note).

14. **TVDB-provider posters** (§2.3 item 5): the owner's instance uses the TMDB provider (`/ptv0….jpg`), so the TVDB shape is still untested; decide whether a second allowed host is worth it.

---

## 7. Live verification (2026-12-11)

Read-only `GET` requests against the owner's running home-lab instances:
**Prowlarr 3.1.0.5799** (`urlBase: ""`, `authentication: external`, 12 indexers) and
**Seerr 3.5.2** (migrated from Jellyseerr 2.7.3, 29 requests). The deployed "jellyseerr" container is
`ghcr.io/seerr-team/seerr:v3.5.2`. Two runs gave identical data: first from the NAS
inside the Docker network, then **through the real proxy hostnames from the dev PC**
(the URLs the Inspoter connection will use, no path prefix) with each app's key in
the `X-Api-Key` header. Keys were never printed or recorded; no write endpoint
was called. Hostnames,
keys and user data are deliberately not recorded here.

### 7.1 Prowlarr

| Probe | Result | Effect on the plan |
|---|---|---|
| `GET /api/v1/system/status` without key / with wrong key | **401** both | Confirms `AUTH_FAILED` mapping and the handler source. |
| `/system/status` with key | 200, 0.01 s; `version`, `appName`, `urlBase`, `authentication` | Connection test works as designed. |
| `/indexer` | 200, **57 KB gzip / 75.7 KB decoded for 12 indexers** (≈ 6.3 KB each), 0.09–0.19 s. Keys: `id, name, enable, protocol, privacy, priority, indexerUrls, fields, capabilities, …`. **2 of 12 indexers have non-empty credential-like `fields`.** `protocol` here: `torrent`; `privacy`: `public`, `semiPrivate`. | Whitelist rule is necessary, not theoretical. Default 2 MB cap is enough (≈ 330 indexers decoded). |
| `IndexerResource.status` | **Absent on all 12** | Do not rely on it; join `/indexerstatus` by `indexerId`. |
| `/indexerstatus` | 200; 4 rows with keys `indexerId, disabledTill, mostRecentFailure, initialFailure` (only the blocked ones) | Matches the model: "failing" = rows here. |
| `/health` | 200; `type` lowercase: one `error` ("Indexers have no definition…, 4 names") and one `warning` ("unavailable due to failures for more than 6 hours: 4 names"). Messages embed indexer names. | Show `message` verbatim (English from server), count by `type`; names are not secret. |
| `/indexerstats` | All-time: **2.09 s**, 2975 queries / 125 grabs / 32 failed queries. With `startDate` = 7 days ago: **0.76 s**, 1042 / 76 / 0. Per-indexer keys: `indexerId, indexerName, averageResponseTime, numberOfQueries, numberOfGrabs, numberOfFailedQueries, numberOfFailedGrabs, …` | Confirms: always pass `startDate`; the all-time call is both slower and a different number. 5-min TTL is justified. |

### 7.2 Seerr

| Probe | Result | Effect on the plan |
|---|---|---|
| `GET /api/v1/status` (no key) | 200, `{version: "3.5.2", commitTag, updateAvailable, commitsBehind, restartRequired}` | Public, as documented; useful for the version label only. |
| `GET /auth/me` with wrong key | **403** | `AUTH_FAILED` for 403 on Seerr confirmed. |
| `GET /auth/me` with key | 200; `id: 1`, full user object (email, usernames, quotas, …) | Key = admin user 1; never forward this body, test only the status. |
| `GET /request/count` | `{total 29, movie 26, tv 3, pending 0, approved 2, declined 22, processing 2, available 0, completed 5}`, 0.04 s | **`available` is 0 while `completed` is 5**: the default-to-`completed` decision is right. `declined` is large on this instance, so it must not be a default metric. |
| `GET /issue/count` | `{total, video, audio, subtitles, others, open, closed}` (all 0) | Shape as planned. |
| `GET /request?take=10&skip=0&sort=added&filter=all` | 200, **21 KB for 10 rows** (≈ 2.1 KB each), 0.06 s. `pageInfo: {pages, pageSize, results, page}`. Row keys: `id, status, createdAt, updatedAt, type, is4k, serverId, profileId, rootFolder, tags, media, seasons, modifiedBy, requestedBy, seasonCount, profileName, canRemove, …`. | Confirms the call shape (no `sortDirection`/`mediaType`). **No title or poster on `request` or `request.media`** (checked `title, name, originalTitle, posterPath`): N+1 is required. |
| `requestedBy` | A full user object (email, plexUsername, jellyfinUsername, avatar, quotas) | Whitelist `displayName` only; the raw object must never reach the client. |
| Statuses seen | request `5, 3, 2`; `media.status 5, 1, 3, 4`; `media.status4k` always 1 | A TV request with request `2` (APPROVED) + media `4` (PARTIALLY_AVAILABLE) is real: badge "partial" is reachable. |
| `downloadStatus` | `[]` for both processing TV requests (nothing downloading at probe time) | "Downloading" badge not exercised live; shape still from the spec (open question 7). |
| `GET /media?take=5&sort=added` | 200; `pageInfo.results = 113`; same keys as `request.media` plus `seasons` | Not used in v1; confirms the row. |
| `GET /movie/{id}`, `GET /tv/{id}` | 200, **≈ 1.2 s cold, 0.15 s warm**; bodies are big because they embed credits and related items: `/tv` 43 KB, a typical `/movie` **117 KB** (2.3 KB for an obscure one). A cold page of 10 rows can therefore pull ~1 MB, so parse only `title|name`, `posterPath`, release date and keep nothing else. `posterPath` like `"/ptv0ZFnrmUQ4kIkghaBZ5bHRh2Y.jpg"` (matches the TMDB regex); one movie had `posterPath: null`. | 10 rows ÷ concurrency 4 ≈ 3 waves ≈ 3.6 s, inside the 6 s metadata budget; the 24 h cache makes it a one-off. `null` poster ⇒ placeholder is a real case. |
| Wrong key through the proxy | Prowlarr **401** (header and `?apikey=` alike); Seerr `/auth/me` **403** | Same codes as direct; the proxy does not rewrite them. |
| **Same numeric id in both namespaces** | `/movie/7869` and `/tv/7869` both return 200 with different titles | The metadata cache key must be `(type, id)`, never `id`. |
| `GET /movie/999999999` (unknown id) | **HTTP 500**, not 404 | Body: `{"message":"Unable to retrieve movie."}`. A failed metadata lookup of any status must degrade to a placeholder row (`title: null`), never fail the widget. |

### 7.3 Environment facts that shape the design

- Both apps sit behind an auth proxy (forward auth) that **bypasses `/api/`** and
  has their own login off for Prowlarr. A connection URL therefore reaches the
  API fine, while the user-facing links (`publicUrl`) must point at the browsable
  host. This is a real example for foundation need F2 (`publicUrl`).
- Prowlarr runs with the URL base at the root; the URL-base case (§2.6) is not
  covered by this live check.
- Not verified on the live instances: Jellyseerr 2.x compatibility, TVDB metadata
  provider, the shape of a populated `downloadStatus`, Heimdall's refresh interval.

## 8. Real deployment notes

Taken from the owner's home-lab notes plus unauthenticated GETs through the
reverse proxy on 2026-12-11. Concrete addresses are left out on purpose.

- **The request manager is already Seerr.** It was Jellyseerr until 2026-12-10;
  the container kept its old name and config folder but the image is now
  Seerr 3.5.2. Anything that says "Jellyseerr" for this install means Seerr.
- **There is no `IP:port` to call from another host.** Seerr runs in the VPN
  container's network namespace and, like Prowlarr, has had its host port
  unpublished since 2026-12-10: both are reachable from other machines only
  through the NAS reverse proxy (Traefik, `*.nas` names, Let's Encrypt
  wildcard) or from inside the Docker network. The connection URL for Inspoter
  is therefore the **HTTPS proxy hostname**, not an IP.
- **That hostname resolves to a private LAN address**, so the fetch helper's
  private-address policy (F4) must allow it; with `DASHBOARD_FEEDS_BLOCK_PRIVATE`
  semantics it would be blocked.
- **Forward auth in front of both apps, with an `/api/` bypass.** Seen without a key:

  | Request | Result |
  |---|---|
  | Seerr `GET /api/v1/status` | 200 `application/json` (public, as documented) |
  | Seerr `GET /` | 302 to the identity provider's authorize URL |
  | Prowlarr `GET /api/v1/system/status` | 401 (the app, not the proxy) |
  | Prowlarr `GET /ping` | **302 to the identity provider**, not 200 |
  | Prowlarr `GET /` | 302 to the identity provider |

  Consequences: (1) only `/api/…` paths may be called, so the connection test
  stays `/api/v1/system/status` (Prowlarr) and `/api/v1/auth/me` (Seerr), and
  `/ping` must **not** be used as a health probe; (2) a connection URL with a
  wrong path, or one that is not the proxied host, answers 302 to another
  origin, which is exactly the `REDIRECTED` case, so keep the same-origin-only
  redirect rule (F5) and show the hint "the address points at a login page";
  (3) `publicUrl` (for links) can be the same hostname, since a browser session
  passes the forward auth.
- **Reverse proxy hostname, not subpath.** The live instances are served at the
  host root. The subpath/URL-base case stays covered by the unit tests of the
  URL join rule (§2.6) and the Prowlarr URL-base row, but has not been
  exercised on a real install.
- **Prowlarr here:** 12 indexers, three apps synced, about 35 000 history rows,
  its Cloudflare solver is a separate container; `authentication: external`.
  Several indexers are in a failing state (live `/health` shows one error and one
  warning), which makes a good real-data sample for the "failing" state.
- **Authenticated checks (§5.3) were run twice on 2026-12-11**: once in the Docker
  network and once through the proxy hostnames with the keys from the owner's
  config; results identical (§7). The set, all GET and in this order: Prowlarr
  `/api/v1/system/status`, `/api/v1/indexer`, `/api/v1/indexerstatus`,
  `/api/v1/health`, `/api/v1/indexerstats?startDate=<ISO, 7 days ago>`; Seerr
  `/api/v1/auth/me`, `/api/v1/request/count`, `/api/v1/issue/count`,
  `/api/v1/request?take=10&skip=0&sort=added&filter=all`, `/api/v1/movie/{tmdbId}`,
  `/api/v1/tv/{tmdbId}`.

## 9. Agent actions (slice A0, 2026-12-12)

Scope: what Seerr does for the three calls the in-app agent will make (search,
status, create request; plan `agent-app-integrations-and-mcp-client.md` §4.f
and §6). Method: Seerr source read at commit `a60e1da` (all files were reachable
at that commit; the `v3.5.2` fallback was not needed). Links below are pinned to
the full SHA and give line ranges at that commit; `B` = `server/`.

**Nothing here was exercised against a live instance.** There were no
credentials and no `POST` was ever sent to a real Seerr; every statement is a
reading of the code. A claim that depends on a library not read
(`express-openapi-validator`, TypeORM, axios) is marked **[unverified]** with the
reason.

### 9.1 Search

- **Route:** `GET /api/v1/search`, behind `isAuthenticated()`
  ([routes/index.ts L157](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/index.ts#L157),
  [routes/search.ts L11-61](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/search.ts#L11-L61)).
- **Parameters** ([seerr-api.yml L5513-5536](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml#L5513-L5536);
  handler reads at [search.ts L12-33](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/search.ts#L12-L33)):
  `query` (string, required), `page` (number, spec default 1), `language`
  (string, default is the caller's locale). The handler does
  `Number(req.query.page)` ([L31](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/search.ts#L31)) and
  `queryString.toLowerCase()` ([L13](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/search.ts#L13)), so an
  absent `page` is `NaN` unless the OpenAPI validator fills the spec default, and
  an absent `query` throws before the `try`. A request validator **is** mounted
  ([index.ts L239-244](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/index.ts#L239-L244), `validateRequests: true`),
  but what it returns for a missing `query`, and whether it applies
  `default: 1`, depends on its library: **[unverified]**. Always send `query`
  and `page=1`.
- **Encoding.** No custom query parser or decoder was found in the files read (`index.ts`
  has only body parsers, [L175-176](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/index.ts#L175-L176)).
  The only encoding helper is in the Seerr **web client**: it builds the search
  URL with `encodeURIComponent` and additionally percent-encodes `( ) ! *`
  ([useDiscover.ts L38-53, L81-86](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/src/hooks/useDiscover.ts#L38-L53)),
  which `encodeURIComponent` leaves alone. The source gives no reason for it
  (**[unverified]** why). Inspoter should do the same: `encodeURIComponent` plus
  those four characters, spaces as `%20`. Whether `+` for a space works was not
  checked.
- **Id lookup shortcut:** a query matching `tmdb:<digits>` skips TMDB search and
  returns the movie, TV show and person with that id
  ([lib/search.ts L45-80](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/lib/search.ts#L45-L80),
  [search.ts L17-25](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/search.ts#L17-L25)).
- **Response** (`200`,
  [search.ts L44-49](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/search.ts#L44-L49)):
  `{ page, totalPages, totalResults, results[] }`. Items by `mediaType`
  ([models/Search.ts L13-L69](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/models/Search.ts#L13-L69)):
  - `movie`: `id` (= TMDB id), `title`, `originalTitle`, `releaseDate`,
    `overview`, `posterPath`, `voteAverage`, `mediaInfo?`
    ([L29-37, L71-91](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/models/Search.ts#L29-L91));
  - `tv`: `id`, `name`, `originalName`, `firstAirDate`, `overview`,
    `posterPath`, `mediaInfo?`
    ([L39-45, L93-113](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/models/Search.ts#L39-L113));
  - **`person`** and **`collection`** items also appear in `results`
    ([L47-67, L69](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/models/Search.ts#L47-L69)); the tool must keep only
    `movie` and `tv`.
- **`mediaInfo`** is a `Media` row ([Media.ts L37-96](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L37-L96),
  `getRelatedMedia`): present only when Seerr already knows the title (matched by
  `tmdbId` + `mediaType`), **absent otherwise** (treat as status UNKNOWN). It
  carries `status` and `status4k` ([Media.ts L135-141](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L135-L141)).
  This query joins only watchlists ([L53-58](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L53-L58)),
  so `requests` is not loaded; per-season rows are an eager relation
  ([L151-155](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L151-L155)) and TypeORM does not apply
  eager relations to query-builder reads, so `mediaInfo.seasons` is probably
  missing from search results (**[unverified]**: TypeORM behaviour, not read).
  The entity also carries `serviceUrl`, `mediaUrl`, `ratingKey` and similar
  fields ([L191-255](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L191-L255)): narrow before the
  model sees it.
- **Failures:** a TMDB error inside `searchMulti` is swallowed and becomes
  `200` with empty `results`
  ([themoviedb/index.ts L203-223](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/api/themoviedb/index.ts#L203-L223));
  other errors give `500 { message: "Unable to retrieve search results." }`
  ([search.ts L56-59](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/search.ts#L56-L59)). An empty list is
  therefore not proof that nothing matches.

### 9.2 Media status

- **Where it lives.** `GET /api/v1/movie/{tmdbId}` and `GET /api/v1/tv/{tmdbId}`
  return the TMDB details plus `mediaInfo` (the `Media` row, `requests` filtered
  through `Media.filter`)
  ([movie.ts L25-41](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/movie.ts#L25-L41),
  [tv.ts L33-45](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/tv.ts#L33-L45),
  [models/Movie.ts L83, L147](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/models/Movie.ts#L83),
  [models/Tv.ts L112, L226](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/models/Tv.ts#L112)).
  **`mediaInfo` is absent when Seerr has no row for the title** (the mapper
  passes `undefined` through): that means "never requested, never scanned", not
  an error.
- **Fields.** `mediaInfo.status` (regular) and `mediaInfo.status4k` (4K), both
  `MediaStatus`, default `UNKNOWN`
  ([Media.ts L135-141](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L135-L141)). The agent
  requests non-4K only, so `status` is the field to read.
- **`MediaStatus` enum** ([constants/media.ts L14-22](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/constants/media.ts#L14-L22)):
  1 UNKNOWN, 2 PENDING, 3 PROCESSING, 4 PARTIALLY_AVAILABLE, 5 AVAILABLE,
  6 BLOCKLISTED, 7 DELETED (matches §2.2 above). `MediaRequestStatus`
  ([L1-7](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/constants/media.ts#L1-L7)): 1 PENDING, 2 APPROVED,
  3 DECLINED, 4 FAILED, 5 COMPLETED.
- **TV per season.** Two places on the `/tv/{id}` response:
  - `mediaInfo.seasons[]`: `{ seasonNumber, status, status4k }`, the seasons
    Seerr tracks
    ([Season.ts L18-25](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Season.ts#L18-L25); loaded eagerly,
    [Media.ts L151-155](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L151-L155));
  - `mediaInfo.requests[]` (`getMedia` loads the relation,
    [Media.ts L98-115](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts#L98-L115)) with each request's
    own `status` and `is4k`; the request-level `seasons[]`
    ([SeasonRequest.ts L18-22](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/SeasonRequest.ts#L18-L22)) are
    an eager relation of `MediaRequest`
    ([MediaRequest.ts L562-566](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L562-L566)), but
    that they come back populated inside `mediaInfo.requests` was not
    confirmed (**[unverified]**: TypeORM nested eager loading, not read).
  - The top-level `seasons[]` of the response are TMDB's season list, not
    availability.
  - Requests inside `mediaInfo` expose `requestedBy` as a user object (email,
    tokens), see §2.3; the tool must not forward it.

### 9.3 Create request

- **Route:** `POST /api/v1/request`, JSON body, behind `isAuthenticated()`
  ([routes/index.ts L159](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/index.ts#L159),
  [request.ts L313-346](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L313-L346)). Without
  `req.user` it answers `401` ([L317-322](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L317-L322)).
- **Body type** ([requestInterfaces.ts L16-30](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/interfaces/api/requestInterfaces.ts#L16-L30)):
  `mediaType: "movie" | "tv"`, `mediaId: number` (TMDB id),
  `tvdbId?: number`, `seasons?: number[] | "all"`, `is4k?: boolean`,
  `serverId?`, `profileId?`, `profileName?`, `rootFolder?`, `languageProfileId?`,
  `userId?`, `tags?: number[]`, `ignoreQuota?: boolean`. The OpenAPI spec lists
  `required: [mediaType, mediaId]` and `seasons` as `number[]` (each `>= 0`) or
  the string `all` ([seerr-api.yml L6593-6638](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml#L6593-L6638)); the
  validator mounted at [index.ts L239-244](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/index.ts#L239-L244) checks
  bodies against it (exact `400` shape **[unverified]**: library not read). Send
  JSON numbers, not numeric strings.
- **Movie:** `{ "mediaType": "movie", "mediaId": <tmdbId> }` is enough
  ([MediaRequest.ts L332-378](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L332-L378)).
- **TV:** `{ "mediaType": "tv", "mediaId": <tmdbId>, "seasons": [1,2] | "all" }`.
  **`seasons` is required in practice although the type and spec call it
  optional**: when it is missing, `requestedSeasons` is `undefined` and
  `.filter` throws a `TypeError`, which falls to the `500` default
  ([MediaRequest.ts L383-394, L434](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L383-L394),
  [request.ts L341-342](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L341-L342)).
  `"all"` expands to every TMDB season except season 0 and seasons with no
  episodes ([L383-391](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L383-L391)); an explicit
  season 0 is dropped unless the instance enables special episodes
  ([L392-394](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L392-L394)). Season numbers are
  not checked against TMDB (no such check in the code read).
- **Not needed for v1:** `is4k` is normalised to `false` when absent
  ([L56](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L56)). `serverId`, `profileId`,
  `rootFolder`, `languageProfileId` and `tags` are used only for callers with
  `MANAGE_REQUESTS` or `REQUEST_ADVANCED` and otherwise ignored; when omitted,
  the default server, profile and override rules apply
  ([L265-330](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L265-L330)). `userId` needs
  `MANAGE_USERS` or `MANAGE_REQUESTS`, else `RequestPermissionError`
  ([L87-101](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L87-L101)). Do not send
  `userId` or `ignoreQuota`.
- **Success:** `201` with the saved `MediaRequest` as JSON
  ([request.ts L323-325](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L323-L325)): `id`,
  `status`, `type`, `is4k`, `media`, `seasons[]` (the seasons actually created),
  `requestedBy` (a **full user object** with email and tokens, so the tool must
  narrow it to `id`, `status`, `type`, and `seasons[].seasonNumber`).
- **Error shapes.** Errors from the route go through the error handler as
  `{ message, errors }` ([index.ts L271-287](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/index.ts#L271-L287)); the
  auth middleware answers differently, `403 { status, error }`
  ([auth.ts L48-52](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/middleware/auth.ts#L48-L52)). Other unmapped
  failures, including an unknown TMDB id, are `500` with the thrown message
  ([request.ts L341-342](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L341-L342),
  [MediaRequest.ts L169-172](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L169-L172)).

### 9.4 Duplicates and other refusals

Status mapping is in
[request.ts L331-343](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L331-L343).

| Situation | Result | Source |
| --- | --- | --- |
| Movie, an existing request for the same title and `is4k` whose status is **not DECLINED or COMPLETED** (so PENDING, APPROVED **or FAILED**) | `409` `DuplicateMediaRequestError`, message `"Request for this media already exists."` | [MediaRequest.ts L218-246](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L218-L246) |
| Movie already **AVAILABLE** but with no active request (for instance found by a library scan) | **No refusal in `createRequest`** as far as the code read shows: the duplicate test looks only at requests, never at `media.status`. A new APPROVED request is created and handed to Radarr. Behaviour past that point (Radarr's own answer for a movie it already has) is **[unverified]** | [MediaRequest.ts L190-263](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L190-L263), [sub.ts L451-466](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaRequestSubscriber.ts#L451-L466) |
| The duplicate test inspects `existing[0]` only, and the query has no `ORDER BY` | With several historical requests the verdict depends on row order | [L218-246](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L218-L246) |
| Media is **BLOCKLISTED** (`status` 6) | `403` `BlocklistedMediaError`, `"This media is blocklisted."` | [L191-199](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L191-L199), [request.ts L339-340](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L339-L340) |
| TV, some requested seasons already requested or tracked | **Trimmed, not rejected:** those seasons are dropped; the request is created for the rest (code comment: "throw out any duplicates but still approve the request"). The `201` body lists the seasons that survived | [L396-436, L489-508](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L396-L436) |
| TV, **every** requested season already requested or tracked | `NoSeasonsAvailableError` `"No seasons available to request"` mapped to **HTTP `202`** with body `{ message }`; **no request is created** | [L438-439](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L438-L439), [request.ts L337-338](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts#L337-L338) |
| What counts as "already there" for TV | Seasons of any request of the same `is4k` whose status is not DECLINED or COMPLETED (so FAILED requests block too), plus any `mediaInfo.seasons` row whose status is not UNKNOWN or DELETED (so PENDING, PROCESSING, PARTIALLY_AVAILABLE, AVAILABLE) | [L401-432](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L401-L432) |
| Caller lacks `REQUEST` (or `REQUEST_MOVIE` / `REQUEST_TV`) | `403` `RequestPermissionError` `"You do not have permission to make movie requests."` / `"... series requests."` | [L107-139](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L107-L139) |
| Quota exhausted | `403` `QuotaRestrictedError` `"Movie Quota exceeded."` / `"Series Quota exceeded."` | [L151-166, L440-446](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L151-L166) |
| `seasons` missing for TV | `500` (`TypeError`), see 9.3 | [L383-394](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L383-L394) |

Consequences for a client:

- Only **`201`** means a request was created. `202` is a success status that
  means "nothing created"; a client that treats every 2xx as created will
  report a request that does not exist.
- **`403` is ambiguous.** The auth middleware's `403` has `{ status, error }`
  (bad key); permission, quota and blocklist refusals are `403 { message }`.
  A blanket "403 means bad credentials" rule would lock a good connection on a
  blocklisted title. Distinguish by body shape.
- A pre-check against `mediaInfo.status` stays necessary for movies (the
  table's AVAILABLE row). A FAILED movie request blocks a new one with `409`
  until an operator deals with it.

### 9.5 Auto-approval

- For a movie the new request is `APPROVED` when the **authenticated** user
  `hasPermission([AUTO_APPROVE (or AUTO_APPROVE_4K), AUTO_APPROVE_MOVIE (or
  _4K_MOVIE), MANAGE_REQUESTS], { type: 'or' })`
  ([MediaRequest.ts L340-353](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L340-L353));
  for TV the same with `AUTO_APPROVE_TV`
  ([L455-468](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L455-L468)), and each created
  `SeasonRequest` gets the same status
  ([L489-508](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L489-L508)). The check is made on
  the caller, not on a `userId` override.
- `ADMIN` is not in that list. It passes because `hasPermission` returns `true`
  for any array check when the ADMIN bit is set
  ([permissions.ts L47-62](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/lib/permissions.ts#L47-L62),
  [User.ts L188-193](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/User.ts#L188-L193)). The OpenAPI text for
  `POST /request` says only "ADMIN or AUTO_APPROVE"
  ([seerr-api.yml L6587-6590](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml#L6587-L6590)), which is stale
  next to the code.
- **So an admin-key request is created `APPROVED`**, with `modifiedBy` set to
  the caller ([L354-367](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L354-L367)).
  On insert the subscriber calls `sendToRadarr` / `sendToSonarr` for APPROVED
  requests ([MediaRequestSubscriber.ts L1196-1210](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaRequestSubscriber.ts#L1196-L1210),
  [L264-271, L568-575](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaRequestSubscriber.ts#L264-L271)).
- **The hand-off is detached.** The `addMovie` / `addSeries` call is "run
  asynchronously so we don't wait for it" and is not awaited
  ([L464-466](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaRequestSubscriber.ts#L464-L466),
  [L817](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaRequestSubscriber.ts#L817)). On failure the
  request is flipped to `FAILED` afterwards
  ([L488-505](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaRequestSubscriber.ts#L488-L505)); with no
  server configured it is marked `FAILED` immediately, or `COMPLETED` if the
  media is already AVAILABLE
  ([L220-261](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/subscriber/MediaRequestSubscriber.ts#L220-L261)). So
  `201` with `status: 2` means "approved and queued", **not** "Radarr/Sonarr
  accepted it"; a later `GET /request` may show `status: 4`.
- **Quota for admin:** `getQuota` gives a limit of 0 (unrestricted) to anyone with
  `MANAGE_USERS`, which includes ADMIN
  ([User.ts L285-296, L319-321](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/User.ts#L285-L296)), so
  `Quota exceeded` cannot occur for the admin key. `ignoreQuota` is a separate
  opt-out that needs `MANAGE_REQUESTS`
  ([MediaRequest.ts L141-167](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts#L141-L167)); do not
  send it.

### 9.6 API-key identity

- `checkUser` runs on every `/api/v1` route
  ([routes/index.ts L48](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/index.ts#L48)). When `X-API-Key`
  equals `settings.main.apiKey`, the user is `id = 1` unless `X-API-User` names
  another id; the row is loaded with `findOne`
  ([auth.ts L13-30](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/middleware/auth.ts#L13-L30)). Inspoter never sends
  `X-API-User`, so it is user 1. If that row were missing, `req.user` stays unset
  and every route answers `403 { status, error }`
  ([auth.ts L43-58](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/middleware/auth.ts#L43-L58)).
- User 1 is the first account, created with `Permission.ADMIN`
  ([routes/auth.ts L102-108](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/auth.ts#L102-L108); the same grant
  appears at L381 and L413) and treated as the owner: it cannot be deleted
  ([user/index.ts L635-640](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/user/index.ts#L635-L640)), and only
  the owner may modify it or grant ADMIN
  ([L515-522, L578-584](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/user/index.ts#L515-L522)). Whether the
  owner can later remove its own ADMIN bit was not checked: **[unverified]**. The
  plan should assume ADMIN and not rely on it silently (read the first
  `/auth/me` response: `permissions` is on the user object).

### 9.7 Still unverified

| Item | Why |
| --- | --- |
| What the OpenAPI validator answers for a missing `query` and whether it applies `page` default 1 | `express-openapi-validator` not read; send both always |
| Exact `400` body for a malformed `POST /request` | same |
| Why the web client over-encodes `( ) ! *` and whether `+` works as a space | no comment in source; follow the client's encoding |
| Whether `mediaInfo.seasons` / `mediaInfo.requests[].seasons` are populated in the search and detail responses | depends on TypeORM eager/nested-eager semantics; the tool should read them defensively |
| Behaviour when the movie is already AVAILABLE and a request is posted anyway (Radarr's answer) | the code path past `addMovie` was not traced; the status pre-check avoids it |
| Whether the owner can strip its own ADMIN bit | only partial reading of `routes/user` |
| Everything at runtime (timings, real payloads) | nothing was run, by design |

---

## Appendix: source index

- Seerr spec/code @ `a60e1da`: [seerr-api.yml](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/seerr-api.yml), [server/routes/request.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/request.ts), [server/routes/index.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/index.ts), [server/middleware/auth.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/middleware/auth.ts), [server/constants/media.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/constants/media.ts), [server/routes/imageproxy.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/routes/imageproxy.ts), [server/entity/Media.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/Media.ts), [server/entity/MediaRequest.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/MediaRequest.ts), [server/entity/User.ts](https://github.com/seerr-team/seerr/blob/a60e1da63d94d28c417141ce49eeb25faaaf4b5a/server/entity/User.ts).
- Seerr docs: [release announcement](https://docs.seerr.dev/blog/seerr-release), [blog index](https://docs.seerr.dev/blog), [migration guide](https://docs.seerr.dev/migration-guide), [reverse proxy](https://docs.seerr.dev/extending-seerr/reverse-proxy), [general settings / API key](https://docs.seerr.dev/using-seerr/settings/general), [releases](https://github.com/seerr-team/seerr/releases/latest).
- Overseerr: [overseerr-api.yml](https://github.com/sct/overseerr/blob/develop/overseerr-api.yml), [constants/media.ts](https://github.com/sct/overseerr/blob/develop/server/constants/media.ts), [README](https://github.com/sct/overseerr/blob/develop/README.md), [releases](https://github.com/sct/overseerr/releases/latest).
- Prowlarr @ `5d73e40`: [openapi.json](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/Prowlarr.Api.V1/openapi.json), [IndexerStatsController.cs](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/Prowlarr.Api.V1/Indexers/IndexerStatsController.cs), [IndexerStatusController.cs](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/Prowlarr.Api.V1/Indexers/IndexerStatusController.cs), [ProviderStatusServiceBase.cs](https://github.com/Prowlarr/Prowlarr/blob/5d73e40df1cb94bb92837ecc222bd66d640060e0/src/NzbDrone.Core/ThingiProvider/Status/ProviderStatusServiceBase.cs), [API docs](https://prowlarr.com/docs/api/), [wiki: settings](https://wiki.servarr.com/prowlarr/settings), [releases](https://github.com/Prowlarr/Prowlarr/releases/latest).
- Dashboards: Homarr @ `23c8161` (paths in §1), Homepage @ `d563466` (paths in §1), [Heimdall-Apps](https://github.com/linuxserver/Heimdall-Apps) (`Prowlarr/`, `Overseerr/`, `Seerr/`), [Glance community widgets](https://github.com/glanceapp/community-widgets/blob/main/README.md), [Glance configuration](https://github.com/glanceapp/glance/blob/main/docs/configuration.md), [Dashy widgets](https://github.com/Lissy93/dashy/blob/master/docs/widgets.md).
- Repo files read: `AGENTS.md`, `src/lib/dashboards/widget-kinds.ts`, `src/components/dashboards/widget-catalog.ts`, `src/lib/dashboards/widget-payloads.ts`, `src/lib/services/dashboard-widget-data.ts`, `src/components/dashboards/widgets/widget-body.tsx`, `src/components/dashboards/widget-config-fields.tsx`, `src/lib/validation/dashboards.ts`, `src/lib/dashboards/feeds/{rss,cache,youtube}.ts`, `src/lib/net/feed-fetch.ts`, `src/components/dashboards/dashboard-view.tsx` (60 s poll), `src/components/dashboards/widgets/{rss,youtube}-widget.tsx`, `src/lib/services/dashboard-widget-targets.ts`, `prisma/schema.prisma` (`DashboardWidgetKind`), migration `20261015120000_dashboard_feed_widgets`, `tests/unit/dashboards/rss.test.ts`.
