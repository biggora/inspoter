# AdGuard Home dashboard widget — research and development plan

Status: PLAN (research + design only, nothing implemented). Date: 2026-12-11.
Scope: AdGuard Home (DNS filter). Sibling pieces (Radarr/Sonarr/Lidarr, qBittorrent, MySpeed, Seerr, Prowlarr, and the shared connection/fetch/cache foundation) are separate sessions.

All upstream sources were read on 2026-12-11 from moving branches (`master`/`main`/`dev`), so every citation names the file plus the schema or function, not a line number. Source tags `[S1]`… are resolved in [Appendix: sources](#appendix-sources).

## 0. Decisions in one screen

| Topic | Decision |
|---|---|
| Kinds | **One** new kind `ADGUARD_HOME` ("AdGuard Home") with show/hide blocks. Not one kind per block: every kind costs a Prisma enum migration, edits to ~12 exhaustive files and three locales (§4.1). |
| Auth | HTTP Basic only (AdGuard has no API keys, tokens or 2FA — §2.2). Credentials are optional in AdGuard itself (auth can be switched off), so the foundation must allow `username`/`password` to be absent. |
| Calls per refresh | `GET /control/status` + `GET /control/stats` in parallel once the connection is proven (plus `GET /control/stats/config`, cached 5 min, for the "statistics off" flag — §2.4); an unproven connection probes `/control/status` alone (a wrong password costs one failed login attempt, not several — §2.3). |
| Cache | Server TTL 30 s for success (board polls every 60 s), 2 min for network failures, **15 min for auth failure** (AdGuard blocks the caller's IP for 15 min once 5 failed attempts land within a minute, by default — §2.3). Auth-failure entries are keyed by connection version so editing the connection retries at once. |
| "Blocked" definition | `blocked = num_blocked_filtering + num_replaced_safebrowsing + num_replaced_parental`. Safe Search is a rewrite, not a block, and is shown only in the breakdown. Documented because the five prior-art tools each define it differently (§1.6). |
| Time window | Default = whatever AdGuard is configured to keep (`statistics.interval`, 24 h by default). Optional `range` 24 h / 7 d / 30 d uses `?recent=` (AdGuard ≥ v0.107.72) with fallback; the tile always labels the **actual** window from the response. |
| Protection toggle | **Not in v1.** v1 shows protection state (on / off / paused with remaining time) read-only. |
| Not built | query-log tail, upstream stats, DHCP, filter-list status, per-widget refresh interval, multi-instance aggregation, stats reset (§3.6). |

---

## 1. Prior art

### 1.1 Homarr (homarr-labs/homarr)

Sources: [H1]–[H9]. Two widgets use the AdGuard integration; the integration is shared with Pi-hole and Technitium DNS behind one `DnsHoleSummaryIntegration` interface.

**Widget "DNS Hole Summary" (`dnsHoleSummary`)** — [H5] [H6] [H9]

| Aspect | What it does |
|---|---|
| Metrics (4 cards) | `adsBlockedToday` (blocked count), `adsBlockedTodayPercentage` (blocked / queries × 100), `dnsQueriesToday` (queries), `domainsBeingBlocked` (sum of `rules_count` of enabled filters). Values are summed across selected integrations; the domains card gets a `+` suffix when ≥ 2 integrations (lists may overlap). |
| Protection state | `status: "enabled" \| "disabled"` from `protection_enabled`; shown as a per-source badge row only when ≥ 2 sources and the card is ≥ 240 × 220 px. |
| Not shown | avg processing time, safe-browsing/parental/safe-search breakdown, top blocked/queried domains, top clients, upstreams, query log, graph. |
| API calls | Three parallel GETs per refresh: `/control/stats`, `/control/status`, `/control/filtering/status` [H1]. |
| "Today" | Computed from the stats window: `time_units === "days"` → last element of the array, otherwise the **sum of the whole array** [H1]. In hours mode that is the whole retention window (24 h by default), not a calendar day; in days mode both the blocked and the query figure come from the last bucket, which is the current, partial UTC day. The card then sums counts across integrations that may cover different windows [H6]. |
| Config | `refreshInterval` (seconds, default 10), `usePiHoleColors` (switch, default true), `layout` (grid / row / column; default grid) [H5]. |
| Refresh | Client `refetchInterval = refreshInterval × 1000`; server request-handler cache namespace `dns-hole:summary`, `maxAgeMs = refreshInterval × 1000` [H3] [H4] [H6]. |
| Sizes | A card counts as compact at `height ≤ 32 px and width ≤ 256 px`, or `height ≤ 64 px and width ≤ 92 px`; compact cards drop icons and labels and abbreviate numbers, the label moves to a tooltip [H9] [H6]. |
| Errors | Per-integration error indicator; healthy sources stay visible; "integration disconnected" text when no source has data [H4] [H6]. Server hides details behind `PUBLIC_INTEGRATION_ERROR` [H4]. |
| Parsing | Strict Zod schemas (`statsResponseSchema` requires every counter and the three `top_*` arrays) — one missing field fails the whole summary [H2]. |

**Widget "DNS Hole Controls" (`dnsHoleControls`)** — [H7] [H8] [H4] [H1]

- Per integration: status badge doubles as enable/disable button; clock action opens a timer popover ("disable for N"); optional "enable all / disable all / timer for all" row (`showToggleAllButtons`, default true).
- API: `POST /control/protection` with `{enabled: true}` or `{enabled: false, duration: <seconds × 1000>}` [H1].
- Gated by a separate permission ("interact") per integration; the server invalidates the summary cache after each action [H4]. A separate widget, not part of the summary.
- Refresh/config: same 10 s default `refreshInterval` option.

Credentials: integration secrets `username` + `password`, sent as `Authorization: Basic base64(user:pass)` [H1] [H9]. TLS: `fetchWithTrustedCertificatesAsync` (admin-managed trusted CA list) [H1].

### 1.2 Homepage (gethomepage/homepage)

Sources: [P1]–[P4].

| Aspect | What it does |
|---|---|
| Widget name | `adguard` (a service widget on a service card). |
| Fields | `queries` = `num_dns_queries`; `blocked` = `num_blocked_filtering`; `filtered` = `num_replaced_safebrowsing + num_replaced_safesearch + num_replaced_parental`; `latency` = `avg_processing_time × 1000` ms [P2]. Docs list allowed `fields: ["queries","blocked","filtered","latency"]` [P3]. |
| Not shown | blocked percentage, protection state, graph, any top list, query log. |
| API | One endpoint: `{url}/control/stats` (`mappings.stats.endpoint = "stats"`) [P1]. |
| Config | `url`, `username`, `password` ("the same as used to login to the web interface" [P3]); `fields` override (generic Homepage feature). |
| Refresh | `useWidgetAPI(widget, "stats")` with no `refreshInterval` query param [P2][P4] → no per-widget interval; behaviour comes from Homepage's global SWR configuration (not read). |
| Errors | Generic `Container` error state; loading state shows the four labels with empty values [P2]. |

### 1.3 Glance (glanceapp/glance)

Sources: [G1] [G2].

| Aspect | What it does |
|---|---|
| Widget name | `dns-stats` with `service: adguard` (also `pihole`, `pihole-v6`, `technitium`). |
| Metrics | Total queries (`num_dns_queries`), blocked **as a percentage** (`int(num_blocked_filtering / total × 100)`; the blocked count itself is parsed but not rendered [G1]), **third stat for AdGuard = average latency** `int(avg_processing_time × 1000)` ms (Pi-hole/Technitium show "domains blocked" there) [G2]. |
| Lists | Top **blocked** domains only, first 5, each with `% of blocked` [G1]. Toggle `hide-top-domains`. |
| Graph | Last 24 hourly points of `dns_queries`/`blocked_filtering` folded into 8 bars × 3 h (queries, blocked, % blocked, % of max bar); axis labels 12 h/24 h via `hour-format`. Toggle `hide-graph`. The code truncates/pads to exactly 24 points and **assumes hours mode** — with `time_units: "days"` the bars are wrong [G1]. |
| Not shown | protection state, safe-browsing/parental/safe-search breakdown, top clients, top queried, upstreams, query log. |
| API | One call: `GET {url}/control/stats` with `SetBasicAuth(username, password)` [G1]. |
| Config | `service`, `url`, `username`, `password`, `allow-insecure` (accept self-signed TLS), `hide-graph`, `hide-top-domains`, `hour-format` (`12h`/`24h`, default 12h) [G2]. |
| Refresh | Default widget cache duration **10 minutes** (`withCacheDuration(10 * time.Minute)`) [G1]; Glance documents a shared `cache:` widget property [G2] (whether it overrides this default was not verified in code). |
| Title link | Widget title links to the instance URL. |

### 1.4 Dashy (Lissy93/dashy)

Sources: [D1]–[D6]. Four separate widgets.

| Widget type | Fields shown | API | Options |
|---|---|---|---|
| `adguard-stats` | Header: Queries, Blocked (= `blocked + safebrowsing + safesearch + parental`); donut chart of Blocked / Allowed (remaining) / Safe-browsing / Safe-search / Parental slices (a copy-paste bug labels both safe-browsing and safe-search slices "Safe Search - Blocked") [D1] | `/control/stats` | `hostname`, `username`, `password` [D5] |
| `adguard-top-domains` | Two lists: top queried and top blocked domains | `/control/stats` | `limit` (1–100, default 10), `hideBlockedDomains`, `hideQueriedDomains` [D2][D5] |
| `adguard-filter-status` | Either global filtering on/off (`showOnOffStatusOnly`) **or** the list of filter lists (name, last updated, `rules_count`, link) — mutually exclusive | `/control/filtering/status` | `showOnOffStatusOnly` [D3][D5] |
| `adguard-dns-info` | DNS addresses, **protection enabled**, upstream DNS, local PTR upstreams, more behind "Show Info" | `/control/dns_info` + `/control/status` | `showFullInfo` [D4][D5] |

- Credentials are optional ("If you've got auth enabled on AdGuard, provide your username here"); the Basic header is built in the Vue component with `window.btoa` and env-var substitution (`parseAsEnvVar`) [D1] [D5].
- Refresh: generic widget option `updateInterval` — seconds, valid 2–7200, `true` → 30 s, **default: no polling** [D6].
- Other generic options: `allowInsecure` (ignore certificate errors, applied through Dashy's proxy, which these widgets force with `overrideProxyChoice: true`) and `timeout` (default 50 000 ms) [D6][D5].
- No query-log tail, no per-hour graph.

### 1.5 Heimdall (linuxserver/Heimdall + Heimdall-Apps)

Sources: [M1] [M2].

| Aspect | What it does |
|---|---|
| Widget | "AdGuard Home" is an **enhanced app** tile: two live-stat numbers on the app tile [M1]. |
| Fields | `dns_queries` and `blocked_filtering`, each as `array_sum` of the per-unit arrays (with a branch for the pre-v0.99.0 scalar format, "format has been changed in AdguardHome v0.99.0") [M1]. |
| API | `GET /control/stats` (also the connection test) [M1]. |
| Auth | Credentials are injected into the URL (`http://user:pass@host`) rather than a header [M1]. |
| Config | `url`, `username`, `password`. No time range, no top lists, no protection state. |
| Refresh | Heimdall's tile refresh is core-app behaviour; **not verified**. |

### 1.6 Cross-tool matrix and what it means

| Metric | Homarr | Homepage | Glance | Dashy | Heimdall |
|---|---|---|---|---|---|
| Queries total | ✔ | ✔ | ✔ | ✔ | ✔ |
| Blocked count | ✔ (`blocked_filtering` series) | ✔ (`num_blocked_filtering`) | – (percent only) | ✔ (**sum of 4 counters**) | ✔ (`blocked_filtering` series) |
| Blocked % | ✔ | – | ✔ | – | – |
| Avg processing time | – | ✔ | ✔ | – | – |
| Safe-browsing / parental / safe-search | – | ✔ (summed as "filtered") | – | ✔ (donut slices) | – |
| Protection state | ✔ | – | – | ✔ (dns-info) | – |
| Enabled-rules count | ✔ (summed) | – | – | ✔ (per list) | – |
| Top blocked domains | – | – | ✔ (5) | ✔ (N) | – |
| Top queried domains | – | – | – | ✔ (N) | – |
| Top clients | – | – | – | – | – |
| Upstream stats | – | – | – | ✔ (list, not stats) | – |
| Query-log tail | – | – | – | – | – |
| 24 h graph | – | – | ✔ (8 bars) | – | – |
| Toggle protection | ✔ (separate widget, permission-gated) | – | – | – | – |
| Self-signed TLS option | trusted-CA store | – | ✔ (`allow-insecure`) | ✔ (`allowInsecure`, proxied) | – |
| Time range option | – | – | – | – | – |
| Refresh option | ✔ (10 s default) | – | 10 min default (shared `cache:` property) | ✔ (opt-in) | n/v |

Observations that shape the design:

1. **Nobody defines "blocked" the same way.** Four of five use the filter-only counter family (`num_blocked_filtering` or the `blocked_filtering[]` series); Dashy sums all four counters; Homepage reports the other three as a separate "filtered" number. InSpotter states its definition on the tile (tooltip with the breakdown) — see §3.2.
2. **Nobody shows top clients, protection-paused remaining time, or a time-range option.** Top clients is the metric an operator most often wants after the headline numbers ("who is making 40 % of the queries?"), and costs nothing extra (same `/control/stats` response).
3. **Every tool that calls `/control/stats` ignores `time_units`, except Homarr**, which branches on it; Glance hard-codes 24 hourly points [G1] (Dashy's filter-status and dns-info widgets do not use `/stats` at all). The window semantics (§2.4) are the main correctness trap.
4. **Auth failure handling is absent everywhere.** None of the tools avoids hammering AdGuard with a wrong password; AdGuard's IP lockout (§2.3) makes that a real operational hazard for a server-side poller.

---

## 2. API contract

Base: `{adguardBaseUrl}/control/…`. The OpenAPI document declares `servers: [{url: '/control'}]` and one security scheme `basicAuth` (`type: http, scheme: basic`) [S1]. Retrieved 2026-12-11; latest AdGuard Home release at retrieval is **v1.0.2** [S10]; the newest OpenAPI changelog section is v1.0.1 [S2].

### 2.1 Endpoints used (and considered)

| Endpoint | Method | Used in | Notes |
|---|---|---|---|
| `/control/status` | GET | **v1** (every refresh; also the connection probe/test) | `ServerStatus`: `version`, `language`, `dns_addresses[]`, `dns_port`, `http_port`, `protection_enabled`, `protection_disabled_duration` (ms), `dhcp_available`, `running`, `start_time` (Unix ms, optional) [S1][S8]. |
| `/control/stats` | GET | **v1** (every refresh) | `Stats`; optional query `recent` = lookback in ms, multiple of 1 h, ≤ `statistics.interval` [S1][S4]. |
| `/control/stats/config` | GET | **v1** (cached 5 min; the only reliable "statistics disabled" signal — §2.4) | `{enabled, interval (ms), ignored[], ignored_enabled}` [S1]. Missing (404) on servers older than v0.107.27 → treat as enabled. |
| `/control/querylog` | GET | not in v1 | `{oldest, data: QueryLogItem[]}`; params `older_than`, `offset`, `limit` (**default 500**), `search`, `reason[]` [S1]. |
| `/control/protection` | POST | not in v1 | Body `{enabled: bool, duration?: uint64 ms}` — duration only with `enabled: false` [S1]. |
| `/control/filtering/status` | GET | not in v1 (v1.1 candidate: enabled-rules count) | `{enabled, interval, filters[{id,name,url,enabled,rules_count,last_updated}], whitelist_filters[], user_rules[]}`; `filters` may be `null` [S1][H2]. |
| `/control/dns_info` | GET | no | Upstreams / DNS config (Dashy only) [D4]. |
| `/control/dhcp/status` | GET | out of scope | Not `/control/dhcp` — that path does not exist in the spec [S1]. |
| `/control/login` | POST | no | Session-cookie login, body `{name, password}`; Basic auth is accepted on every endpoint, so a cookie jar is unnecessary [S1][S5]. |

### 2.2 Authentication

- **HTTP Basic only** for API clients: the spec's single security scheme is `basicAuth`; `Login` (cookie session for the web UI) carries only `name` and `password`. There is **no API key, bearer token, OAuth or second factor** in the spec [S1]. (Absence in the OpenAPI document is the evidence; no source states "no 2FA" explicitly.)
- Auth is **optional in AdGuard**: the middleware skips authentication per request when no web users are configured (`needsAuthentication` ⇒ `len(users) != 0`) [S5]; Dashy treats the credentials as optional for the same reason [D5]. So `username`/`password` may be absent. (GL.iNet-style deployments swap in a different auth middleware — out of scope.)
- Server side (`userFromRequestBasicAuth`): `r.BasicAuth()` → look up user → verify password. An unauthenticated `/control/*` request gets **401 with an empty body**; only `/` and `/index.html` redirect (302 → `login.html`) [S5]. A reverse proxy in front (SSO page, http→https redirect) can therefore return 200 HTML or 3xx instead — the client must treat "not JSON / not AdGuard-shaped" as a distinct error.

### 2.3 The login rate limiter (operationally important)

From `authhttp.go` / `authratelimiter.go` / `config.go` [S5][S6][S7]:

- Every **failed Basic-auth attempt increments a per-IP counter** keyed on the **TCP peer address (`RemoteAddr`)**, not on `X-Forwarded-For` (the source comment cites AdGuardHome issue 2799).
- The counter lives for `failedAuthTTL = 1 minute` from the **first** failure (`until` is not extended by later failures until the limit is reached); an attempt after that minute starts from zero. Defaults: `auth_attempts: 5`, `block_auth_min: 15` (read from `config.go`) — so **5 failed attempts from one IP within about a minute block that IP for 15 minutes** [S6][S7].
- While blocked, `userFromRequestBasicAuth` returns an error **even for correct credentials**, so the request falls through to **401** (not 429; 429 + `Retry-After` is only returned by `POST /control/login`) [S5]. Attempts made while blocked do not extend the block (`check` runs before the deferred `inc`).
- A successful Basic attempt resets the counter (`rateLimiter.remove`). The limiter can also be a no-op (`emptyRateLimiter`) [S6]; which one applies when was not traced.

Consequences for the widget:

1. A single wrong-password poller at one request per minute does **not** trip the limiter (the counter expires before the next attempt). The hazard is **bursts**: several AdGuard widgets or ranges on one board, two parallel calls per widget (`/status` + `/stats`), and several browsers or tabs polling at once can land 5 failures inside a minute. If InSpotter reaches AdGuard through a reverse proxy, the **proxy's** IP is what gets blocked, which can lock real operators out of the admin UI. Homarr's `Promise.all` of three calls [H1] triples the burn per poll.
2. **Design rules:** probe an unproven connection with `/control/status` alone and share that probe between widgets (in-flight de-duplication per connection); cache `auth_failed` for 15 min (keyed by connection version, so editing the connection retries immediately) — long enough to ride out a block and keep AdGuard's log quiet; never retry a 401 within the same request.
3. The tile cannot distinguish "wrong password" from "currently blocked", so its copy says both (§3.4).

### 2.4 `GET /control/stats` response

Illustrative fixture (shape per `Stats` schema [S1] and `StatsResp` in `unit.go` [S3]; **not captured from a live instance** — the plan requires capturing real fixtures, §5.1):

```json
{
  "time_units": "hours",
  "num_dns_queries": 52800,
  "num_blocked_filtering": 11250,
  "num_replaced_safebrowsing": 12,
  "num_replaced_safesearch": 340,
  "num_replaced_parental": 0,
  "avg_processing_time": 0.0132,
  "top_queried_domains": [{ "example.com": 1204 }, { "api.github.com": 998 }],
  "top_blocked_domains": [{ "ads.tracker.net": 800 }, { "metrics.example.org": 411 }],
  "top_clients": [{ "192.168.1.20": 9800 }, { "192.168.1.31": 7200 }],
  "top_upstreams_responses": [{ "https://dns.cloudflare.com/dns-query": 30100 }],
  "top_upstreams_avg_time": [{ "https://dns.cloudflare.com/dns-query": 0.021 }],
  "dns_queries":           [2100, 2240, 1980, 0, 0, 1750],
  "blocked_filtering":     [ 400,  510,  380, 0, 0,  300],
  "replaced_safebrowsing": [   0,    1,    0, 0, 0,    0],
  "replaced_parental":     [   0,    0,    0, 0, 0,    0]
}
```
(real arrays have one entry per hour/day of the window; shortened here.)

Field semantics:

| Field | Type / unit | Notes |
|---|---|---|
| `time_units` | `"hours"` \| `"days"` | See window rule below [S3]. |
| `num_dns_queries` | uint, count | Total over the **whole window**. |
| `num_blocked_filtering` | uint | Blocked by filter rules. **Excludes** safe-browsing/parental/safe-search: they are separate result types (`RFiltered`, `RSafeBrowsing`, `RSafeSearch`, `RParental`), counted separately in `dataFromUnits` (totals) and `fillCollectedStats` (series) [S3]. |
| `num_replaced_safebrowsing` / `_parental` | uint | Blocked by safe-browsing / parental-control modules. |
| `num_replaced_safesearch` | uint | Safe-search results. The OpenAPI text says "blocked by safesearch module" [S1]; the counter name (`replaced_*`) and result type (`RSafeSearch`) suggest a rewrite to the safe variant — **treated as a rewrite, not verified on a live instance**. **No per-bucket safesearch series exists** — only this counter. |
| `avg_processing_time` | float, **seconds** | "Average time in seconds on processing a DNS request" [S1]. Homepage and Glance multiply by 1000 [P2][G1]. It is an average of the hourly unit averages (non-zero units only), not weighted by query count [S3] — good enough for a tile, so do not present it as exact. |
| `top_queried_domains`, `top_blocked_domains`, `top_clients` | `[{ "<key>": count }, …]` | Array of single-key objects (`TopArrayEntry` has `additionalProperties: number`) [S1]. Server caps each at **100** entries (`maxDomains`/`maxClients` = 100) [S3]. Glance and Dashy take the first N, i.e. rely on descending order; InSpotter sorts defensively. **Composition differs per list** (`unit.add` [S3]): `top_queried_domains` counts only **unfiltered** (allowed) queries (`RNotFiltered`); `top_blocked_domains` counts every other result — filtering, safe-browsing, parental **and safe-search**; `top_clients` counts all queries per client ID (the client's "primary ID", not necessarily an IP; names need `/control/clients`, not v1). Consequence: shares must not be computed against `num_dns_queries` or InSpotter's `blocked` — see §3.2. |
| `top_upstreams_responses`, `top_upstreams_avg_time` | same shape; avg in seconds | Added in v0.107.36, max 100 [S1][S2]. Not used in v1. |
| `dns_queries`, `blocked_filtering`, `replaced_safebrowsing`, `replaced_parental` | `uint[]` | One element per bucket (`time_units`), oldest → newest. |

**Window rule (correctness trap).** `fillCollectedStats` emits `hours` buckets while `size/24 ≤ 7` (integer division, so up to 191 hours) and switches to `days` buckets from 192 hours (8 days) on (`daysCount := size/24; if daysCount > 7 → days`) [S3]. Buckets are aligned to UTC hours/days. The window itself is `statistics.interval` (default **1 day**, `config.go` default `Interval: 1 * timeutil.Day` for stats; query log defaults to 90 days) [S7], optionally narrowed by `?recent=`:

- `recent` is **milliseconds, a whole number of hours, ≥ 1 h and ≤ the configured interval**, else HTTP 400 [S4]. Added in **v0.107.72** [S2].
- Older servers presumably ignore the unknown parameter (not verified) and return the whole interval — so the client must read the real window from the response, not trust the request.
- **Statistics disabled cannot be inferred from `/control/stats`.** Current source rejects an interval under 1 h (`validateIvl` in `internal/stats/stats.go` [S3b]), and `handleStats` never reads the `enabled` flag [S4], so a disabled instance still returns window-length arrays (zero-filled or holding old data) — indistinguishable from "no traffic yet". The `getData(0)` branch that returns empty arrays with `time_units: "days"` is only reachable on legacy servers that accepted interval 0. The reliable signal is `enabled` from `GET /control/stats/config` (O(1); `GetStatsConfigResponse.enabled` [S1]); empty arrays are treated as an additional "off" hint only. `getData` can also fail with HTTP 500 "Couldn't get statistics data" when the stats database is unavailable → map to `unreachable`-class failure, not an empty tile.
- Hours mode: window = `dns_queries.length` hours. Days mode: the **last bucket is the current, partial UTC day** and the series covers `(days−1)·24 + hoursInCurrentDay` hours, while the `num_*` totals are summed over the whole window — so in days mode `sum(series)` ≠ `num_*`. The tile therefore draws the series only as a shape and takes all totals from `num_*`.

### 2.5 `GET /control/status`

`protection_enabled: bool`; `protection_disabled_duration: int64` = **remaining** milliseconds of a temporary pause, `max(0, time.Until(disabledUntil))`, 0 when not paused [S8] (spec property was misnamed `protection_disabled_until` until the v0.107.79 fix [S2]; the wire name is `protection_disabled_duration`). `version` (e.g. `v1.0.2`) identifies the server. Cost: see §2.7.

### 2.6 Version differences (0.107 → current)

Source: [S2] unless noted.

| Version | Change | Relevance |
|---|---|---|
| v0.99 | "incompatible API changes" [S2]; stats arrays instead of scalars (Heimdall still carries the legacy branch) [M1] | Floor; InSpotter does not support scalar format. |
| v0.107.14 | Breaking: JSON request bodies must be sent with `Content-Type: application/json` | Only for a future `POST /control/protection`. |
| v0.107.15 | State-changing POSTs without body must not send `Content-Type` | Only for future mutations (`stats_reset`, `querylog_clear`). Not relevant to GET. |
| v0.107.27 | `POST /control/protection`, `protection_disabled_duration` in `/status`, `GET/PUT /control/stats/config`; `stats_info` deprecated | `protection_disabled_duration` missing on older servers → treat as 0/unknown. |
| v0.107.36 | `top_upstreams_responses`, `top_upstreams_avg_time` | Optional in parser. |
| v0.107.70 | `start_time` in `/status` | Optional. |
| v0.107.72 | `?recent=` on `/stats`; `ignored_enabled` | Gated feature (`range` option, §3.3). |
| v0.107.77 | `reason[]` filter on `/querylog` | Not used. |
| v0.107.78 | The changelog says `interval` "can now be any integer between 0 and 8760 (365 days)" without naming the APIs ("the aforementioned APIs"); the spec documents stats `interval` in **milliseconds**, and current `stats.go` rejects < 1 h and > 365 d [S3b] | Units and lower bound conflict between sources; windows other than 1/7/30/90 d exist → derive labels from the response, never from config. |
| v0.107.79 | Spec fixes (property names) | None on the wire. |
| v1.0.0 | Removes deprecated APIs: `stats_info`, `stats_config`, `querylog_info`, `querylog_config`, `blocked_services/list`, … | None of the endpoints used by v1 are removed. |
| v1.0.1 | New `PUT /control/safebrowsing`, `PUT /control/parental`; querylog limits documented | None. |

Compatibility policy: **lenient parsing** (the OpenAPI `Stats` schema declares no required fields, `dhcp_available` is optional in practice [S8]) — every field is optional with a safe default, unlike Homarr's strict schema [H2]. Official support statement: AdGuard Home ≥ v0.107.27 and 1.x; older may work but untested.

### 2.7 Cost of each call

| Call | Cost | Policy |
|---|---|---|
| `/control/status` | Cheap but not free: reads the config under a lock, but `handleStatus` also collects DNS addresses (enumerating network interfaces when the bind host is unspecified, which can fail with HTTP 500) and asks the DNS server for the protection state [S8]. | Every refresh; also the probe. Treat 5xx as `unreachable`-class. |
| `/control/stats` | `getData` loads one DB unit per **hour** of the window (the current unit is in memory), merges per-unit maps and keeps the top 100 [S3]. Cost grows with window length; trivial at the default 24 units, higher at 90 days (2160 units). | Every refresh (cached 30 s). `range` option bounds the cost with `?recent=`. |
| `/control/stats/config` | O(1). | v1: cached 5 min per connection; the exact "statistics disabled" signal. |
| `/control/filtering/status` | Returns every list **and every user rule** — can be large. | v1.1 only, cached ≥ 5 min. |
| `/control/querylog` | Reads memory buffer then log files; default `limit` is 500 [S1]. | Not in v1; any future use must pass an explicit small `limit`. |

### 2.8 Gotchas

1. **Subpath / reverse proxy.** The spec is root-relative (`servers: /control`) [S1]; AdGuard itself has no base-path setting (inference — none appears in the spec), so a subpath exists only if a proxy strips it. The connection's base URL must **keep its path**: join `control/stats` relative to a trailing-slash base (`new URL("/control/stats", base)` would drop `/adguard/`).
2. **HTTPS with a self-signed or private-CA certificate** is common (AdGuard can terminate TLS itself); Glance ships `allow-insecure` [G2], Homarr a trusted-CA store [H1]. The connection needs a per-connection `allowInsecure` flag (same as the existing `CPANEL_*` credentials) [repo: `src/lib/crypto/credentials.ts`].
3. **Redirects drop credentials.** `src/lib/net/feed-fetch.ts` follows redirects by hand and withholds caller headers when the origin changes. An `http://` URL redirected by AdGuard/proxy to `https://` therefore arrives **without** `Authorization` and shows up as 401. The error copy for 401 after a redirect should hint "use the final https URL".
4. **Plain HTTP on the LAN is common** — TLS is an optional AdGuard setting (`/control/tls/*` in the spec [S1]), and the instance usually sits on a private address, so private ranges must be reachable for connections regardless of the feeds' `DASHBOARD_FEEDS_BLOCK_PRIVATE` policy (see §4.7).
5. **Rate limiter** — §2.3.
6. **Top lists are capped at 100 and the response contains all of them every time** (up to 3 × 100 entries + upstream lists ≈ 15–25 KB) — cache the full snapshot per connection and slice to the widget's `limit` in the resolver, the way the RSS widget does [repo: `dashboard-widget-data.ts` RSS case].
7. **2FA / API keys:** neither appears in the spec (§2.2). The spec also defines no read-only role (the `ProfileInfo` schema has only name, language, theme [S1]), so assume any AdGuard user can change settings; the connection form should say "use a dedicated AdGuard user; InSpotter only issues GET requests".

---

## 3. Proposed widget

### 3.1 Kind and catalogue entry

| | |
|---|---|
| Kind | `ADGUARD_HOME` |
| Title / description (en) | "AdGuard Home" / "DNS queries and blocking from your AdGuard Home — blocked share, response time, query graph and top lists." |
| Icon | `ri-shield-check-line` |
| Sizes | default 4 × 3, min 2 × 2, max 12 × `GRID_MAX_WIDGET_ROWS`, `needsServerData: true` |
| Section link | none (it is an external system; no internal section) |

One kind, because every block comes from the same two responses and a second kind would duplicate the connection/refresh/error handling and cost another enum migration plus three locale sets. The exposed `show*` toggles let one board carry several tiles with different focus (e.g. a 2 × 2 headline tile and a 6 × 4 top-lists tile on the same connection share one cache entry).

### 3.2 Metrics

| Metric | Source | Formula / display |
|---|---|---|
| Queries | `num_dns_queries` | Locale number; compact notation (12.3k) at the compact tier. |
| Blocked | `num_blocked_filtering + num_replaced_safebrowsing + num_replaced_parental` | Tooltip/breakdown: "Filters N · Safe Browsing N · Parental N". |
| Blocked % | `blocked / queries × 100` | One decimal; `—` when queries = 0. |
| Safe Search enforced | `num_replaced_safesearch` | Breakdown only; **not** counted as blocked. |
| Avg response time | `avg_processing_time × 1000` | ms, 1 decimal below 10 ms, integer above. `—` when 0 queries. |
| Protection | `/status.protection_enabled`, `protection_disabled_duration` | Chip: On / **Off** / **Paused · resumes in N min**. Off/paused is the one condition that deserves colour (it is why blocking silently stops). |
| Window | derived from `time_units` + array length | Caption "Last 24 h" / "Last 7 d" / "Last 90 d" (from the response, not the config). |
| Version | `/status.version` | Footer, wide tiles only. |
| Query graph | `dns_queries[]`, `blocked_filtering[]`, `replaced_safebrowsing[]`, `replaced_parental[]` | Stacked bars per bucket: allowed (queries − blocked) and blocked. |
| Top blocked / queried / clients | `top_*` | `limit` rows (default 5, max 20 via the shared `listLimitField`); count + share of **its own list's population** (§2.4): top queried ÷ allowed queries (`queries − blocked − safeSearch`), top blocked ÷ (`blocked + safeSearch`), top clients ÷ `queries`. The share is shown only when that denominator is > 0. |

### 3.3 Configuration (Zod, all fields defaulted so `{}` parses)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `title` | optional string ≤ 60 | – | existing `titleField`. |
| `connectionId` | `string \| null` | `null` | Foundation connection (kind AdGuard Home). `null` = "not configured" tile (like RSS with an empty URL). The widget stores the id **only** — never a URL or secret. |
| `range` | `"instance" \| "24h" \| "7d" \| "30d"` | `"instance"` | Time window. `instance` sends no `recent` (works on every version). Others send `?recent=` (≥ v0.107.72); on HTTP 400 or a response window longer than requested the tile falls back to the instance window and says so. |
| `showGraph` | boolean | `true` | Query bars (size-gated, §3.5). |
| `showTopBlocked` | boolean | `true` | |
| `showTopClients` | boolean | `false` | |
| `showTopQueried` | boolean | `false` | |
| `limit` | int 1–20 | `5` | Rows per top list (shared `listLimitField`). |

Deliberately **not** configurable: refresh interval (the board polls once per minute for every widget — `REFRESH_INTERVAL_MS = 60_000` in `dashboard-view.tsx`; a per-widget interval would need per-widget polling plumbing the board does not have), colour scheme, layout, units.

### 3.4 States (typed payload, never a raw thrown message)

The resolver never lets an expected failure throw (a thrown error renders as the raw, untranslated `error.message` via `DashboardWidgetError`). The payload carries a typed `status` that the tile renders with i18n copy; the message never contains the URL or an upstream response body.

| State | Payload | Tile |
|---|---|---|
| Not configured | `data: null` | "Choose an AdGuard Home connection in the widget settings." (plus, if the workspace has no AdGuard connection, a link to where connections are managed — foundation route). |
| Connection deleted | `status:"unavailable", reason:"connection_missing"` | "The saved connection was removed. Pick another one in the widget settings." |
| Auth failed | `reason:"auth_failed"` | "AdGuard Home rejected the saved credentials — or has temporarily blocked this server after too many failed attempts (15 min by default). Check the connection." Cached 15 min (§2.3). |
| Unreachable | `reason:"unreachable"` | "Can't reach AdGuard Home. Check the address and that it is running." Cached 2 min. |
| Timeout | `reason:"timeout"` | "AdGuard Home did not answer in time." Cached 2 min. |
| TLS | `reason:"tls"` | "The certificate is not trusted. Use a trusted certificate or enable the self-signed option in the connection." |
| Blocked by SSO | `reason:"sso_blocked"` | See §7.2: redirect to a login flow, or a proxy's own 401/403 page. Cached 2 min. |
| Not AdGuard | `reason:"not_adguard"` | "The address answered, but not like AdGuard Home. Check the URL, including any path prefix." (HTML/login page, redirect, JSON without `version`+`dns_port`.) |
| Address refused | `reason:"address_blocked"` | "This address is not allowed." (SSRF policy.) |
| Statistics off | `status:"ok", statsEnabled:false` (from `/control/stats/config`, §2.4; empty arrays on a legacy server also count) | Protection chip still shown; body: "Statistics are turned off in AdGuard Home." (no stale or zero numbers). |
| No traffic yet | `status:"ok"`, queries = 0 | Zeroes, blocked % `—`, "No queries in this period yet." |
| Stale | – | Not in v1 (Open question Q5): an error replaces the tile until the next successful refresh. |

### 3.5 Rendering by size

The tile body already provides `@container/widget` (`dashboard-widget-frame.tsx`: "a container query context so a widget can adapt to its own tile width") — width queries need no framework change. Height cannot be queried (`container-type: inline-size`), so `WidgetBody` additionally passes the grid size to this widget: `<AdguardHomeWidget data={payload.data} size={{ w: widget.w, h: widget.h }} />`; `widget.w/h` are already merged with the optimistic layout (`applyLayout`). The tile derives a **tier**:

Body height ≈ `72·h + 16·(h−1) − 61` px (row height 72, gap 16 from `grid.ts`; header + padding ≈ 61): h2 ≈ 99 px, h3 ≈ 187 px, h4 ≈ 275 px, h5 ≈ 363 px.

| Tier | Condition | Content |
|---|---|---|
| **compact** | `w < 3` or `h < 3` (min 2 × 2) | One headline: **blocked %** (large) + "N of M queries blocked" + protection chip *only when not On*. Nothing else; no graph, no lists. |
| **standard** | default 4 × 3 | Stat row (Queries · Blocked · Blocked % · Avg time), protection chip + window caption, bar graph strip (~48 px) if `showGraph`. One top list (the first enabled of blocked → clients → queried) only when `h ≥ 4`. |
| **large** | `w ≥ 6 and h ≥ 4` | Stat row, taller graph (~96 px) with peak-bucket text, then enabled top lists side by side (2 columns at `@2xl`, 3 at `@4xl`), version in the footer. |

Rules: priority order when height is short — headline stats, protection, graph, lists; the body is `overflow-auto`, but nothing important may be the part that scrolls. Graph is inline SVG (the repo draws charts by hand; `ui/time-series-chart.tsx` is a line chart tied to the server page's legend/axis model, so reuse is not worth the coupling) with `role="img"` and an `aria-label` carrying the summary ("Peak: 14:00 – 1,203 queries, 21 % blocked") — colour is never the only carrier. Counts/ms use `useFormatter()` from next-intl so ru/lv get their separators. Domain/IP strings are third-party data: rendered as text only, `truncate`, never as links.

### 3.6 Polling and caching

| Layer | Value |
|---|---|
| Browser | Existing board poll, 60 s, paused when the tab is hidden (`dashboard-view.tsx`). No per-widget timer. |
| Server snapshot cache | key = `connectionId + connection.version + rangeHours`; success TTL **30 s** (≈ one poll, so a second browser/tab or a second widget on the same connection shares one upstream request), in-flight de-duplication. |
| Failure TTLs | network/timeout/TLS/not_adguard/sso_blocked: **2 min** (same as RSS); `auth_failed`: **15 min** (key includes connection version → editing the connection retries immediately); `address_blocked`: until the connection changes. |
| Request timeout | **4 s** hard wall for the whole snapshot (the board resolves all widgets with one `Promise.all`, **and so does the initial server render**, so one slow AdGuard delays every tile and the page). Error TTL makes the next load instant. |
| Calls | proven connection: `/status` + `/stats` in parallel (2 requests / 30 s at most per connection+range) plus `/stats/config` (own 5-min cache entry per connection, so ≈ 1 request / 5 min). Unproven (first call, or after auth failure expired): `/status` alone first. |

### 3.7 What NOT to build (v1)

- **Protection toggle / "pause for N min".** Needs a mutating route outside the read-only `GET /api/dashboards/:id/data`, a permission decision (who on a workspace may disable DNS filtering?), activity-log entries, CSRF/idempotency handling and cache invalidation. Homarr gates this behind a separate widget and an "interact" permission [H4][H7]. If wanted later: separate kind `ADGUARD_HOME_CONTROLS` or an explicit action on the tile, designed with the foundation's permission model; the API call is `POST /control/protection` (§2.1).
- **Query-log tail.** Privacy-sensitive (shows what each household member browses), heavier on the server, and no prior-art tool ships it. If added: opt-in block, explicit `limit ≤ 20`, no `search`.
- Upstream stats, DHCP, filter-list status/rules count (v1.1: one cached `/filtering/status`), clients with names, per-widget refresh interval, multi-instance aggregation (Homarr sums them), stats reset / clear log / any other mutation, cookie login (`/control/login`), history persisted in InSpotter's DB, alert-on-protection-off (a natural later integration with the Alerts section), support for AdGuard < v0.107.27 or the pre-v0.99 scalar format, link to the AdGuard UI (the stored base URL may be a LAN/docker address the browser cannot reach — see Q4).

---

## 4. Implementation plan

Assumes the shared foundation exists (other session). Every "foundation" item is collected in §4.7.

### 4.1 Files to create / change

Per-kind footprint was derived from where `YOUTUBE` appears in the repo (`widget-catalog.ts`, `widget-config-fields.tsx`, `widget-body.tsx`, `widget-kinds.ts`, `widget-payloads.ts`, `dashboard-widget-data.ts`, `validation/dashboards.ts`, `messages/{en,ru,lv}/dashboards.json`, `prisma/schema.prisma` + migration, four test files). If the foundation pre-wires an `ADGUARD_HOME` slot, the "change" rows below reduce to filling in the placeholders.

**Create**

| File | Purpose |
|---|---|
| `src/lib/dashboards/integrations/adguard-home/parse.ts` | Pure, lenient parsers: `parseStatus`, `parseStats`, `topEntries`, `foldSeries`, `blockedTotals`. No I/O. (Path to be aligned with the foundation's layout.) |
| `src/lib/dashboards/integrations/adguard-home/client.ts` | `fetchStatus` / `fetchStats` over the foundation's fetch helper; error mapping to `AdguardHomeFailure`. |
| `src/lib/dashboards/integrations/adguard-home/snapshot.ts` | `getAdguardHomeSnapshot` — cache, probe-then-fan-out, timeout, sorting. |
| `src/components/dashboards/widgets/adguard-home-widget.tsx` | The tile (tiers, states). |
| `src/components/dashboards/widgets/adguard-home-graph.tsx` | Inline-SVG stacked bar graph (small, pure). |
| `prisma/migrations/<ts>_dashboard_adguard_home_widget/migration.sql` | `ALTER TYPE "DashboardWidgetKind" ADD VALUE 'ADGUARD_HOME';` (same shape as `20261015120000_dashboard_feed_widgets`). |
| `tests/unit/dashboards/adguard-home/*.test.ts(x)` + `tests/unit/dashboards/fixtures/adguard-*.json` | §5. |

**Change**

| File | Change |
|---|---|
| `prisma/schema.prisma` | Add `ADGUARD_HOME` to `enum DashboardWidgetKind`; run `pnpm prisma generate` (`src/generated` is never hand-edited). |
| `src/lib/dashboards/widget-kinds.ts` | `WIDGET_KIND_SPECS.ADGUARD_HOME` (`default 4×3, min 2×2, max 12×GRID_MAX_WIDGET_ROWS, needsServerData: true`); append to `WIDGET_KIND_ORDER`. |
| `src/components/dashboards/widget-catalog.ts` | `ICONS.ADGUARD_HOME = "ri-shield-check-line"`. |
| `src/lib/validation/dashboards.ts` | `adguardHomeConfigSchema`, register in `WIDGET_CONFIG_SCHEMAS`, export `AdguardHomeConfig` type, `ADGUARD_HOME_RANGES`; connection ownership/kind check (foundation hook) on widget create/update. |
| `src/lib/dashboards/widget-payloads.ts` | Payload types (§4.3) + `WidgetPayload` union member. |
| `src/lib/services/dashboard-widget-data.ts` | `case "ADGUARD_HOME"` in `resolveOne`. |
| `src/components/dashboards/widgets/widget-body.tsx` | `case "ADGUARD_HOME"` passing `data` and `size={{ w: widget.w, h: widget.h }}`. |
| `src/components/dashboards/widget-config-fields.tsx` | `case "ADGUARD_HOME"` form: connection `TargetSelect` (options from `WidgetTargets`), range select, 4 checkboxes, `LimitField`. |
| `src/lib/services/dashboard-widget-targets.ts` | Add `adguardConnections: WidgetTargetOption[]` to `WidgetTargets` (list of the workspace's AdGuard connections; id + name only). |
| `src/messages/{en,ru,lv}/dashboards.json` | `kinds.ADGUARD_HOME.*` + `adguardHome.*` (§4.6). |
| `src/messages/{en,ru,lv}/validation.json` | Only if a new validation message is needed (`dashboard.connectionInvalid`, likely foundation-owned). |
| `tests/unit/validation/dashboards.test.ts`, `tests/unit/ui/dashboard-widget-config.test.tsx`, `tests/integration/api/dashboards.test.ts` | Extend for the new kind (§5). |

`src/lib/backup/serialization.ts` needs no edit (it uses `z.enum(DashboardWidgetKind)` from Prisma), but see Q6 on `connectionId` surviving backup/restore.

### 4.2 Credential shape needed from the foundation

```ts
// Encrypted at rest in the foundation's connection store; the widget never sees it.
type AdguardHomeConnectionSecret = {
  username?: string;   // absent when AdGuard auth is disabled
  password?: string;   // present iff username is present
};
// Non-secret connection fields (plain columns or JSON):
//   baseUrl: string          // http(s)://host[:port][/prefix] — prefix kept
//   allowInsecure: boolean   // accept self-signed / private-CA certificates
```
Precedent in the repo: `CredentialData` already has `allowInsecure?: boolean` on `CPANEL_*` (`src/lib/crypto/credentials.ts`). Non-ASCII passwords: encode `user:pass` as UTF-8 before base64 (`Buffer.from(\`${u}:${p}\`, "utf8")`); a colon in the password is legal (only the first colon separates).

### 4.3 Payload types (`widget-payloads.ts`)

```ts
export type AdguardHomeFailureReason =
  | "connection_missing" | "auth_failed" | "unreachable" | "timeout"
  | "tls" | "not_adguard" | "sso_blocked" | "address_blocked";

export interface AdguardHomeTopEntry {
  name: string;     // domain or client address — third-party text, render as text only
  count: number;
}

export interface AdguardHomeProtection {
  enabled: boolean;
  /** Remaining ms of a temporary pause; null when not paused or unknown (old servers). */
  pausedForMs: number | null;
}

export interface AdguardHomeSnapshot {
  status: "ok";
  version: string | null;
  protection: AdguardHomeProtection;
  /** `enabled` from GET /control/stats/config (true when that endpoint is
   *  missing, i.e. AdGuard < 0.107.27); also false for empty legacy arrays. */
  statsEnabled: boolean;
  /** The window the response really covers — never the requested one. */
  window: { unit: "hours" | "days"; points: number };
  /** Set when `range` was requested but the server could not honour it. */
  windowFallback: boolean;
  totals: {
    queries: number;
    blocked: number;            // filtering + safebrowsing + parental
    blockedByFilter: number;
    blockedSafeBrowsing: number;
    blockedParental: number;
    safeSearchEnforced: number; // not part of `blocked`
    blockedPercent: number | null;   // null when queries === 0
    avgProcessingMs: number | null;  // null when queries === 0
  };
  /** Oldest → newest, one entry per bucket; blocked includes all three block types. */
  series: { queries: number[]; blocked: number[] };
  topBlocked: AdguardHomeTopEntry[];   // resolver slices to config.limit
  topQueried: AdguardHomeTopEntry[];
  topClients: AdguardHomeTopEntry[];
  fetchedAt: string;                   // ISO
}

export interface AdguardHomeUnavailable {
  status: "unavailable";
  reason: AdguardHomeFailureReason;
}

/** Per-widget slice: lists the widget did not ask for are emptied server-side. */
export type AdguardHomeData = AdguardHomeSnapshot | AdguardHomeUnavailable;

// WidgetPayload union:
//   | { kind: "ADGUARD_HOME"; data: AdguardHomeData | null }   // null = not configured
```
`series`/lists the widget has switched off are emptied by the resolver so a tile with only a headline does not ship 300 list entries on every poll.

### 4.4 Zod config (`validation/dashboards.ts`)

```ts
export const ADGUARD_HOME_RANGES = ["instance", "24h", "7d", "30d"] as const;

const adguardHomeConfigSchema = z.object({
  title: titleField,
  connectionId: z.string().min(1).nullable().default(null),
  range: z.enum(ADGUARD_HOME_RANGES).default("instance"),
  showGraph: z.boolean().default(true),
  showTopBlocked: z.boolean().default(true),
  showTopClients: z.boolean().default(false),
  showTopQueried: z.boolean().default(false),
  limit: listLimitField,
});
// WIDGET_CONFIG_SCHEMAS.ADGUARD_HOME = adguardHomeConfigSchema
// export type AdguardHomeConfig = WidgetConfig["ADGUARD_HOME"];
```
`range → hours`: `{ "24h": 24, "7d": 168, "30d": 720 }`; `recent = hours × 3 600 000`.

### 4.5 Client and resolver signatures

```ts
// parse.ts — pure, never throws on missing fields
export function parseStatus(raw: unknown): ParsedStatus | null;   // null ⇒ not_adguard
export function parseStats(raw: unknown): ParsedStats;            // lenient, safe defaults
export function topEntries(raw: unknown, max?: number): AdguardHomeTopEntry[]; // flatten [{k:v}], sort desc, drop non-finite
export function blockedTotals(stats: ParsedStats): AdguardHomeSnapshot["totals"];
export function foldSeries(stats: ParsedStats): AdguardHomeSnapshot["series"];

// client.ts — foundation fetch helper injected for testability
export interface AdguardHomeEndpoint {
  baseUrl: URL;
  username?: string;
  password?: string;
  allowInsecure: boolean;
}
export class AdguardHomeError extends Error {
  readonly reason: AdguardHomeFailureReason;
}
export function fetchStatus(ep: AdguardHomeEndpoint, signal: AbortSignal): Promise<ParsedStatus>;
export function fetchStats(
  ep: AdguardHomeEndpoint,
  opts: { recentHours?: number },
  signal: AbortSignal,
): Promise<ParsedStats>;
/** `null` when the endpoint is missing (HTTP 404, AdGuard < 0.107.27). */
export function fetchStatsConfig(
  ep: AdguardHomeEndpoint,
  signal: AbortSignal,
): Promise<{ enabled: boolean } | null>;

// snapshot.ts
export function getAdguardHomeSnapshot(
  workspaceId: string,
  connectionId: string,
  rangeHours: number | null,
): Promise<AdguardHomeSnapshot | AdguardHomeUnavailable>;     // never rejects for expected failures
export function clearAdguardHomeCache(): void;                // tests

// dashboard-widget-data.ts
case "ADGUARD_HOME": {
  const config = parseWidgetConfigOrDefaults("ADGUARD_HOME", widget.config);
  if (!config) return { error: "ADGUARD_HOME_CONFIG_INVALID" };
  if (!config.connectionId) return { kind: "ADGUARD_HOME", data: null };
  const result = await getAdguardHomeSnapshot(workspaceId, config.connectionId, rangeHours(config.range));
  return { kind: "ADGUARD_HOME", data: sliceForWidget(result, config) };
}
```
`getAdguardHomeSnapshot` algorithm: (1) load the connection via foundation scoped by `workspaceId` (missing → `connection_missing`); (2) cache lookup by `connectionId:version:rangeHours`; (3) if the connection was last seen healthy → `Promise.all([status, stats, statsConfig (own 5-min cache)])`, else `status` first then the rest (a 404 from `/stats/config` ⇒ `statsEnabled: true`); (4) request `?recent=` when `rangeHours` is set; on HTTP 400 retry once without it and set `windowFallback`; if the response window is longer than requested set `windowFallback`; (5) build the snapshot (sorted tops, folded series, window from `time_units` and array length, `statsEnabled` from `/stats/config`); (6) cache by outcome TTL (§3.6). Endpoint URLs are built **relative to the base URL with its path preserved** (`new URL("control/stats", withTrailingSlash(base))`).

### 4.6 i18n keys (`dashboards` namespace; en is the base, ru/lv translated; **lv needs a native review**)

| Key | en | ru | lv |
|---|---|---|---|
| `kinds.ADGUARD_HOME.title` | AdGuard Home | AdGuard Home | AdGuard Home |
| `kinds.ADGUARD_HOME.description` | DNS queries and blocking from your AdGuard Home — blocked share, response time, query graph and top lists. | DNS-запросы и блокировки из вашего AdGuard Home: доля блокировок, время ответа, график запросов и топы. | DNS vaicājumi un bloķēšana no jūsu AdGuard Home: bloķēto īpatsvars, atbildes laiks, vaicājumu grafiks un topi. |
| `adguardHome.connectionLabel` | Connection | Подключение | Savienojums |
| `adguardHome.noConnectionOption` | Choose a connection | Выберите подключение | Izvēlieties savienojumu |
| `adguardHome.rangeLabel` | Time range | Период | Periods |
| `adguardHome.range.instance` | As configured in AdGuard Home | Как настроено в AdGuard Home | Kā iestatīts AdGuard Home |
| `adguardHome.range.24h` | Last 24 hours | Последние 24 часа | Pēdējās 24 stundas |
| `adguardHome.range.7d` | Last 7 days | Последние 7 дней | Pēdējās 7 dienas |
| `adguardHome.range.30d` | Last 30 days | Последние 30 дней | Pēdējās 30 dienas |
| `adguardHome.rangeHint` | Shorter ranges need AdGuard Home 0.107.72 or newer and cannot exceed its statistics retention. | Более короткие периоды требуют AdGuard Home 0.107.72 или новее и не могут превышать срок хранения статистики. | Īsāki periodi prasa AdGuard Home 0.107.72 vai jaunāku un nevar pārsniegt statistikas glabāšanas laiku. |
| `adguardHome.showGraphLabel` | Show the query graph | Показывать график запросов | Rādīt vaicājumu grafiku |
| `adguardHome.showTopBlockedLabel` | Show top blocked domains | Показывать самые блокируемые домены | Rādīt visvairāk bloķētos domēnus |
| `adguardHome.showTopClientsLabel` | Show top clients | Показывать самых активных клиентов | Rādīt aktīvākos klientus |
| `adguardHome.showTopQueriedLabel` | Show top queried domains | Показывать самые запрашиваемые домены | Rādīt visbiežāk pieprasītos domēnus |
| `adguardHome.statQueries` | Queries | Запросы | Vaicājumi |
| `adguardHome.statBlocked` | Blocked | Заблокировано | Bloķēti |
| `adguardHome.statBlockedPercent` | Blocked share | Доля блокировок | Bloķēto īpatsvars |
| `adguardHome.statAvgTime` | Avg. response | Ср. время ответа | Vid. atbildes laiks |
| `adguardHome.blockedOf` | {blocked} of {queries} queries blocked | Заблокировано {blocked} из {queries} запросов | Bloķēti {blocked} no {queries} vaicājumiem |
| `adguardHome.breakdown` | Filters {filters} · Safe Browsing {safeBrowsing} · Parental {parental} · Safe Search enforced {safeSearch} | Фильтры {filters} · Безопасный просмотр {safeBrowsing} · Родительский контроль {parental} · Безопасный поиск применён {safeSearch} | Filtri {filters} · Droša pārlūkošana {safeBrowsing} · Vecāku kontrole {parental} · Droša meklēšana piemērota {safeSearch} |
| `adguardHome.windowHours` | {count, plural, one {Last # hour} other {Last # hours}} | {count, plural, one {Последний # час} few {Последние # часа} many {Последние # часов} other {Последние # часа}} | {count, plural, zero {Pēdējās # stundas} one {Pēdējā # stunda} other {Pēdējās # stundas}} |
| `adguardHome.windowDays` | {count, plural, one {Last # day} other {Last # days}} | {count, plural, one {Последний # день} few {Последние # дня} many {Последние # дней} other {Последние # дня}} | {count, plural, zero {Pēdējās # dienas} one {Pēdējā # diena} other {Pēdējās # dienas}} |
| `adguardHome.windowFallback` | Showing AdGuard Home's own window | Показан период, заданный в AdGuard Home | Rādīts paša AdGuard Home periods |
| `adguardHome.protection.on` | Protection on | Защита включена | Aizsardzība ieslēgta |
| `adguardHome.protection.off` | Protection off | Защита выключена | Aizsardzība izslēgta |
| `adguardHome.protection.paused` | Paused · resumes in {minutes} min | Приостановлена · возобновится через {minutes} мин | Apturēta · atsāksies pēc {minutes} min |
| `adguardHome.topBlocked` | Top blocked | Чаще всего блокируются | Visbiežāk bloķētie |
| `adguardHome.topQueried` | Top queried | Чаще всего запрашиваются | Visbiežāk pieprasītie |
| `adguardHome.topClients` | Top clients | Самые активные клиенты | Aktīvākie klienti |
| `adguardHome.graphLabel` | Queries over time | Запросы по времени | Vaicājumi laikā |
| `adguardHome.graphPeak` | Peak: {time} – {queries} queries, {percent} blocked | Пик: {time} – {queries} запросов, заблокировано {percent} | Maksimums: {time} – {queries} vaicājumi, bloķēti {percent} |
| `adguardHome.version` | AdGuard Home {version} | AdGuard Home {version} | AdGuard Home {version} |
| `adguardHome.notConfigured` | Choose an AdGuard Home connection in the widget settings. | Выберите подключение к AdGuard Home в настройках виджета. | Logrīka iestatījumos izvēlieties AdGuard Home savienojumu. |
| `adguardHome.noQueries` | No queries in this period yet. | В этом периоде запросов ещё не было. | Šajā periodā vaicājumu vēl nav. |
| `adguardHome.statsDisabled` | Statistics are turned off in AdGuard Home. | Статистика отключена в AdGuard Home. | Statistika AdGuard Home ir izslēgta. |
| `adguardHome.errors.connection_missing` | The saved connection was removed. Pick another one in the widget settings. | Сохранённое подключение удалено. Выберите другое в настройках виджета. | Saglabātais savienojums ir dzēsts. Logrīka iestatījumos izvēlieties citu. |
| `adguardHome.errors.auth_failed` | AdGuard Home rejected the saved credentials — or has temporarily blocked this server after too many failed attempts (15 minutes by default). Check the connection. | AdGuard Home отклонил сохранённые учётные данные — либо временно заблокировал этот сервер после нескольких неудачных попыток (по умолчанию на 15 минут). Проверьте подключение. | AdGuard Home noraidīja saglabātos akreditācijas datus vai uz laiku bloķējis šo serveri pēc vairākiem neveiksmīgiem mēģinājumiem (pēc noklusējuma uz 15 minūtēm). Pārbaudiet savienojumu. |
| `adguardHome.errors.unreachable` | Can't reach AdGuard Home. Check the address and that it is running. | Не удаётся подключиться к AdGuard Home. Проверьте адрес и что сервис запущен. | Nevar sazināties ar AdGuard Home. Pārbaudiet adresi un vai pakalpojums darbojas. |
| `adguardHome.errors.timeout` | AdGuard Home did not answer in time. | AdGuard Home не ответил вовремя. | AdGuard Home laikus neatbildēja. |
| `adguardHome.errors.tls` | The certificate is not trusted. Use a trusted certificate or enable the self-signed option in the connection. | Сертификат не является доверенным. Используйте доверенный сертификат или включите опцию самоподписанного сертификата в подключении. | Sertifikāts nav uzticams. Izmantojiet uzticamu sertifikātu vai savienojumā ieslēdziet pašparakstīta sertifikāta opciju. |
| `adguardHome.errors.not_adguard` | The address answered, but not like AdGuard Home. Check the URL, including any path prefix. | Адрес отвечает, но не как AdGuard Home. Проверьте URL, включая префикс пути. | Adrese atbild, bet ne kā AdGuard Home. Pārbaudiet URL, tostarp ceļa prefiksu. |
| `adguardHome.errors.address_blocked` | This address is not allowed. | Этот адрес не разрешён. | Šī adrese nav atļauta. |

(`widgetErrorTitle` already exists for the error card heading; the typed reasons render under it instead of a raw message. Any `{minutes}`/`{count}` formatting goes through ICU, not string concatenation.)

### 4.7 What this widget needs from the shared foundation (literal list)

1. **Credentials `{username?, password?}`** plus non-secret `baseUrl` and `allowInsecure`; both credential fields optional (AdGuard auth can be off). Widget config stores `connectionId` only.
2. **Base URL that keeps its subpath**, and a join helper for relative paths (`control/stats` onto a trailing-slash base).
3. **A JSON GET helper** (`fetchJson(connection, path, {query, signal, timeoutMs})`) that: sends `Authorization: Basic …` built from the connection's secret (UTF-8); does **not** forward caller headers on a cross-origin redirect (as `feed-fetch.ts` does) — and exposes the redirect so a 401 after http→https can be explained; caps the body (≥ 256 KB is plenty for stats; the 2 MB feed cap is fine).
4. **Per-connection insecure TLS** (a second pooled undici `Agent` with `connect: { rejectUnauthorized: false }`, still behind the guarded DNS lookup).
5. **SSRF policy that allows private/loopback ranges for connections** regardless of `DASHBOARD_FEEDS_BLOCK_PRIVATE` (AdGuard lives on the LAN), while still refusing link-local/metadata/reserved. Needs a decision on whether the feed flag applies to integrations.
6. **Typed errors** exposing `kind: "http" | "timeout" | "tls" | "dns" | "address_blocked" | "network"` and `status` (so 401 vs 5xx vs redirect can be told apart) — today `FeedUnavailableError` has only a message and optional status.
7. **TTL cache with per-outcome TTL and failure caching for any typed error**, in-flight de-duplication, bounded size, `clear()` for tests, and a **key that includes the connection version** (`updatedAt`/secret version) so editing a connection invalidates failure entries. The existing `createFeedCache` caches only `FeedUnavailableError` and uses one fixed error TTL.
8. **Connection lookup scoped by workspace** (`getConnection(workspaceId, id)` → `null` when missing/foreign/wrong kind) and **validation at widget create/update** that `connectionId` belongs to the workspace and to the AdGuard kind.
9. **Connection test on save** that calls `GET /control/status` once and maps outcomes to the same reasons as §3.4 (so the widget never discovers a typo at the first poll).
10. **A connection-list source for `WidgetTargets`** (`id`, `name`, kind) for the config dialog.
11. **A connection-kind registry entry** for AdGuard Home (label, secret fields, `allowInsecure` toggle, "Use a dedicated AdGuard user; InSpotter only issues GET requests" hint).

### 4.8 Suggested work packages (for parallel delegation)

1. **Backend**: `parse.ts`, `client.ts`, `snapshot.ts` + fixtures + unit tests (depends on foundation items 1–7).
2. **Contract wiring**: enum migration, `widget-kinds`, catalog, payload types, Zod schema, resolver case, `WidgetTargets` (depends on 1's types).
3. **Frontend**: widget, graph, config form, `WidgetBody` size prop, i18n ×3 + UI tests.
4. **Verification**: fixture capture from real AdGuard containers (§5.1), `pnpm lint`, `typecheck`, `test:unit`, `test:integration`, visual check at 2×2 / 4×3 / 6×4 in light and dark.

### 4.9 Acceptance criteria

1. `ADGUARD_HOME` can be added from the picker in one click with no config; the tile says to choose a connection (no error card).
2. With a valid connection the 4 × 3 tile shows queries, blocked, blocked %, avg response, protection chip, window caption ("Last 24 hours" for a default instance) and the graph; numbers equal AdGuard's own dashboard for the same window.
3. 2 × 2 shows only blocked % + "N of M" (+ chip when protection is not On); no scrolling, no overflow at 99 px body height.
4. ≥ 6 × 4 shows the enabled top lists side by side; toggling `showTop*` / `showGraph` is reflected after save.
5. Blocked count equals `blocked_filtering + replaced_safebrowsing + replaced_parental` (counters) and the tooltip shows the breakdown; Safe Search never inflates blocked.
6. Window caption is derived from the response: instance with a 7-day retention shows "Last 7 days"; `time_units: "days"` fixtures label correctly; `range: "24h"` against a server that ignores `recent` shows the fallback note.
7. Statistics disabled (`/control/stats/config` → `enabled:false`, even though `/stats` still returns zero arrays) → "Statistics are turned off…" and the protection chip still shows; a missing `/stats/config` (404) is treated as enabled; zero-traffic window → zeros, `—` percentage, no `NaN`/`Infinity` anywhere.
8. Wrong password: exactly **one** request is sent to AdGuard per 15 minutes (verified with a mocked fetch counter across ≥ 20 simulated polls); editing the connection triggers an immediate retry; tile text matches `errors.auth_failed`.
9. Unreachable / timeout / TLS / not-AdGuard each render their own localized message; **no message contains the URL, credentials or an upstream body** (assert in tests).
10. Subpath base URL (`https://host/adguard/`) produces `https://host/adguard/control/stats`; password with `:` and non-ASCII characters authenticates.
11. A hung AdGuard delays the board response by ≤ 4 s once, then instantly (error TTL), and never blocks other tiles beyond that.
12. `pnpm lint` (including `check:base-language`), `pnpm typecheck`, `pnpm test:unit` and — after `pnpm test:db:up && pnpm test:db:prepare` — `pnpm test:integration` pass; the en/ru/lv message-parity test passes; the Prisma migration applies on a clean DB.

---

## 5. Test plan

All unit tests live under `tests/unit/` (no DB, no network); `fetch` is stubbed with `vi.stubGlobal("fetch", …)` exactly as in `tests/unit/dashboards/rss.test.ts` (fake `Date` via `vi.useFakeTimers({ toFake: ["Date"] })`, `clearAdguardHomeCache()` in `beforeEach`/`afterEach`). The foundation fetch helper is mocked at its module boundary.

### 5.1 Fixtures (`tests/unit/dashboards/fixtures/`)

Hand-derived from the schema first; **replace/confirm with captured responses** from real containers during implementation (`docker run --name agh -p 3000:3000 adguard/adguardhome:<tag>`, finish the install wizard, generate traffic with `dig @127.0.0.1`, save `curl -u user:pass …/control/{status,stats}`): one old (~v0.107.43) and one current (v1.0.2) instance.

| File | Covers |
|---|---|
| `adguard-stats-24h.json` | hours mode, 24 buckets, all lists populated. |
| `adguard-stats-30d.json` | days mode (> 7 d window), 30 buckets. |
| `adguard-stats-legacy-empty.json` | `time_units:"days"`, all arrays `[]`, zero counters (legacy interval-0 response, §2.4). |
| `adguard-stats-config-enabled.json`, `-disabled.json` | `GET /control/stats/config` with `enabled` true / false (disabled instance still returns full-length zero arrays from `/stats` — capture this on a real instance). |
| `adguard-stats-empty-traffic.json` | window arrays zero-filled, `avg_processing_time: 0`. |
| `adguard-stats-legacy.json` | no `top_upstreams_*`, no `replaced_*` arrays (old server). |
| `adguard-stats-malformed.json` | missing counters, top entries with non-numeric values and two keys, `null` lists. |
| `adguard-status-on.json`, `-off.json`, `-paused.json` | `protection_enabled` true / false / false with `protection_disabled_duration: 600000`; `-legacy.json` without the duration. |

### 5.2 Unit tests

| File | Cases |
|---|---|
| `adguard-home/parse.test.ts` | totals from 24 h and 30 d fixtures; `blockedTotals` = filtering + safebrowsing + parental, safesearch excluded; percent `null` at 0 queries; `avgProcessingMs` seconds→ms rounding; `topEntries` flattens single-key objects, sorts descending, drops non-finite and extra keys, tolerates `null`/missing; `foldSeries` sums the three block arrays per bucket and tolerates unequal array lengths; window from `time_units`+length; days mode takes totals from `num_*`, not from the series sum; top-list shares use the per-list denominators of §3.2; legacy-empty arrays flag stats as off; legacy/malformed fixtures never throw. |
| `adguard-home/client.test.ts` | URL building with/without subpath and trailing slash; `Authorization` header = Basic base64 of UTF-8 `user:pass`, colon and non-ASCII password; no header when credentials absent; `recent` sent only for range ≠ instance and equals hours × 3 600 000; 400 → retry without `recent` + `windowFallback`; response window longer than requested ⇒ fallback; 401 → `auth_failed`; 3xx without following → `not_adguard`/redirect hint; HTML 200 → `not_adguard`; JSON without `version`/`dns_port` → `not_adguard`; timeout → `timeout`; TLS error → `tls`; blocked address → `address_blocked`; messages contain no URL/credentials/body. |
| `adguard-home/snapshot.test.ts` | success cached 30 s (second call no fetch; after 31 s refetch); in-flight de-dup (two concurrent calls → one fetch pair); unproven connection probes `/status` only and stops on 401 (stats never requested); `auth_failed` cached 15 min — across 20 calls fetch count = 1; changing the connection version retries; network failure cached 2 min; hung upstream resolves to `timeout` at ≤ 4 s (fake timers); deleted connection → `connection_missing` without any fetch; foreign-workspace connection → `connection_missing`. |
| `adguard-home/resolve.test.ts` | resolver case: invalid stored config → `ADGUARD_HOME_CONFIG_INVALID`; empty config → `data: null`; list slicing to `limit`; disabled blocks emptied; never rejects on `AdguardHomeError`. |
| `validation/dashboards.test.ts` (extend) | `parseWidgetConfig("ADGUARD_HOME", {})` yields defaults; unknown `range` rejected; `limit` 0/21 rejected; `connectionId: ""` rejected; `WIDGET_KIND_SPECS.ADGUARD_HOME` satisfies the existing size-envelope loops (default within min/max, `maxSize.h === GRID_MAX_WIDGET_ROWS`). |
| `ui/adguard-home-widget.test.tsx` | mirror `ui/dashboard-widget-config.test.tsx` setup (next-intl test provider, en messages): not configured; each failure reason copy; compact tier (w2h2) shows only headline; standard tier shows stat row + graph; large tier shows the enabled lists; protection chip variants (on hidden at compact, off/paused visible); zero-traffic and stats-disabled copy; domain text is rendered as text (no anchor); graph has `role="img"` with an `aria-label`. |
| `ui/dashboard-widget-config.test.tsx` (extend) | form shows connection select (from `targets.adguardConnections`), range select, four checkboxes, limit; each change calls `onChange` with the right patch. |
| `i18n/message-parity.test.ts` (existing) | passes only if all `adguardHome.*` keys exist in en, ru, lv. |

### 5.3 Integration (needs the test DB)

`tests/integration/api/dashboards.test.ts`: add an `ADGUARD_HOME` widget with no config (defaults persisted, size = 4 × 3); PATCH config with another workspace's `connectionId` is rejected; `GET /api/dashboards/:id/data` returns `{kind:"ADGUARD_HOME", data:null}` for an unconfigured tile and a typed `unavailable` payload (not a raw error string) when the foundation connection points at a closed port. `tests/integration/services/dashboards.test.ts`: the migration's enum value is accepted by the service.

### 5.4 Manual / E2E

Not part of CI: run against the Docker AdGuard from §5.1, check 2×2 / 4×3 / 6×4 in light and dark, then toggle protection in AdGuard's UI and wait one poll (chip changes), then change the saved password to a wrong one and confirm AdGuard's log shows a single failed attempt. A Playwright spec is optional and only worth adding if the foundation ships a mock AdGuard server.

---

## 6. Open questions

| # | Question | Why it matters / default if unanswered |
|---|---|---|
| Q1 | **Does the foundation pre-wire an `ADGUARD_HOME` kind** (enum + spec + catalogue + placeholder tile), and which module path/names does it use for connection, fetch and cache? | Decides whether §4.1's "change" rows are fill-ins. Default: this plan's file layout, adapted at integration time. |
| Q2 | **Definition of "blocked"**: InSpotter counts filtering + safe-browsing + parental, excluding safe-search rewrites. Homarr/Homepage/Glance/Heimdall use the filter-only counter (`num_blocked_filtering` or its series). | Numbers will differ slightly from Homarr/Glance for the same instance. Default: keep the plan's definition with the breakdown tooltip; one-line switch to filtering-only if preferred. |
| Q3 | **Should the SSRF policy for connections ignore `DASHBOARD_FEEDS_BLOCK_PRIVATE`?** | AdGuard is almost always on the LAN; with the flag on, every AdGuard widget would be `address_blocked`. Default: foundation-owned per-connection policy (link-local/metadata always refused). |
| Q4 | **Link from the tile to the AdGuard UI?** The stored base URL may be a LAN/docker hostname the browser cannot resolve. | Needs an optional `publicUrl` on the connection. Default: no link in v1. |
| Q5 | **Stale-while-error**: keep the last good snapshot and show a "stale" badge for a few minutes instead of replacing the tile with an error? | Better UX for blips, costs memory and a payload field. Default: not in v1 (matches RSS/weather behaviour). |
| Q6 | **Backup/restore**: widget config holds a `connectionId`; restoring a backup into another workspace/instance leaves a dangling id. | Tile degrades to `connection_missing` (safe), but the operator must re-pick. Foundation/backup owner to decide whether connections are in backups. |
| Q7 | **Window label with `time_units: "days"`**: the **last** bucket is the current partial UTC day (series covers fewer hours than `num_*`, §2.4), so "Last N days" is approximate. | Cosmetic; default: label as "Last N days" and take totals from `num_*`. |
| Q8 | **Statistics-off behaviour of `/control/stats`** (full-length zero/old arrays when `enabled=false`) comes from reading `http.go`/`stats.go`, not from a live instance; confirm on v1.0.2 when capturing fixtures. | The plan already uses `/stats/config` as the primary signal, so this only affects the legacy-empty hint. |
| Q9 | **Does an older AdGuard ignore `?recent=` or 400 it?** Unverified. The client handles both (fallback on 400; window compared with the response), but real-instance behaviour should be recorded when fixtures are captured. | Documentation accuracy only. |
| Q10 | **Lockout scope**: the limiter keys on the TCP peer address. If InSpotter and the operator's browser reach AdGuard through the same reverse proxy, a burst of failed attempts from InSpotter (§2.3: 5 within a minute, e.g. several widgets with a stale password) could lock the **operator** out of AdGuard's UI for 15 minutes. | Argues for the 15-min failure cache and the connection test on save (done); worth a warning in the connection form copy. |
| Q11 | **Homepage's global refresh and Heimdall's tile refresh were not verified** (§1.2, §1.5). | Informational only; not used in design decisions. |
| Q12 | **Latvian translations** are drafted without native review. | Needs a native pass before release; parity test only checks key presence. |

---

## 7. Real deployment notes (the owner's home lab)

Evidence read from the owner's `home-server` repo (README, CLAUDE.md, `00-microtik/devices.md`, `ad-guard/*.yaml`, and the **shape** of the two `AdGuardHome.yaml` backups — no users, hashes, `.env` or secrets files were opened) plus three unauthenticated GET probes made on 2026-12-11. Live API shapes from the owner's signed-in browser session are in §7.5.

### 7.1 Topology

| Instance | Where | What the configs / probes show |
|---|---|---|
| **Primary** | RouterOS **container** on the MikroTik (hAP ax³, `192.168.88.1`), container bridge `172.22.22.0/24`, AdGuard = `172.22.22.2` | The LAN's DNS upstream (router dst-nats all LAN port-53 traffic to it). Backups: schema 33 (pre-v1) and schema 35 (**v1.0.1**). Wildcard rewrite `*.hm.neutron.lv → 192.168.88.33` (Traefik, CT 107), plus `*.nas.neutron.lv`, `dns.neutron.lv → 172.22.22.2` and several exact-name overrides. |
| **Secondary** | QNAP NAS (`192.168.88.50`): `ad-guard/*.yaml` Docker stacks, DNS bound to `192.168.88.50:53`, UI on `3080→80`, `3443→443`, `3100→3000` (setup port) | Probes to `192.168.88.50:3080`, `:3100`, `:3443` all **failed to connect** (curl code 000) — the stack is not running, or the ports are filtered. Treat as unverified; do not use it as a test target. |

Observed instance config (shape only): `http.address: 0.0.0.0:80`, **no TLS** (`tls.enabled: false`), `auth_attempts: 5`, `block_auth_min: 15` (the defaults, so the lockout in §2.3 applies as documented), `statistics.interval: 1d` (v1.0.1 duration string; pre-v1 backup shows `24h`), `statistics.enabled: true`, `querylog.interval: 7d`, `dns.ratelimit: 0`. Consequences for the plan:

- `statistics.interval = 1d` ⇒ `time_units` is `hours` (24 buckets) — the **default** path in §2.4, so the "last N days" caveat (Q7) does not occur on the primary unless the operator raises the interval above 7 days.
- `GET /control/stats/config` is the right place to read `interval` (the YAML says `1d`, the API says `86400000`, §7.5). The **live** `/stats/config` returns `interval` as a **number of ms** (§7.5).

### 7.2 Reachability: direct address versus Traefik + Authentik

Probes (`GET`, no credentials):

| URL | Result | Meaning |
|---|---|---|
| `http://172.22.22.2/control/status` | **401**, `Content-Length: 0`, no body | Exactly the AdGuard shape in §2.3. Plain HTTP on port 80; reachable from the owner's PC. |
| `http://172.22.22.2/control/stats` | **401**, empty body | Same. |
| `http://172.22.22.2/` | **302** → `/login.html` | The AdGuard login redirect (used by the `not_adguard` detector as a *positive* sign only when `/control/status` itself answers). |
| `http://dns.neutron.lv/control/status` | **401**, empty body | `dns.neutron.lv` is a rewrite to `172.22.22.2`, so it reaches the **same instance directly, over HTTP, with no Traefik/Authentik in between**. A stable hostname for the connection — and it survives an IP change. |
| `http://192.168.88.1/control/status` | 404 (RouterOS WebFig) | The router's own web server is **not** AdGuard; the base URL must be the container address, not the router. |

No Traefik route for AdGuard exists in `00-pve-24/traefik/dynamic/*.yml` or the NAS Traefik stack (searched), so no `https://adguard.hm.neutron.lv`-style name is in use today. Recommendation to the operator, shown as the connection form's help text: **point InSpotter at the direct address** (`http://dns.neutron.lv` or `http://172.22.22.2`), not a `*.hm.neutron.lv` host.

**Why a forward-auth proxy breaks this.** `*.hm.neutron.lv` and `*.nas.neutron.lv` names are served by Traefik, and the lab protects apps with the Authentik outpost middleware (`authentik@file`). Forward auth wants an Authentik session cookie (or its own Bearer/Basic scheme configured in Authentik); AdGuard's `Authorization: Basic …` header is meant for AdGuard, so the outpost either (a) answers a `302` to the SSO login page, (b) returns its own `401`/`403`, or (c) — if the proxy forwards Basic to AdGuard but authenticates it against Authentik — rejects it. In none of these does the request reach AdGuard's API. A server-side widget has no browser session, so **it cannot pass SSO**. The only working ways: a direct address, a Traefik route **without** the Authentik middleware restricted to the LAN, or an Authentik provider configured for Basic-auth pass-through (operator's choice, outside InSpotter).

**Widget behaviour and wording.** `/control/status` is the connection test. Because redirects are followed manually (§4, `feed-fetch.ts` policy), the client sees the 3xx. Classification:

| Response from `/control/status` | Reason | Note |
|---|---|---|
| `401`, empty body (and no `Set-Cookie`/`Location`) | `auth_failed` | – (AdGuard's own shape, as probed above) |
| `3xx` with `Location` to a **different host or path** (e.g. `…/outpost.goauthentik.io/start?rd=…`, `…/if/flow/…`), | `sso_blocked` | – (a distinct reason, not a hint) |
| `401`/`403` **with a non-empty body or `Set-Cookie`** (a proxy's own page) | `sso_blocked` | heuristic; documented as such, never used for security decisions |
| `2xx` JSON without `version`+`dns_port` | `not_adguard` | – |

A plain `200 text/html` (wrong URL, a landing page) stays `not_adguard`: without a redirect or a login-flow marker it is not provably SSO. New i18n keys (en/ru/lv; add also to §4.6):

| Key | en | ru | lv |
|---|---|---|---|
| `adguardHome.errors.sso_blocked_title` | Blocked by SSO — not the API | Заблокировано SSO — это не API | Bloķēts ar SSO — nav API |
| `adguardHome.errors.sso_blocked` | This address is behind a login proxy (SSO), which InSpotter cannot sign in to. Use AdGuard Home's direct address (for example `http://<host>:<port>`) or a route without forward auth. | Адрес находится за прокси с единым входом (SSO), в который InSpotter войти не может. Используйте прямой адрес AdGuard Home (например `http://<хост>:<порт>`) или маршрут без forward auth. | Adrese atrodas aiz pieteikšanās starpniekservera (SSO), kurā InSpotter nevar pieteikties. Izmantojiet tiešu AdGuard Home adresi (piemēram, `http://<hosts>:<ports>`) vai maršrutu bez forward auth. |

Payload change: `AdguardHomeFailureReason` gains `"sso_blocked"` (a distinct reason, rendered with its own title "Blocked by SSO — not the API" and the message above; never folded into `not_adguard`, so the operator sees *why*). No `hint` field is needed. This adds one key per locale to the table in §4.6, and one unit-test case (§7.4).

### 7.3 TLS, ports, and the other reachability gotchas

- **Plain HTTP on non-443 ports is the normal case here**: port 80 on the container, `3080`/`3443`/`3100` on the NAS stack. The connection `baseUrl` must accept `http://host:port` and a path prefix; do not force HTTPS and do not default a port.
- **Self-signed TLS**: the lab's own services use a self-signed cert on QTS (`:8443`) and `tls.enabled` is `false` on the router AdGuard, so no self-signed AdGuard cert was observed. The `allowInsecure` flag (§4.3) is still needed for operators who enable AdGuard's TLS with a private CA; the error text for `tls` already mentions it.
- **Port 3000 is the first-run install wizard**, not the API. The NAS compose maps `3100→3000`; after setup the UI/API is on 80 (`3080`). A connection pointed at a `:3000`/`:3100` port of a *configured* instance will get a connection error or the wizard HTML → `unreachable`/`not_adguard`. Add to the form help: "Use the web-interface port, not the setup port."
- **Container-network address (`172.22.22.2`) is reachable from the LAN only through the router**; if InSpotter runs in a Docker network that cannot route to `172.22.22.0/24`, `unreachable` is expected. The foundation's per-connection SSRF policy (Q3) must allow RFC 1918 / `172.16/12` ranges, otherwise the owner's real primary instance would show `address_blocked` — **this is the owner's actual deployment, so Q3's default (private ranges allowed per connection) is a requirement, not a nicety**.
- **Lockout sharing**: InSpotter, the operator's browser and any other tool (the lab scripts call the same API from this PC with Basic auth) reach AdGuard from the LAN; the limiter keys on the TCP peer address (§2.3). If InSpotter and the operator's PC are behind the same NAT/proxy address, a stale password in InSpotter can lock the operator's browser out for 15 minutes (Q10). A dedicated, read-only-in-practice AdGuard user for InSpotter is recommended in the form copy (AdGuard has no roles; the user can still change settings, so InSpotter only issues GET requests — §2 gotcha 7).

### 7.4 Test additions

- New pure helper (proposed name `classifyStatusResponse` in `client.ts`, §4.5): 302 → Authentik outpost URL ⇒ `sso_blocked`; 401 with body + `Set-Cookie` ⇒ `sso_blocked`; 401 with empty body ⇒ `auth_failed`; 404 HTML (RouterOS WebFig) ⇒ `not_adguard`.
- Fixtures modelled on the primary's real v1.0.1 shapes (§7.5) with invented domains/clients: `status-v1.0.1.json` (float `start_time`), `stats-v1.0.1.json` (24 hourly buckets, no `replaced_safesearch` series), `stats-config-v1.0.1.json` (`interval` as ms number).

### 7.5 Live checks on the primary instance (done 2026-12-11, owner's already-signed-in Chrome session)

Method: the owner's browser is signed in to `http://dns.neutron.lv` (same-origin session cookie), so four **GET** requests were made from that tab — no login form, no credentials typed or seen, no write endpoints. Only shapes and counters were recorded; domain and client lists (browsing data) were **not** copied anywhere.

| Request | Result on **v1.0.1** |
|---|---|
| `GET /control/status` | 200. Fields: `version:"v1.0.1"`, `language:""`, `dns_addresses[]` (includes an IPv6 link-local with a `%veth-…` zone suffix), `dns_port:53`, `http_port:80`, `protection_disabled_duration:0`, `start_time` (**float** ms, e.g. `1796575483715.7744`), `protection_enabled:true`, `dhcp_available:true`, `running:true`. ⇒ `start_time` must be parsed as a non-integer number (Zod `z.number()`, not `.int()`). |
| `GET /control/stats` | 200 `application/json`. `time_units:"hours"`; series `dns_queries`, `blocked_filtering`, `replaced_safebrowsing`, `replaced_parental` are **arrays of 24 numbers** (there is **no** `replaced_safesearch` series, only the counter `num_replaced_safesearch`); `top_queried_domains` and `top_blocked_domains` **100** entries, `top_clients` 19, `top_upstreams_responses` / `top_upstreams_avg_time` 6, all as `[{key: number}]`. Totals: `num_dns_queries` 196 328, `num_blocked_filtering` 34 238 (≈ 17.4 %), `num_replaced_safebrowsing/safesearch/parental` all 0, `avg_processing_time` ≈ 0.0076 (**seconds** ⇒ ≈ 7.6 ms). Confirms §2.4. |
| `GET /control/stats/config` | 200: `{"ignored":[],"interval":86400000,"enabled":true,"ignored_enabled":false}`. **`interval` is a number in milliseconds on v1.0.1**, even though the YAML file stores `1d`. ⇒ The parser must accept a number (ms) first; the duration-string form stays a defensive fallback only (§2.5). |
| `GET /control/stats?recent=3600000` | 200, `time_units:"hours"`, `num_dns_queries` 6 682 — a one-hour window. ⇒ **`recent` is accepted on v1.0.1** (answers Q9 for this version; older servers remain unverified). |

Fixtures: build `status-v1.0.1.json`, `stats-v1.0.1.json` and `stats-config-v1.0.1.json` from this shape with **invented** domains/clients (the live lists are the owner's browsing history and must not be committed).

Not verified: `/control/stats` behaviour with statistics disabled (Q8); the response of a Traefik + Authentik host (none exists, §7.2); older versions.

---

## Appendix: sources

All retrieved 2026-12-11. Branch URLs move; identifiers (schema, function, file) are given in the text.

**AdGuard Home** (`AdguardTeam/AdGuardHome`)
- [S1] OpenAPI — https://github.com/AdguardTeam/AdGuardHome/blob/master/openapi/openapi.yaml (paths `/status`, `/stats`, `/stats/config`, `/querylog`, `/protection`, `/login`, `/dhcp/status`; schemas `ServerStatus`, `Stats`, `TopArrayEntry`, `GetStatsConfigResponse`, `QueryLog`, `QueryLogItem`, `SetProtectionRequest`, `Login`, `FilterStatus`, `Filter`; `securitySchemes.basicAuth`)
- [S2] API changelog — https://github.com/AdguardTeam/AdGuardHome/blob/master/openapi/CHANGELOG.md (sections v0.107.15, .27, .36, .70, .72, .77, .78, .79, v1.0.0, v1.0.1)
- [S3] Stats units — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/stats/unit.go (`maxDomains`/`maxClients`, `getData`, `dataFromUnits`, `fillCollectedStats`, `timeUnitsHours/Days`)
- [S3b] Stats context — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/stats/stats.go (`validateIvl`: interval must be 1 h – 365 d)
- [S4] Stats HTTP handler — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/stats/http.go (`handleStats`, `parseRecent`)
- [S5] Auth HTTP — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/home/authhttp.go (`handleLogin`, `userFromRequestBasicAuth`, auth middleware, `isPublicResource`)
- [S6] Login rate limiter — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/home/authratelimiter.go
- [S7] Config defaults — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/home/config.go (`AuthAttempts: 5`, `AuthBlockMin: 15`, stats `Interval: 1 day`, query-log `Interval: 90 days`)
- [S8] Status handler — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/home/control.go (`statusResponse`, `protection_disabled_duration`)
- [S9] Web API — https://github.com/AdguardTeam/AdGuardHome/blob/master/internal/home/web.go (`web.auth != nil`)
- [S10] Latest release — https://github.com/AdguardTeam/AdGuardHome/releases/tag/v1.0.2

**Homarr** (`homarr-labs/homarr`, branch `dev`, tree `23c8161310f4a80f181372abc7f19216b0ed136b` at retrieval)
- [H1] https://github.com/homarr-labs/homarr/blob/dev/packages/integrations/src/adguard-home/adguard-home-integration.ts
- [H2] https://github.com/homarr-labs/homarr/blob/dev/packages/integrations/src/adguard-home/adguard-home-types.ts
- [H3] https://github.com/homarr-labs/homarr/blob/dev/packages/request-handler/src/dns-hole.ts
- [H4] https://github.com/homarr-labs/homarr/blob/dev/packages/api/src/router/widgets/dns-hole.ts
- [H5] https://github.com/homarr-labs/homarr/blob/dev/packages/widgets/src/dns-hole/summary/index.ts
- [H6] https://github.com/homarr-labs/homarr/blob/dev/packages/widgets/src/dns-hole/summary/component.tsx
- [H7] https://github.com/homarr-labs/homarr/blob/dev/packages/widgets/src/dns-hole/controls/index.ts
- [H8] https://github.com/homarr-labs/homarr/blob/dev/packages/widgets/src/dns-hole/controls/component.tsx
- [H9] https://github.com/homarr-labs/homarr/blob/dev/apps/docs/docs/widgets/dns-hole-summary/index.mdx (also `.../dns-hole-controls/index.mdx`, `.../integrations/adguard-home/index.mdx`)

**Homepage** (`gethomepage/homepage`, branch `main`)
- [P1] https://github.com/gethomepage/homepage/blob/main/src/widgets/adguard/widget.js
- [P2] https://github.com/gethomepage/homepage/blob/main/src/widgets/adguard/component.jsx
- [P3] https://github.com/gethomepage/homepage/blob/main/docs/widgets/services/adguard-home.md
- [P4] https://github.com/gethomepage/homepage/blob/main/src/utils/proxy/use-widget-api.js

**Glance** (`glanceapp/glance`, branch `main`)
- [G1] https://github.com/glanceapp/glance/blob/main/internal/glance/widget-dns-stats.go (`fetchAdguardStats`, `initialize`)
- [G2] https://github.com/glanceapp/glance/blob/main/docs/configuration.md (section "DNS Stats")

**Dashy** (`Lissy93/dashy`, branch `master`)
- [D1] https://github.com/Lissy93/dashy/blob/master/src/components/Widgets/AdGuardStats.vue
- [D2] https://github.com/Lissy93/dashy/blob/master/src/components/Widgets/AdGuardTopDomains.vue
- [D3] https://github.com/Lissy93/dashy/blob/master/src/components/Widgets/AdGuardFilterStatus.vue
- [D4] https://github.com/Lissy93/dashy/blob/master/src/components/Widgets/AdGuardDnsInfo.vue
- [D5] https://github.com/Lissy93/dashy/blob/master/docs/widgets.md (sections "AdGuard Home Block Stats / Filters / DNS Info / Top Domains")
- [D6] https://github.com/Lissy93/dashy/blob/master/src/mixins/WidgetMixin.js (`updateInterval`)

**Heimdall** (`linuxserver/Heimdall-Apps`, branch `master`)
- [M1] https://github.com/linuxserver/Heimdall-Apps/blob/master/AdGuardHome/AdGuardHome.php
- [M2] https://github.com/linuxserver/Heimdall-Apps/blob/master/AdGuardHome/app.json

**This repository** (read at commit `f9ffb23`): `src/lib/dashboards/widget-kinds.ts`, `src/components/dashboards/widget-catalog.ts`, `src/lib/dashboards/widget-payloads.ts`, `src/lib/services/dashboard-widget-data.ts`, `src/components/dashboards/widgets/widget-body.tsx`, `src/components/dashboards/widget-config-fields.tsx`, `src/components/dashboards/dashboard-widget-frame.tsx`, `src/components/dashboards/dashboard-view.tsx`, `src/lib/validation/dashboards.ts`, `src/lib/dashboards/feeds/{rss,cache}.ts`, `src/lib/net/feed-fetch.ts`, `src/lib/format/bytes.ts`, `src/lib/crypto/credentials.ts`, `src/lib/services/dashboard-widget-targets.ts`, `src/lib/dashboards/grid.ts`, `prisma/schema.prisma` (`enum DashboardWidgetKind`), `prisma/migrations/20261015120000_dashboard_feed_widgets/migration.sql`, `tests/unit/dashboards/rss.test.ts`, `AGENTS.md`.
