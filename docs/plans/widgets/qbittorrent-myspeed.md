# Dashboard widgets: qBittorrent and MySpeed — research and development plan

Status: **research + plan only** (no code written). Author role: Research Analyst + Planner.
Date of research: 2026-12-11. Repo state read: branch `dev/self-hosted-app-widgets-518f03` @ `f9ffb23`.

Scope: two new dashboard widget kinds for InSpotter — `QBITTORRENT` (qBittorrent WebUI API) and `MYSPEED` (MySpeed internet speed-test tracker, `gnmyt/myspeed`). Radarr/Sonarr/Lidarr, AdGuard Home, Seerr and Prowlarr are covered by other sessions; the encrypted per-workspace connection, the safe fetch helper, the TTL cache and the pre-wired widget slots come from a shared "foundation" session. This plan is written against that foundation as an interface (§4.1 lists exactly what is needed from it).

How sources are cited: `[Sn]` points to the numbered list in **Appendix A**, which has the full URL. Source code is pinned to release tags or commit SHAs; the qBittorrent wiki pages are not versioned (fetched 2026-12-11). A claim marked **UNVERIFIED** was not confirmed against a source; **ESTIMATE** is my own number that must be measured.

---

## 0. Summary of decisions

1. **Two kinds, one per app**: `QBITTORRENT` and `MYSPEED` (enum values + exhaustive sites — see §4.3). Read-only in v1; no mutating actions.
2. **qBittorrent data path**: one request per refresh, `GET /api/v2/sync/maindata?rid=0` (always a full snapshot; the `rid` is never reused). It carries the global `server_state` (speeds, session totals, all-time totals, global ratio, free space, alt-speed flag) *and* every torrent, so all counters and the list come from one response. The delta mode (`rid=N`) is **not** used in v1 because the sync state lives inside the WebUI session (and, with an API key, one session is shared by every client using that key) — see §2.1.6.
3. **qBittorrent auth**: three modes — API key (qBittorrent ≥ 5.2, no session at all), username + password (cookie session), none (qBittorrent "bypass authentication for whitelisted subnets"). Session cookie is cached per connection in process memory, single-flight login, **no automatic re-login after a failed login** — the failed-login counter never decays, so a wrong password gets exactly one attempt until the connection is edited or the operator retests (default IP ban: 5 failed logins / 3600 s, §2.1.2 [S5][S6][S11]).
4. **MySpeed data path**: one request, `GET /api/speedtests?hours=720&limit=1000` (works on the released 1.0.9 and on the unreleased `development` branch), averages for 24 h / 7 d / 30 d are computed by InSpotter. `/api/speedtests/averages` is **not** used (removed in `development`; its first element on 1.0.9 is a raw test, not an average). One cheap second request, `/api/speedtests/status`, adds the paused/running flag.
5. **Errors are typed payload states**, not thrown strings, so they can be localised in en/ru/lv (the resolver renders a thrown `Error.message` raw today).
6. **Polling**: no change to the dashboard's global 60 s poll. Server TTL: qBittorrent 15 s, MySpeed 5 min; transient failures cached shorter; an authentication failure is **not retried automatically at all** (protects against the IP ban, §3.3).

---

## 1. Prior art

Tools examined, read from source: **Homepage** (gethomepage/homepage), **Homarr** (homarr-labs/homarr), **Glance** (+ its community-widgets repo), **Dashy**, **Heimdall** (Heimdall-Apps). Units: qBittorrent speeds are bytes/s; MySpeed speeds are Mbit/s (decimal) [S27].

### 1.1 qBittorrent

| Tool | Widget / entry point | Fields & metrics shown | Config options | Refresh / cache behaviour | Auth handling | Sources |
|---|---|---|---|---|---|---|
| **Homepage** | service widget `qbittorrent` | Four blocks, default `leech, download, seed, upload`, allowed `leech, download, seed, upload, complete` (max 4). `leech` = all torrents − completed (`progress===1`), **including paused**; `seed` = count of states `uploading/stalledUP/forcedUP`; `download`/`upload` = sum of per-torrent `dlspeed`/`upspeed`; `complete` = `progress===1`. Optional list of leeching torrents (name, progress %, ETA, state, optional size) sorted by state priority (`downloading`, `forcedDL`, `metaDL`, …, `pausedDL`) then progress. | `url`, `username`, `password`, `key` (API key ≥ 5.2.0), `enableLeechProgress`, `enableLeechSize`, `fields` | Client-side SWR polling of its own proxy; I found no global `refreshInterval` in `_app.jsx` (revalidation interval **UNVERIFIED**). Fetches the **whole** `/torrents/info` list each time and aggregates in the browser. | Proxy: GET with `Authorization: Bearer <key>` if a key is set; on **403** and no key → `POST /auth/login` form body, success requires status 200 + body `Ok.` (or 204), then refreshes the cookie from a jar and retries once. Failed login → 401. | [S12][S13][S14] |
| **Homarr** (v2.x, `dev`) | `downloads` widget (generic download-client widget; qBittorrent is one integration) | Per torrent: id(hash), index(`priority`), name, size, sent(`uploaded`), `downSpeed` (only if not complete), `upSpeed`, `time` (ETA ms; `eta===8640000` ⇒ 0 = infinite; completed ⇒ negative "time since completion"), added, state, progress, category. State mapping: leeching / seeding / paused (`pausedDL/UP` **and** `stoppedDL/UP`) / stalled(`stalledDL`) / unknown. Client status: `paused` (no running torrents), `rates {down, up}` — from `/transfer/info` (`dl_info_speed`, `up_info_speed`) when a selection is active, else summed per torrent. Columns: name, progress, size, downSpeed, upSpeed, time, state, added, ratio, received, sent, category, integration, index, type. | Columns (multi-select, default `name, progress, downSpeed, time, state`), `defaultSort` (default `progress`), `descendingDefaultSort`, `showCompletedTorrent` (default true), `activeTorrentThreshold` (KiB/s, hide completed torrents uploading slower), `categoryFilter` + `filterIsWhitelist`, `applyFilterToRatio`, `limitPerIntegration` (default 50), `refreshInterval` (default 10 s). Interactions (needs "interact" permission): pause/resume item or whole queue, delete (± data), set category. | Server-side request handler with a **10 s** TTL cache; widget refetch **10 s**. Pushes sort/limit/offset/category to qBittorrent (`torrents/info?limit&offset&sort&reverse&category`), pages up to 100×100, and notes that "qBittorrent 4 wraps out-of-range offsets back to the first page". | Library `@ctrl/qbittorrent`; `apiKey` **or** `username`+`password`; it calls `client.login()` first. Docs list both secret shapes. | [S15][S16][S17][S18] |
| **Glance** | none first-party. Community `custom-api` widget `qbittorrent-stats` | Download speed (and optionally upload speed), number seeding, number leeching; "detailed" view lists downloading torrents behind "Show more". Counts via `filter=seeding` / `filter=downloading` and speeds from `/transfer/info`. | `view: basic\|detailed`, `mode: default\|upload`, env `QBITTORRENT_IP` | `cache: 10s` | **No login support** — the README requires qBittorrent's "Bypass authentication for clients in whitelisted IP subnets" and tells Docker users to whitelist the Docker network subnet. | [S19] |
| **Dashy** | none (only a Synology Download Station widget exists; grep of `docs/widgets.md` for qbit/torrent finds nothing else) | — | — | — | — | [S20] |
| **Heimdall** | Enhanced app `qBittorrent` (Heimdall-Apps) | Two lines: `Leech: <n>` + download rate, `Seed: <n>` + upload rate (sums of `dlspeed`/`upspeed`; `seed_count` = completed torrents, `leech_count` = rest). Status "active" when any torrent is incomplete. | `url`, `username`, `password` | Heimdall's own enhanced-app poll (not read). | Each poll: `POST /api/v2/auth/login` (urlencoded form) into a cookie jar, then `GET /api/v2/torrents/info`. | [S21] |

**Take-aways for InSpotter** — (a) every tool computes the headline numbers from the torrent list; none shows free space or global ratio, which the API offers in `server_state`; (b) only Homarr scales to big libraries (server-side window + cache); (c) the 403→login→retry flow is universal; (d) Homepage/Homarr already adopted API keys (qBittorrent ≥ 5.2); (e) Glance's community widget shows the real-world workaround for login-less access (subnet whitelist), which InSpotter must also support (auth mode "none").

### 1.2 MySpeed

| Tool | Widget / entry point | Fields & metrics shown | Config options | Refresh / cache behaviour | Auth handling | Sources |
|---|---|---|---|---|---|---|
| **Homepage** | service widget `myspeed` | Three blocks: `download`, `upload` (value × 1000 × 1000 → formatted as bit rate, 2 decimals), `ping` (ms, highlighted). Only the **latest** test: `GET {url}/api/speedtests?limit=1` → `data[0]`. Error states: transport error, `data.message` (e.g. 401 body), or `data[0].error` (a failed test's error string, JSON-parsed if possible). | `url`, `password`, `fields` (`ping, download, upload`) | Client SWR (interval **UNVERIFIED**) | Credentialed proxy handler sends header **`Password: <password>`** (only if configured). | [S22][S23][S24] |
| **Homarr** | **none for MySpeed** (grep of the `dev` tree finds no `myspeed`). The nearest is `speedtestTracker` — a different product (Speedtest Tracker). Its widget options are a good UX reference: `showLatestResult`, `showStats`, `showRecentResults`, `showPingGraph` (all default true). | (Speedtest Tracker) latest result, stats/averages, recent results list, ping graph | as left | `refetchInterval: null` | — | [S25] |
| **Glance** | none (no MySpeed in the community-widgets tree; only `speedtest-tracker`) | — | — | — | — | [S19] |
| **Dashy** | none | — | — | — | — | [S20] |
| **Heimdall** | Enhanced app `MySpeed` | **Two** numbers: average download / average upload in Mbps = `floor(download.avg)` / `floor(upload.avg)` taken from `GET /api/speedtests/statistics` (the default window, 1 day on 1.0.9). Connection test: `GET /api/info/version`. **No password support** in the app. | `url` only | Heimdall poll | none | [S26] |

**Take-aways** — MySpeed has thin prior art: Homepage shows the latest test only; Heimdall shows a 24 h average; nobody shows 7 d / 30 d averages or a history chart (although MySpeed's own UI does — the product retains 30 days on 1.0.9 [S28]). That is the opening for a better widget: latest + three averages + a history chart. Homepage's failed-test handling (`error` field) is worth copying.

---

## 2. API contract

### 2.1 qBittorrent WebUI API

#### 2.1.1 Version map (what differs between releases)

`API_VERSION` is a constant in `src/webui/webapplication.h` of each tag [S4]:

| qBittorrent release | WebAPI | Notable differences relevant to us |
|---|---|---|
| 4.6.7 | 2.9.3 | session cookie name **`SID`**; torrents paused/resumed via `torrents/pause` / `torrents/resume`; paused state strings **`pausedUP` / `pausedDL`**; login replies **200** with body `Ok.` / `Fails.`; no API key |
| 5.0.0 | 2.11.2 | `torrents/stop` / `torrents/start` replace pause/resume; state strings **`stoppedUP` / `stoppedDL`** (+ `forcedMetaDL`); cookie still `SID`; login still 200 + `Ok.`/`Fails.` |
| 5.1.0 | 2.11.4 | same as 5.0 for our purposes |
| 5.2.0 | 2.15.1 | cookie name **`QBT_SID_<webui-port>`**; **API key** (`Authorization: Bearer <key>` only; a bad key ⇒ 403); login → **204** success / **401** failure; Basic auth accepted |
| 5.3.1 | 2.16.2 | as 5.2; `WebUI/SessionsCountLimit` (default **15**) evicts the oldest sessions |
| master (unreleased, API 2.17.0) | 2.17.0 | `X-API-Key` header accepted; bad API key → 401 + `WWW-Authenticate: Bearer` (changelog #25210); `error` string added to torrents; a Basic-auth request with a stale cookie no longer starts a session |

Evidence for each row: states/actions in `serialize_torrent.cpp` and `torrentscontroller.cpp` per tag [S7][S10]; cookie name and API key in `webapplication.cpp` per tag [S5]; login behaviour in `authcontroller.cpp` per tag [S6]; changelog entries 2.14.0 (login 401), 2.14.1 (API key rotate), 2.15.0 (Basic auth), 2.16.0 (sessions limit) [S3]; the 5.0 wiki table says "401 login failure (v5.2.0+) / 204 successful login (v5.2.0+)" [S1].
**Caution:** the 5.0 wiki's torrent-state table still lists `pausedUP/pausedDL` although the source emits `stoppedUP/stoppedDL` [S1][S7]; the wiki is not a safe source for state strings. The mapper must accept **both** spellings.

Because v1 is read-only and computes everything from `maindata`, the only version-sensitive pieces are: login response parsing, cookie name (parse it from `Set-Cookie`, never hard-code), API-key availability (≥ 5.2), and the state-string table.

#### 2.1.2 Authentication and session flow

| Topic | Contract | Source |
|---|---|---|
| Login | `POST /api/v2/auth/login`, `application/x-www-form-urlencoded`, fields `username`, `password`. Success → `Set-Cookie: <name>=<sid>; path=/` | [S1] |
| Login result | ≤ 5.1: HTTP 200, body `Ok.` (success) or `Fails.` (bad credentials; **still 200**); 403 = IP banned. ≥ 5.2: 204 success, 401 bad credentials, 403 banned. | [S1][S6] |
| Ban | after `WebUI/MaxAuthenticationFailCount` (default **5**) failed logins the client IP is banned for `WebUI/BanDuration` (default **3600 s**). A ban makes `auth/login` answer 403. **The failed-attempt counter never decays**: it is removed only by a *successful* login or when the ban expires (`WebApplication::validateCredentials` / `isBanned` / `increaseFailedAttempts` at 5.3.1 [S5]; the same logic in `authcontroller` at 4.6.7 / 5.0.0 [S6]). Spreading failed logins out in time (a backoff, e.g. one per 10 min) therefore does **not** prevent the ban — the only safe client policy is to stop after the first failure. | [S5][S6][S11] |
| Using the session | send `Cookie: <name>=<sid>`; session idle timeout `WebUI/SessionTimeout` default **3600 s**; sessions-count limit default **15** (5.3.1) — when it is reached the least-recently-used session is deleted, so a client that logs in on every poll would push real browser sessions out. | [S11][S5] |
| Unauthenticated API call | any non-`auth/login` API endpoint without a valid session → **403 Forbidden** | [S5] (`if (!session() && !isPublicAPI(...)) throw ForbiddenHTTPError`) |
| Auth bypass | `WebUI/AuthSubnetWhitelist` (+ enabled flag): requests from whitelisted client subnets automatically get a session without credentials (`isAuthNeeded()` false → `sessionStart()`); the server also issues `Set-Cookie` then. Behind a reverse proxy the client address comes from `X-Forwarded-For` only if "reverse proxy support" and a trusted-proxy list are set. | [S5] |
| Localhost bypass | `WebUI/LocalHostAuth` (default **true**: authentication is required even from loopback). When an operator turns it off, requests whose peer address is loopback need no credentials (`isAuthNeeded()` at 5.3.1: `!m_isLocalAuthEnabled && m_clientAddress.isLoopback()` ⇒ no auth; then the subnet whitelist is consulted). InSpotter running in Docker or on another host never connects from loopback, so this matters only for a bare-metal install on the same machine — connection mode "none" covers it. | [S5][S11] |
| API key (≥ 5.2) | **Only `Authorization: Bearer <key>`** is recognized by released builds (5.2.0 – 5.3.1: `isUsingApiKey` is true only for the `Bearer` scheme [S5]). The `X-API-Key` header and `401` + `WWW-Authenticate` for a bad key exist only on unreleased master (WebAPI 2.17.0, changelog #25210 [S3]); at 5.2–5.3.1 a bad key is answered with **403**. InSpotter sends Bearer only. Key requests bypass the CSRF check, may not call `auth/*` (403) and get no WebUI files (404) (verified at 5.3.1). The key creates **one shared session keyed by the key itself** (`WebSessionType::APIKeyBased`). | [S5][S3] |
| Referer/Origin/CSRF | `WebUI/CSRFProtection` default **true**. At 4.6.7 and 5.3.1 the check is permissive when a request carries no `Origin`/`Referer` ("Web API clients don't send any of these headers"), but a `Referer` that *is* present is compared with the `Host` header, so a Host-rewriting reverse proxy would make it fail. **InSpotter therefore sends neither `Origin` nor `Referer`** (Homepage sends none either [S14]) — a deliberate deviation from the wiki's advice to send a same-origin `Referer`. A cross-origin value ⇒ **401**. | [S1][S5] |
| Host header validation | `WebUI/HostHeaderValidation` default **true**. If the `Host` header carries a port different from the port qBittorrent listens on (typical: Docker `-p 8081:8080`) or a host that is not the local address / the "server domains" list, the request is rejected with **401** — *independently of credentials*. | [S5][S11] |
| Method rules | GET for reads, POST for mutations; ≥ 4.4.4 wrong method ⇒ 405. | [S1] |

#### 2.1.3 Endpoints used by InSpotter v1

| Endpoint | Use | Notes | Source |
|---|---|---|---|
| `POST /api/v2/auth/login` | obtain session (password mode) | see above | [S1] |
| `GET /api/v2/sync/maindata?rid=0` | **main data call** | Response: `rid`, `full_update`, `torrents` (object keyed by torrent hash), `torrents_removed`, `categories`, `tags`, `server_state`. With `rid=0` (or any rid that differs from the session's last reply) the response is a full snapshot (`full_update: true`). | [S1][S8] |
| `GET /api/v2/app/version`, `GET /api/v2/app/webapiVersion` | connection test only (not per refresh) | plain-text strings, e.g. `v5.3.1`, `2.16.2` | [S1] |

`server_state` keys we read (source constants `KEY_TRANSFER_*` / `KEY_SYNC_MAINDATA_*` in `synccontroller.cpp` @ 5.3.1 [S8]): `dl_info_speed`, `up_info_speed` (bytes/s), `dl_info_data`, `up_info_data` (session totals, bytes), `dl_rate_limit`, `up_rate_limit` (bytes/s, 0 = unlimited), `alltime_dl`, `alltime_ul` (bytes), `global_ratio` (**a string** such as `"1.37"`, or `"-"` when undefined — `fromDouble(atu/atd, 2)` or `u"-"`), `free_space_on_disk` (bytes, free space of the default save path), `use_alt_speed_limits` (bool), `connection_status` (`connected`/`firewalled`/`disconnected`), `dht_nodes`, `queueing`, `refresh_interval`, `session_state` (bool; 2.16.2+). **`/transfer/info` returns only the small subset** (speeds, session totals, limits, DHT nodes, connection status) — it does *not* carry global ratio, free space, all-time totals or the alt-speed flag [S9][S1]. `free_space_on_disk` is a value pushed into the *session-bound* sync controller by a disk-space check [S8]; I could not verify how soon after a fresh session it is populated, so treat `≤ 0`/absent as **unknown** and keep the last known value (§3.3).

Torrent fields we read (from the 5.0 wiki field table [S1], keys confirmed in `serialize_torrent.cpp` [S7]): `name`, `state`, `progress` (0–1), `eta` (seconds), `size` (selected files, bytes), `total_size`, `dlspeed`, `upspeed`, `ratio`, `uploaded`, `downloaded`, `added_on` (unix s), `completion_on`, `category`, `num_seeds`, `num_leechs`, `priority`. We deliberately **do not forward** `magnet_uri`, `content_path`, `save_path`, `tracker` (paths and URLs leak infrastructure detail and bloat the payload).

Sentinels the mapper must handle: `eta === 8640000` ⇒ "infinite/unknown" (Homarr maps it to 0 [S16]); `ratio` may be `-1` on current master where it is clamped by `adjustRatio` (≥ 9999 ⇒ -1) [S7]; the wiki says the max is 9999 [S1] — treat `< 0 || ≥ 9999` as ∞; `global_ratio === "-"`; `*_limit === 0` ⇒ unlimited; `priority === -1` ⇒ queueing off.

State strings (union of 4.x and 5.x [S7]): `error`, `missingFiles`, `uploading`, `stoppedUP`/`pausedUP`, `queuedUP`, `stalledUP`, `checkingUP`, `forcedUP`, `allocating`, `downloading`, `metaDL`, `forcedMetaDL` (5.x), `stoppedDL`/`pausedDL`, `queuedDL`, `stalledDL`, `checkingDL`, `forcedDL`, `checkingResumeData`, `moving`, `unknown`; Homarr also handles legacy `queuedForChecking` [S16]. Unknown strings ⇒ group `unknown`, never a crash.

#### 2.1.4 Filters we must **not** send

`torrents/info?filter=` accepts `paused` + `resumed` on 4.x but `stopped` + `running` on 5.x [S2][S1][S10]; `stalled`, `active`, `downloading`, `seeding`, `completed`, `errored` exist in both. Since v1 filters client-side from the `maindata` snapshot, **no `filter` parameter is ever sent**, which removes the whole class of version bugs.

#### 2.1.5 Cost on large libraries

| Call | Behaviour | Cost note |
|---|---|---|
| `torrents/info` (no `limit`) | all torrents, ~50 fields each | payload ∝ library size; **ESTIMATE** 1–2 KB per torrent ⇒ 5 000 torrents ≈ 5–10 MB per poll — measure before claiming |
| `torrents/info?limit&offset&sort` | server-side window | Homarr pages through it and documents that **4.x wraps an out-of-range offset to the first page** [S16] |
| `sync/maindata?rid=0` | full snapshot = same torrent payload + `server_state` | same order of magnitude as `torrents/info`, but **one** round trip instead of three (`info` + `transfer/info` + `speedLimitsMode`) and it is the only call carrying free space / global ratio |
| `sync/maindata?rid=N` | delta since the *session's* last reply | tiny after the first call, but the snapshot baseline is **per WebUI session** (API controllers are created per session [S5]) |
| `torrents/count` | integer (total only) | useful only for a "library size" hint; not needed |

#### 2.1.6 Why v1 does not use the delta (`rid`) mode

The sync baseline lives in the session's `SyncController` [S5][S8]. With cookie auth that is one baseline per InSpotter login — workable, but it forces InSpotter to keep a merged torrent map per connection and to treat a lost session as a full resync. With an **API key** the session is shared by everybody who uses that key, so a second client (another dashboard, a script) advancing the `rid` makes InSpotter's next delta silently incomplete — not detectable from the response. A full `rid=0` snapshot is always self-consistent. Revisit only if a measured library makes the 15 s full snapshot too slow (Open question 6).

#### 2.1.7 Error → problem mapping (qBittorrent)

| Observation | Problem state | Hint shown |
|---|---|---|
| DNS/connect failure | `unreachable` | check base URL / network |
| timeout (one shared 15 s budget for login + maindata, §4.5) | `timeout` | |
| TLS certificate error | `tls_error` | "enable *allow self-signed certificate* on the connection" |
| password mode: login `Fails.` (≤5.1, status 200) or 401 (≥5.2) | `auth_failed` | wrong credentials; **also** Host-header validation / CSRF settings (same status) |
| login 403 | `banned` | IP banned after failed logins (default 1 h) |
| API-key mode: 403 (releases 5.2–5.3.1) or 401 (master, or Host-header validation) | `auth_failed` | key invalid, or qBittorrent older than 5.2 (no API-key support) |
| mode "none" and API 403 | `auth_required` | enable authentication bypass for InSpotter's address, or add credentials |
| any **3xx with `Location`** (not followed) | `sso_redirect` | the URL sits behind an SSO / forward-auth proxy (seen in the real lab: Authentik answers `302` to its login page for an unauthenticated API call, §7); use the app's direct internal URL or give `/api/` a no-SSO route |
| 404 / non-JSON / unexpected shape / body over cap | `bad_response` | not a qBittorrent WebUI at this URL (check path prefix) |

#### 2.1.8 Reverse-proxy and Docker gotchas to document in the connection help text

1. Base URL must be the address *InSpotter's server* can reach, which may differ from the browser URL (container networking). 2. Host-header validation rejects a port-mapped or proxied `Host` with 401 (turn the option off, or list the name under "Server domains"). 3. The subnet whitelist must contain the address qBittorrent *sees* (Docker network gateway/bridge, not the LAN IP) — the Glance README spells out the same Docker-subnet pitfall [S19]. 4. SSO gateways in front of the WebUI (Authelia/forward-auth) are out of scope.

### 2.2 MySpeed API

The MySpeed repository's docs tree has no API reference page, so this contract is derived from source at pinned tags/commits (not from documentation).

Base: `http(s)://host:port/api/…`. Routers are mounted in `server/index.js`: `/api/config`, `/api/speedtests`, `/api/info`, `/api/storage`, `/api/recommendations`, `/api/nodes`, `/api/integrations`, `/api/prometheus` [S29].

#### 2.2.1 Versions and what is "the contract"

* Latest **release**: `v1.0.9` (2024-05-21); `v1.0.8` is from 2023 [S30]. The `development` branch (still `"version": "1.0.9"` in `package.json`) has moved on and is published to Docker Hub as `germannewsmaker/myspeed:development` by a workflow that fires on every push to `development` [S31][S32]. **Contract = 1.0.9; tolerate `development`.** `/api/info/version` cannot tell them apart.
* Re-verify when 1.1 is released (Open question 11).

#### 2.2.2 Authentication

| Version | Mechanism | Source |
|---|---|---|
| 1.0.9 | Request header **`password: <plaintext>`**; the server `bcrypt`-compares it with the stored hash. If the stored password is `"none"` no header is needed. If `passwordLevel === "read"`, read endpoints (`password(true)`) work **without** the header (read-only "view mode"); mutating endpoints (`password(false)`) always need it. Failure → **401** `{"message":"Please provide the correct password in the header"}`. | [S33] |
| development | Same logic, but the password may arrive in **`x-password` (URI-encoded)** or **`password`** (plain/latin1); `readPasswords()` tries all candidates. | [S34][S35] |

Consequence: send **both** `x-password: encodeURIComponent(pw)` and, when the password is Latin-1-safe, `password: pw` (this mirrors the server's own `writePasswordHeaders` [S35]). Homepage sends `Password: <pw>` [S24] — HTTP header names are case-insensitive, so this equals `password`. Note the quirk: with `passwordLevel = "read"` a **wrong** password still succeeds on reads, so a "connection test" cannot prove the password is right — acceptable for a read-only widget.

#### 2.2.3 Endpoints

| Endpoint | 1.0.9 | development | Used by us | Source |
|---|---|---|---|---|
| `GET /api/speedtests?hours=<h>&limit=<n>` | list newest-first; **`limit` default 10 is applied in the DB query first, `hours` (default 24) is applied afterwards** to that page; optional `start=<id>` pages backwards. `limit` must be digits only else 400. | `hours` and `start` are **gone**; replaced by `afterId`; `limit` still honoured | **yes**: `hours=720&limit=1000` (the unknown parameter is ignored on dev, the limit alone bounds the page) | [S36][S35] |
| `GET /api/speedtests/averages?days=<d>` | per-day averages; **element 0 is the newest raw test**, the rest are `{ping, download, upload, time, type:"average", amount, created}` | **removed** | **no** | [S36][S37] |
| `GET /api/speedtests/statistics` | `?days=N` (default 1, capped at 30 for the window): `{tests:{total,failed,custom}, ping/download/upload/time:{min,max,avg}, data, labels}` | requires `from=YYYY-MM-DD&to=YYYY-MM-DD` (400 otherwise) and returns more (jitter, hourly averages, consistency, downsampling) | **no** (incompatible) | [S36][S37] |
| `GET /api/speedtests/status` | `{paused: bool, running: bool}` | same | **yes** (cheap flags) | [S36][S35] |
| `GET /api/speedtests/:id` | single test | same | no | [S36] |
| `GET /api/info/version` | `{local, remote}`; **calls the GitHub releases API on every request** and requires the full password (`password(false)`) | same | **no** — not for connection tests | [S38] |
| `POST /api/speedtests/run`, `/pause`, `/continue`, `DELETE /:id` | mutating (full password) | same | **never in v1** | [S36] |

Test row (model `speedtests`, 1.0.9): `id`, `serverId`, `ping` (int, ms), `download`, `upload` (double, **Mbit/s**), `error` (string or absent), `type` (`auto`/`custom`), `resultId` (absent when null), `time` (seconds the test took), `created` (ISO-8601 UTC string, written with `new Date().toISOString()`) [S39][S36]. `development` adds `jitter`, `serverName`, `serverHost` [S35]. Units: Ookla `bandwidth` (bytes/s) is converted with `/1250/100` ⇒ Mbit/s [S40].

**Failed tests are stored as rows**: `ping=-1, download=-1, upload=-1, time=null, error="<message>"` (after one automatic retry) [S41]. The list endpoint omits `error` when null, so `error` present ⇒ failed. These rows **must be excluded from averages and drawn as gaps**.

Retention: `removeOld()` deletes rows older than **30 days** on 1.0.9 [S36]; `development` has `DEFAULT_RETENTION_DAYS = 365` [S35]. Hence the "30 d" window is complete on 1.0.9 but only limited by our `limit=1000` on dev.

#### 2.2.4 Why a single list request

`hours=720&limit=1000` returns up to 1000 newest rows (≈ 200 KB; **ESTIMATE**). MySpeed's default schedule is hourly (`0 * * * *`, default cron in `server/controller/config.js` at v1.0.9 [S43]), i.e. ≈ 720 rows per 30 days, so 1000 leaves headroom for a somewhat denser schedule. Windows (24 h / 7 d / 30 d), averages, failure counts and the chart series are derived locally from `created`. If the schedule is dense (tests more often than every ~43 min ⇒ > 1000 rows in 30 d) the 30 d average covers a shorter span; the payload carries `coverageHours` and `truncated` so the tile can say so instead of silently under-reporting.

#### 2.2.5 Error → problem mapping (MySpeed)

| Observation | Problem state |
|---|---|
| DNS/connect failure / timeout / TLS error | `unreachable` / `timeout` / `tls_error` |
| 401 and we have **no** password | `auth_required` |
| 401 and we sent a password | `auth_failed` |
| any **3xx with `Location`** (not followed) | `sso_redirect` (SSO proxy in front, §7) |
| 404 `{"message":"Route not found"}` or non-JSON | `bad_response` (not MySpeed, wrong path prefix) |
| `[]` (no tests yet) | **not an error**: `state: "ready"` with `latest: null` ⇒ empty state "No speed tests have run yet" |
| latest row has `error` | `ready`, `latest.failed = true` (shown as "last test failed") |

---

## 3. Proposed widgets

### 3.1 `QBITTORRENT`

**Catalogue**: icon `ri-download-2-line`; size `default 4×4` (the brief suggested 4×3; I chose 4×4 because the torrent list needs height — MySpeed keeps 4×3), `min 2×2`, `max 12×GRID_MAX_WIDGET_ROWS`; `needsServerData: true`; no `WIDGET_SECTION_HREF` entry (InSpotter has no torrent section). Ideally the tile header links to the app's own WebUI (`connection.baseUrl`); the frame only supports internal `Link`s today (Open question 8).

**Config** (all optional with defaults — the picker creates every kind with `{}` and `parseWidgetConfig(kind, {})` must succeed, see the existing "adds a weather widget with no config" test):

| Key | Type / default | Meaning |
|---|---|---|
| `title` | optional string | shared |
| `connectionId` | `string \| null`, `null` | which workspace connection; `null` ⇒ "not configured" tile |
| `showTorrents` | boolean, `true` | show the torrent list |
| `filter` | `all\|downloading\|seeding\|paused\|errored\|active`, **`downloading`** | which torrents the list shows (client-side, §2.1.4) |
| `sort` | `speed\|progress\|eta\|added\|ratio\|size\|name`, **`speed`** | list order; `speed` = `dlspeed + upspeed` |
| `descending` | boolean, `true` | sort direction (`speed`, `progress`, `added`, `ratio`, `size` read naturally descending; the form may preset it to ascending when the operator picks `name` or `eta`, but the stored value is just this boolean) |
| `hideCompleted` | boolean, `false` | drop `progress ≥ 1` rows from the list (does not affect counts) |
| `showFooter` | boolean, `true` | global ratio, free space, session totals, alt-speed badge |
| `limit` | 1–20, `5` (existing `listLimitField`) | rows |

**Payload** (`src/lib/dashboards/widget-payloads.ts`; bytes/speeds are plain `number`s — they are JSON numbers from the API and well under 2^53):

```ts
export type AppWidgetProblem =
  | "connection_missing" | "unreachable" | "timeout" | "tls_error"
  | "auth_required" | "auth_failed" | "banned" | "sso_redirect" | "bad_response";

/** Shared by every self-hosted-app widget; foundation may already define it. */
export type AppWidgetResult<T> =
  | { state: "not_configured" }
  | { state: "ready"; snapshot: T }
  | { state: "unavailable"; problem: AppWidgetProblem; lastKnown: T | null };

export type QbittorrentStateGroup =
  | "downloading" | "stalledDownload" | "seeding" | "stalledUpload"
  | "queuedDownload" | "queuedUpload" | "checkingDownload" | "checkingUpload"
  | "checking" | "paused" | "error" | "moving" | "unknown";

export interface QbittorrentTorrentTile {
  hash: string;
  name: string;               // truncated to 200 chars server-side
  group: QbittorrentStateGroup;
  progress: number;           // 0..1
  etaSeconds: number | null;  // null = infinite / unknown
  ratio: number | null;       // null = infinite / unknown
  sizeBytes: number;
  downSpeed: number;          // bytes/s
  upSpeed: number;
  addedAt: string | null;     // ISO
}

export interface QbittorrentSnapshot {
  connectionStatus: "connected" | "firewalled" | "disconnected" | null;
  downSpeed: number;          // bytes/s
  upSpeed: number;
  downLimit: number | null;   // null = unlimited
  upLimit: number | null;
  altSpeedActive: boolean | null;
  sessionDownloadedBytes: number | null;
  sessionUploadedBytes: number | null;
  allTimeDownloadedBytes: number | null;
  allTimeUploadedBytes: number | null;
  globalRatio: number | null; // parsed from the "1.37" string; null for "-"
  freeSpaceBytes: number | null; // null when absent or <= 0
  counts: { total: number; downloading: number; seeding: number;
            paused: number; errored: number; completed: number; active: number };
  torrents: QbittorrentTorrentTile[]; // already filtered/sorted/limited
  matchingCount: number;      // size of the filtered set before `limit`
  fetchedAt: string;          // ISO
}
// WidgetPayload gains: | { kind: "QBITTORRENT"; data: AppWidgetResult<QbittorrentSnapshot> }
```

**Raw state → group** (exhaustive over §2.1.3; any other string ⇒ `unknown`, never a crash):

| Raw `state` | Group |
|---|---|
| `downloading`, `forcedDL` | `downloading` |
| `metaDL`, `forcedMetaDL`, `allocating` | `downloading` (on its way to transferring data; no rate yet) |
| `stalledDL` | `stalledDownload` |
| `queuedDL` | `queuedDownload` |
| `checkingDL` | `checkingDownload` |
| `uploading`, `forcedUP` | `seeding` |
| `stalledUP` | `stalledUpload` |
| `queuedUP` | `queuedUpload` |
| `checkingUP` | `checkingUpload` |
| `checkingResumeData`, `queuedForChecking` (legacy) | `checking` (direction unknown) |
| `pausedDL`, `pausedUP`, `stoppedDL`, `stoppedUP` | `paused` |
| `error`, `missingFiles` | `error` |
| `moving` | `moving` |
| `unknown` and anything else | `unknown` |

Count semantics (documented in code and tests): `downloading` = groups `downloading`, `stalledDownload`, `queuedDownload`, `checkingDownload`; `seeding` = `seeding`, `stalledUpload`, `queuedUpload`, `checkingUpload`; `paused` = group `paused`; `errored` = group `error`; `completed` = `progress ≥ 1` (independent of the group, so it overlaps `seeding`/`paused`); `active` = `dlspeed > 0 || upspeed > 0`; groups `checking`, `moving`, `unknown` count only toward `total`. (These are *torrent* counts like Homepage/Heimdall, not peer counts.)

**Rendering** (the frame already provides a `@container/widget` context, so layouts respond to the tile's *width*; the body scrolls vertically, so height only decides how much is visible):

| Size | What is drawn |
|---|---|
| **2×2 (min)** | two large figures `↓ 12.4 MB/s` and `↑ 1.2 MB/s`; below them one muted line `3 downloading · 12 seeding`; an alt-speed badge replaces the line's end when active. Nothing else (no list). |
| **4×4 (default)** | speeds row; counts chips (Downloading · Seeding · Paused · Errors; Errors chip only when > 0); torrent list: row = name (truncated), thin progress bar + `%`, ETA, state icon; footer line (global ratio · free space · session ↓/↑). "and N more" when `matchingCount > torrents.length`. |
| **large (≥ 8 cols, `@lg`)** | list gains columns ratio and size and per-torrent speeds; footer adds all-time totals and connection status; `limit` up to 20. No chart in v1 (qBittorrent offers no history and InSpotter would have to sample — see §3.5). |

State presentation never relies on colour alone (icon + localized label, same rule as the existing `StatusIndicator`/`TimeSeriesChart`).

**States**: `not_configured` → "Choose a connection in the widget settings." (same tone as the weather/RSS "not configured" tiles). `unavailable` → problem card (title + hint per §2.1.7, i18n) and, when `lastKnown` exists and is ≤ 10 min old, the last snapshot dimmed above a "Showing data from {time}" line. Empty list → "No torrents match the filter." (distinct from "library is empty": `counts.total === 0` ⇒ "qBittorrent has no torrents yet").

### 3.2 `MYSPEED`

**Catalogue**: icon `ri-speed-up-line`; `default 4×3`, `min 2×2`, `max 12×GRID_MAX_WIDGET_ROWS`; `needsServerData: true`.

**Config**:

| Key | Type / default | Meaning |
|---|---|---|
| `title` | optional string | shared |
| `connectionId` | `string \| null`, `null` | shared meaning |
| `range` | `24h\|7d\|30d`, `24h` | window of the history chart |
| `showChart` | boolean, `true` | draw the history chart when the tile is large enough |

**Payload**:

```ts
export interface MyspeedResult {
  at: string;                 // ISO (created)
  downloadMbit: number | null; // null when failed
  uploadMbit: number | null;
  pingMs: number | null;
  failed: boolean;
}
export interface MyspeedAverage {
  windowHours: 24 | 168 | 720;
  sampleCount: number;        // successful tests inside the window
  failedCount: number;
  downloadMbit: number | null; // null when sampleCount === 0
  uploadMbit: number | null;
  pingMs: number | null;
  coverageHours: number;      // actual span of the rows used (<= windowHours)
  truncated: boolean;         // true when the 1000-row page ended inside the window
}
export interface MyspeedSnapshot {
  latest: MyspeedResult | null;   // null = no test has ever run
  averages: [MyspeedAverage, MyspeedAverage, MyspeedAverage]; // 24h, 7d, 30d
  history: MyspeedResult[];       // oldest-first, window = config.range, <= 120 buckets
  paused: boolean | null;
  running: boolean | null;
  fetchedAt: string;
}
// WidgetPayload gains: | { kind: "MYSPEED"; data: AppWidgetResult<MyspeedSnapshot> }
```

Averages are arithmetic means of successful rows (the same definition MySpeed's own `calculateTestAverages` uses per day [S42]). `history` is bucket-averaged to at most 120 points to keep the polled payload small; failed rows become `null` points (gaps) in the chart.

**Rendering**:

| Size | What is drawn |
|---|---|
| **2×2 (min)** | `↓ 412 Mbit/s`, `↑ 38 Mbit/s`, `ping 9 ms` from the latest test + "12 min ago". If the latest test failed: "Last test failed" with the time. |
| **4×3 (default)** | three tiles (↓ ↑ ping) for the latest test, and a small table `24 h · 7 d · 30 d` × (↓ ↑ ping); footer: "Paused"/"Test running" badge, "N failed in 24 h". A truncated window shows "based on the last {coverageHours} h". |
| **large (≥ 6 cols and `showChart`)** | adds the shared `TimeSeriesChart` (`src/components/ui/time-series-chart.tsx`: `timestamps`, `series` with `null` gaps, `formatValue`, `ariaLabel`) with two series (download, upload; ping stays in the summary), over `range`. |

Speeds are formatted `Mbit/s`, switching to `Gbit/s` from 1000 (decimal, the unit MySpeed stores); a new helper `formatBitRate` (§4.4) takes localized unit labels via `t`, like `formatByteSize(sizeBytes, t?)` does in `src/lib/format/bytes.ts`.

### 3.3 Polling, caching and session handling

* **Client**: unchanged — `dashboard-view.tsx` polls `GET /api/dashboards/:id/data` every `REFRESH_INTERVAL_MS = 60_000` while the tab is visible; one request resolves every widget. A faster interval for downloads is *not* planned (Open question 3).
* **Server cache** (foundation's TTL cache; key always includes the connection id **and** its revision so an edit invalidates it):

| Entry | Success TTL | Failure TTL |
|---|---|---|
| qBittorrent snapshot (`qb:snapshot:<connId>:<rev>`) | **15 s** (de-duplicates several widgets/browsers on one connection; shorter than the 60 s poll so every poll is fresh) | `unreachable`/`timeout`/`tls_error`/`bad_response` **30 s**; `auth_failed`/`auth_required` **sticky** — no further login until the connection's revision changes or the operator retests (§3.3, bullet 3); `banned` **60 min** (the default `BanDuration`) |
| MySpeed snapshot | **5 min** (tests run on a schedule, minutes to hours apart; the list is the heaviest call) | `unreachable`… **60 s**; `auth_*` **10 min** |
| MySpeed `status` flags | 30 s (own entry; failure ignored — flags become `null`) | — |

* **qBittorrent session store** (process memory, mirroring the module-level caches in `src/lib/dashboards/feeds/*.ts`): `Map<connectionKey, { cookie: { name; value } | null; revision: string; loggedInAt: number }>` plus an in-flight login promise map. Flow for password mode:
  1. send the request with the stored cookie (none ⇒ step 3);
  2. status **403** ⇒ drop the cookie, go to 3 (once);
  3. **single-flight** login per connection; parse `Set-Cookie` for `name=value` (never assume `SID`); result per §2.1.2; on `auth_failed` store a **sticky** failure keyed by (connection id, revision): **no further `auth/login` is sent** until the revision changes (credentials edited) or the operator explicitly retests (a retest is a real login attempt and counts toward the ban — the UI must say so). A time-based backoff is not enough because the server's failed-login counter never decays (§2.1.2). On `banned` (login 403) wait ≈ 60 min (default `BanDuration`), then allow one attempt. This keeps a wrong password at one failed login instead of 5 failures ⇒ 1 h IP ban;
  4. retry the original request once; a second 403 ⇒ `auth_failed`.
  API-key mode: no store; header `Authorization: Bearer <key>` on every request. Mode "none": no login; accept and store a `Set-Cookie` if the server issues one (bypass sessions), and if the API still answers 403 ⇒ `auth_required`. The cookie is never logged and never leaves the process; connection edit/delete drops the entry (revision mismatch is sufficient).
  **Rejected alternative:** Basic auth on every request (accepted since API 2.15.0 [S3]) — each request would open a new session and exhaust the 15-session limit [S5][S11].
* Multiple Next.js instances each keep their own sessions; that is fine. After a server restart the store is empty and the first poll logs in once.
* **Request budget per refresh**: qBittorrent — 1 request (+1 login when needed); MySpeed — 2 requests (list + status).

### 3.4 What NOT to build in v1

* **No mutating actions** (pause/resume/delete/add torrent, toggle alt-speed, run/pause speed test). Existing InSpotter widgets are read-only and the resolver runs on a timer poll; any write needs a POST route with CSRF handling, a per-connection "allow writes" permission, an Activity-log entry and write-capable credentials. Both Homarr (needs separate "interact" permission) and Homepage (read-only) show the cost/benefit; the most requested action, the alt-speed toggle, is a v2 candidate with explicit permission design.
* No delta sync (`rid`), no categories/tags/trackers/peers/files, no RSS/search/log pages of qBittorrent, no per-torrent detail drawer.
* No speed history for qBittorrent (the API has none; a sampler running only while a dashboard is open would produce misleading holes).
* No MySpeed settings/servers/integrations/prometheus endpoints, no `/info/version` call, no server selection.
* No browser-side calls to the apps (CORS, mixed content, credential exposure): every request is server-side through the foundation's fetch.

### 3.5 Security properties to keep

Widget config stores only `connectionId`; credentials stay in the encrypted connection. The resolver loads the connection by `(workspaceId, connectionId, type)` so a widget can never read another workspace's — or another type's — connection (acceptance test AC9). Torrent names are rendered as React text (no HTML). Error messages never include the base URL, response bodies, cookies or credentials. Outbound requests honour the foundation's SSRF policy; private/LAN addresses must be allowed for these apps (they live on the LAN) independent of `DASHBOARD_FEEDS_BLOCK_PRIVATE`, while link-local/metadata ranges stay blocked — exactly the policy `src/lib/net/feed-fetch.ts` already encodes.

---

## 4. Implementation plan

### 4.1 What is needed from the foundation (exact asks)

The existing helpers do not cover these needs: `fetchFeedText(url, { headers, blockPrivate })` is GET-only, throws `FeedUnavailableError` on any non-2xx status, returns **text only** (no status, no headers — so no `Set-Cookie`), caps the body at 2 MB and is tied to `DASHBOARD_FEEDS_BLOCK_PRIVATE` (`src/lib/net/feed-fetch.ts`); `createFeedCache` caches only `FeedUnavailableError` failures with one error TTL (`src/lib/dashboards/feeds/cache.ts`).

| # | Ask | Proposed signature / shape |
|---|---|---|
| F1 | **Connection record + loader.** Workspace-scoped, encrypted, never returned to the browser; loader enforces workspace and type. | `getAppConnection(workspaceId: string, connectionId: string, type: "QBITTORRENT" \| "MYSPEED"): Promise<AppConnection \| null>` with `AppConnection = { id; type; name; baseUrl: string; allowInsecureTls: boolean; secret: QbittorrentSecret \| MyspeedSecret; revision: string }` — `revision` = a value that changes on any edit (e.g. `updatedAt.toISOString()`); returns `null` for missing / foreign-workspace / wrong-type ids. **Pending user decision (§7.5):** an optional second secret slot `proxyAuth` (Basic or Bearer for an SSO proxy in front of the app). |
| F2 | **Credential shapes** (extend `CredentialData` in `src/lib/crypto/credentials.ts`, which is a discriminated union on `type`). Everything optional because qBittorrent can run without credentials (subnet whitelist) and MySpeed's password is optional. | `{ type: "QBITTORRENT"; apiKey?: string; username?: string; password?: string }` (UI/validation: `apiKey` XOR (`username` AND `password`) XOR nothing) and `{ type: "MYSPEED"; password?: string }`. Non-secret columns: `baseUrl`, `allowInsecureTls`. |
| F3 | **Safe fetch with status + headers + POST + per-call limits.** Must not throw on HTTP status; throws only for transport/policy problems. | `appFetch(url: URL, opts?: { method?: "GET" \| "POST"; headers?: Record<string,string>; body?: URLSearchParams \| string; timeoutMs?: number /*default 8000*/; maxBodyBytes?: number /*default 2 MiB; qBittorrent needs 16 MiB*/; allowInsecureTls?: boolean }): Promise<{ status: number; headers: { get(name: string): string \| null; getSetCookie(): string[] }; text: string; finalUrl: URL }>` and `class AppFetchError extends Error { code: "unreachable" \| "timeout" \| "tls_error" \| "blocked" \| "too_large" \| "bad_redirect" }`. Keep today's guarantees: guarded DNS lookup (rebinding-safe), hand-followed redirects with cross-origin header stripping (this must cover `Cookie` and `Authorization`, not only caller headers), shared deadline. **Addition for app widgets:** a `redirect: "manual"` option that returns a 3xx status and its `Location` instead of following it — needed to recognise an SSO proxy (`sso_redirect`) instead of parsing the login page as JSON. |
| F4 | **Address policy independent of the feed flag.** Private/loopback/ULA allowed by default for these connections; link-local, metadata, multicast, reserved always blocked. | a `policy: "lan-allowed"` mode (or an env such as `APP_CONNECTIONS_BLOCK_PRIVATE`) — not `DASHBOARD_FEEDS_BLOCK_PRIVATE`, which would silently break every LAN install. |
| F5 | **Self-signed TLS** opt-in per connection (many LAN installs). | honoured via F3 `allowInsecureTls`; implemented with an undici `Agent({ connect: { rejectUnauthorized: false } })` kept separate from the strict pool. |
| F6 | **TTL cache that stores typed failures.** | `createTtlCache<T>({ successTtlMs, failureTtlMs: (error: unknown) => number /* 0 = do not cache */ })` with `get(key, load)`, in-flight de-duplication, `clear()`, `deleteWhere(prefix)`. Optional: *stale-if-error* (`getStale(key)`) so a tile can show `lastKnown`; if the foundation lacks it, `lastKnown` is `null` in v1 and the field stays in the type. |
| F7 | **Single-flight helper** for logins. | `singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T>` (the cache's in-flight map exported on its own). |
| F8 | **Connection-test hook** used by the connection settings UI. | `registerConnectionTester(type, (connection: AppConnection) => Promise<{ ok: true; detail?: string } \| { ok: false; problem: AppWidgetProblem }>)`. I provide: qBittorrent = login (if needed) + `GET /api/v2/app/version` + `/app/webapiVersion` (detail `"v5.3.1 · WebAPI 2.16.2"`); MySpeed = `GET /api/speedtests/status` (**not** `/api/info/version`: it needs the full password and calls GitHub). **Caveat:** a qBittorrent tester run is a real login attempt and counts toward the 5-failure IP ban, so the UI must warn; a successful run clears my sticky auth failure. |
| F9 | **Config-dialog targets.** | `WidgetTargets.connections: Record<"QBITTORRENT" \| "MYSPEED" \| …, WidgetTargetOption[]>` in `listConfigurableTargets()` so `widget-config-fields.tsx` can render a connection `TargetSelect` plus an "add a connection" link. |
| F10 | **Enum + exhaustive sites.** State whether the foundation pre-wires `QBITTORRENT` / `MYSPEED` (enum value, `WIDGET_KIND_SPECS`, `ICONS`, `WIDGET_CONFIG_SCHEMAS`, resolver `case`, `WidgetBody` case, `WidgetConfigFields` case, i18n `kinds.*`). If yes, §4.3 shrinks to "fill the slots"; if not, §4.3 lists everything. |
| F11 | **Shared result/problem types** (`AppWidgetResult<T>`, `AppWidgetProblem`) and a shared tile component for `not_configured` / `unavailable`. If absent, §4.3 creates them. **Alignment note:** the sibling Prowlarr/Seerr note proposes a different carrier for the same idea — an optional `code` on `WidgetError` that `DashboardWidgetError` localises (`appWidgets.errors.<code>`) — and the sibling AdGuard note a typed error kind. Whichever the foundation picks, my problem keys map 1:1 onto it (`unreachable`, `timeout`, `tls_error`, `auth_required`, `auth_failed`, `banned`, `sso_redirect`, `bad_response`, `connection_missing`); only the `lastKnown` (stale snapshot) capability needs the `AppWidgetResult` shape, so it is the one thing to settle. |
| F12 | **Per-widget hard deadline.** `resolveWidgetData` runs every widget through `Promise.all`; a qBittorrent poll is a chain (login + maindata). Ask: a wrapper `withWidgetDeadline(promise, ms)` — **15 s for QBITTORRENT, ≈ 10 s for MYSPEED** (two parallel requests of 8 s each) — applied *around* the whole snapshot call, turning a miss into `unavailable: timeout`. Inside it my client works with one shared time budget (like `feed-fetch`'s shared deadline): each request's timeout is the remaining budget, so login + maindata together never exceed 15 s. |
| F13 | **`joinUrl(baseUrl, relativePath)`** that keeps a base path (`new URL("/api", "https://h/qbt")` drops `/qbt`; `new URL("api/v2/x", "https://h/qbt/")` keeps it) — needed for reverse-proxy sub-paths. Also from the Prowlarr/Seerr note: an optional connection **`publicUrl`** (browser-reachable link target) would settle Open question 8. |

### 4.2 Module layout (new files)

```
src/lib/dashboards/apps/qbittorrent/
  client.ts          // login, request-with-reauth, fetchMaindata
  session-store.ts   // per-connection cookie + sticky auth-failure store + single-flight
  map.ts             // maindata → QbittorrentSnapshot (state groups, sentinels, filter/sort)
  index.ts           // getQbittorrentSnapshot(connection, config)
src/lib/dashboards/apps/myspeed/
  client.ts          // fetchSpeedtests, fetchStatus
  map.ts             // rows → MyspeedSnapshot (windows, averages, buckets)
  index.ts           // getMyspeedSnapshot(connection, config)
src/lib/format/bitrate.ts                 // formatBitRate(mbit, t)
src/components/dashboards/widgets/qbittorrent-widget.tsx
src/components/dashboards/widgets/myspeed-widget.tsx
src/components/dashboards/widgets/app-widget-problem.tsx   // unless foundation provides it
prisma/migrations/<timestamp>_dashboard_app_widgets_qbittorrent_myspeed/migration.sql
tests/unit/dashboards/qbittorrent-map.test.ts
tests/unit/dashboards/qbittorrent-client.test.ts
tests/unit/dashboards/myspeed-map.test.ts
tests/unit/dashboards/myspeed-client.test.ts
tests/unit/dashboards/fixtures/*.json     // see §5
tests/unit/ui/qbittorrent-widget.test.tsx
tests/unit/ui/myspeed-widget.test.tsx
```

### 4.3 Existing files to change (sites found by grepping the `YOUTUBE` kind)

| File | Change |
|---|---|
| `prisma/schema.prisma` | add `QBITTORRENT`, `MYSPEED` to `enum DashboardWidgetKind` |
| `prisma/migrations/…/migration.sql` | `ALTER TYPE "DashboardWidgetKind" ADD VALUE 'QBITTORRENT'; ALTER TYPE "DashboardWidgetKind" ADD VALUE 'MYSPEED';` (same pattern and comment as `20261015120000_dashboard_feed_widgets`; values unused in the migration itself). Then `prisma generate` (never edit `src/generated`). |
| `src/lib/dashboards/widget-kinds.ts` | `WIDGET_KIND_SPECS` entries (QBITTORRENT `4×4`/min `2×2`/max `12×GRID_MAX_WIDGET_ROWS`/`needsServerData: true`; MYSPEED `4×3`/min `2×2`/…); append both to `WIDGET_KIND_ORDER` after `YOUTUBE` (or foundation's grouping). The existing unit test asserts every kind's `maxSize.h === GRID_MAX_WIDGET_ROWS`. |
| `src/components/dashboards/widget-catalog.ts` | `ICONS` (`ri-download-2-line`, `ri-speed-up-line`); no `WIDGET_SECTION_HREF` entry |
| `src/lib/dashboards/widget-payloads.ts` | types of §3.1/§3.2 + two union members; keep the file dependency-free |
| `src/lib/validation/dashboards.ts` | `qbittorrentConfigSchema`, `myspeedConfigSchema`, entries in `WIDGET_CONFIG_SCHEMAS`, `QbittorrentConfig`/`MyspeedConfig` aliases, exported enums `QBITTORRENT_FILTERS`, `QBITTORRENT_SORTS`, `MYSPEED_RANGES` |
| `src/lib/services/dashboard-widget-data.ts` | two `case`s in `resolveOne` (see §4.5); never throw for expected failures |
| `src/components/dashboards/widgets/widget-body.tsx` | two `case`s |
| `src/components/dashboards/widget-config-fields.tsx` | two form blocks + `connectionId` `TargetSelect` (needs F9 in `WidgetTargets`) |
| `src/lib/services/dashboard-widget-targets.ts` | `connections` option lists (F9) |
| `src/lib/format/bytes.ts` | add `formatByteRate(bytesPerSecond: number, t?)` using the existing `BYTE_UNITS` |
| `src/messages/{en,ru,lv}/dashboards.json` | keys of §4.7 |
| `docs/architecture.md` | changelog entry + short §7E subsection on the two kinds (the file documents every earlier kind this way) |
| existing tests | `tests/unit/ui/dashboard-widget-config.test.tsx` (`WidgetTargets` fixture gains `connections`), `tests/unit/validation/dashboards.test.ts` (kind loops already iterate `WIDGET_KIND_ORDER`; add per-kind cases) |

### 4.4 Types, schemas and signatures

**Zod config schemas** (`src/lib/validation/dashboards.ts`, using the existing `titleField` and `listLimitField`):

```ts
export const QBITTORRENT_FILTERS = ["all","downloading","seeding","paused","errored","active"] as const;
export const QBITTORRENT_SORTS = ["speed","progress","eta","added","ratio","size","name"] as const;
export const MYSPEED_RANGES = ["24h","7d","30d"] as const;

const qbittorrentConfigSchema = z.object({
  title: titleField,
  connectionId: z.string().min(1).nullable().default(null),
  showTorrents: z.boolean().default(true),
  filter: z.enum(QBITTORRENT_FILTERS).default("downloading"),
  sort: z.enum(QBITTORRENT_SORTS).default("speed"),
  descending: z.boolean().default(true),
  hideCompleted: z.boolean().default(false),
  showFooter: z.boolean().default(true),
  limit: listLimitField,
});

const myspeedConfigSchema = z.object({
  title: titleField,
  connectionId: z.string().min(1).nullable().default(null),
  range: z.enum(MYSPEED_RANGES).default("24h"),
  showChart: z.boolean().default(true),
});
```

`connectionId` only has to be a plausible id string here; *existence, workspace and type* are enforced by the resolver through F1 (an invalid/foreign id yields `unavailable: connection_missing`, not a 4xx on save, so a deleted connection degrades one tile — the same isolation the dashboard resolver already guarantees).

**Client / service signatures**

```ts
// qbittorrent/client.ts
export type QbAuthMode = "apiKey" | "password" | "none";
export interface QbRawMaindata { rid: number; full_update?: boolean;
  torrents?: Record<string, Record<string, unknown>>; server_state?: Record<string, unknown> }
export class QbittorrentError extends Error { constructor(readonly problem: AppWidgetProblem, message: string) }
export async function fetchQbittorrentMaindata(connection: AppConnection): Promise<QbRawMaindata>;
export function parseSessionCookie(setCookie: string[]): { name: string; value: string } | null;
export function interpretLoginResponse(status: number, body: string): "ok" | "bad_credentials" | "banned" | "unexpected";

// qbittorrent/map.ts   (pure, no I/O; takes `now` for deterministic tests)
export function classifyState(state: string): QbittorrentStateGroup;
export function buildQbittorrentSnapshot(raw: QbRawMaindata, config: QbittorrentConfig, now: Date): QbittorrentSnapshot;

// qbittorrent/index.ts
export async function getQbittorrentSnapshot(connection: AppConnection, config: QbittorrentConfig, now?: Date): Promise<AppWidgetResult<QbittorrentSnapshot>>;

// myspeed/client.ts
export interface MyspeedRawTest { id: number; ping: number; download: number; upload: number; error?: string; created: string; type?: string; time?: number }
export async function fetchMyspeedTests(connection: AppConnection): Promise<MyspeedRawTest[]>;   // GET /api/speedtests?hours=720&limit=1000
export async function fetchMyspeedStatus(connection: AppConnection): Promise<{ paused: boolean; running: boolean } | null>;
export function myspeedAuthHeaders(password: string | undefined): Record<string, string>; // x-password (URI-encoded) + password when Latin-1 safe

// myspeed/map.ts
export function buildMyspeedSnapshot(tests: MyspeedRawTest[], status: {paused:boolean;running:boolean}|null, config: MyspeedConfig, now: Date): MyspeedSnapshot;

// myspeed/index.ts
export async function getMyspeedSnapshot(connection: AppConnection, config: MyspeedConfig, now?: Date): Promise<AppWidgetResult<MyspeedSnapshot>>;

// format
export function formatBitRate(mbit: number, t: (key: "unitMbit" | "unitGbit") => string): string;
export function formatByteRate(bytesPerSecond: number, t?: (key: "unitBps" | "unitKbps" | "unitMbps" | "unitGbps") => string): string;
```

**Resolver wiring** (`resolveOne`): parse config like every other kind (`parseWidgetConfigOrDefaults("QBITTORRENT", widget.config)` → `QBITTORRENT_CONFIG_INVALID` error string only for the impossible case); `if (!config.connectionId) return { kind, data: { state: "not_configured" } }`; `const connection = await getAppConnection(workspaceId, config.connectionId, "QBITTORRENT")`; `null` ⇒ `{ state: "unavailable", problem: "connection_missing", lastKnown: null }`; otherwise `return { kind, data: await getQbittorrentSnapshot(connection, config, now) }`. `getQbittorrentSnapshot` converts every `QbittorrentError`/`AppFetchError` into `unavailable`; anything else (a bug) propagates and lands in the existing per-widget error card.

### 4.5 qBittorrent request algorithm (reference)

```
snapshot = cache.get(`qb:${conn.id}:${conn.revision}`, () => load())
load():
  authHeaders = mode==apiKey ? {Authorization:`Bearer ${key}`} : cookie ? {Cookie:`${name}=${value}`} : {}
  r = appFetch(base/api/v2/sync/maindata?rid=0, {headers, maxBodyBytes: 16MiB, timeoutMs: remaining budget of a shared 15 s deadline})
  if r.status == 403 and mode == password:        // session missing/expired
      if stickyAuthFailure(conn.id, conn.revision) throw cached problem   // no login until revision change / retest
      singleFlight(conn.id, login)                // POST auth/login, urlencoded, no Origin/Referer
      r = appFetch(... with the new cookie)       // exactly one retry
  if r.status == 401 or 403:  throw problem per §2.1.7
  if r.status != 200 or body not JSON object with server_state: throw bad_response
  return JSON.parse(r.text)
```
`base` is built with `new URL("api/v2/…", baseUrl ending in "/")` so a reverse-proxy path prefix (`https://host/qbt/`) is preserved.

### 4.6 Order of work

1. Align with the foundation on §4.1 (F1–F11) — **blocking**: F3 (status+headers+POST) and F6 (typed-failure cache) gate the clients.
2. Pure parts first (no foundation needed): `map.ts` ×2, `formatBitRate`/`formatByteRate`, Zod schemas, payload types + unit tests.
3. Clients + session store against a mocked `appFetch`.
4. Enum/migration/exhaustive sites, resolver cases, `WidgetBody`.
5. Widget components, config fields, i18n en → ru/lv.
6. Connection testers (F8), docs, manual verification matrix (§5.4).

### 4.7 i18n keys (namespace `dashboards`, English base in `src/messages/en/dashboards.json`; every key mirrored in `ru` and `lv` — `tests/unit/i18n/message-parity.test.ts` enforces parity, `pnpm lint` rejects non-English text in `src/`)

* `kinds.QBITTORRENT.title|description`, `kinds.MYSPEED.title|description`
* shared (skip if foundation has them): `app.connectionLabel`, `app.connectionPlaceholder`, `app.noConnectionsHint`, `app.notConfigured`, `app.staleSince` (`"Showing data from {time}"`), `app.problem.<unreachable|timeout|tls_error|auth_required|auth_failed|banned|sso_redirect|bad_response|connection_missing>.title|hint` (18 keys)
* `qbittorrent.`: `downloadLabel`, `uploadLabel`, `countDownloading`, `countSeeding`, `countPaused`, `countErrored`, `empty`, `emptyLibrary`, `moreCount`, `filterLabel`, `filter.{all,downloading,seeding,paused,errored,active}`, `sortLabel`, `sort.{speed,progress,eta,added,ratio,size,name}`, `descendingLabel`, `hideCompletedLabel`, `showTorrentsLabel`, `showFooterLabel`, `globalRatio`, `freeSpace`, `sessionDownloaded`, `sessionUploaded`, `allTimeDownloaded`, `allTimeUploaded`, `altSpeedOn`, `connection.{connected,firewalled,disconnected}`, `group.{downloading,stalledDownload,seeding,stalledUpload,queued,checking,paused,error,moving,unknown}`, `etaUnknown`, `ratioUnknown`, `unit{Bps,Kbps,Mbps,Gbps}`
* `myspeed.`: `latestLabel`, `downloadLabel`, `uploadLabel`, `pingLabel`, `lastTest` (`"Last test {time}"`), `lastTestFailed`, `noTests`, `average.{h24,d7,d30}`, `rangeLabel`, `range.{24h,7d,30d}`, `showChartLabel`, `paused`, `running`, `failedCount` (ICU plural), `coverageNote` (`"Based on the last {hours} h of tests"`), `chartAria`, `unitMbit`, `unitGbit`, `unitMs`
* `duration.{days,hoursMinutes,minutes,seconds}` for ETA (ICU placeholders; translators own the unit letters). Relative times reuse `justNow/minutesAgo/hoursAgo/daysAgo` and `formatRelativeTime`.

### 4.8 Acceptance criteria

* **AC1** `parseWidgetConfig("QBITTORRENT", {})` and `("MYSPEED", {})` succeed with the defaults above; the picker can add either kind with no config; both render the "not configured" tile.
* **AC2** With a valid connection the tile shows the figures of §3 from one `maindata` request (qBittorrent) / one list + one status request (MySpeed) per cache window; two widgets on the same connection cause **one** upstream request per window.
* **AC3** qBittorrent state strings from 4.6.7 (`pausedUP/DL`), 5.0+ (`stoppedUP/DL`, `forcedMetaDL`) and an unknown string all classify without throwing; counts follow §3.1.
* **AC4** Password mode: first poll logs in exactly once (concurrent widgets/polls share the login), later polls reuse the cookie; a 403 triggers exactly one re-login + retry; a wrong password yields `auth_failed` and **no further login attempt** on later polls (100 simulated polls ⇒ exactly 1 login request) until the connection revision changes or an explicit retest; login 403 ⇒ `banned`, next attempt not before ≈ 60 min (verified with a fake clock). `Set-Cookie` names `SID` and `QBT_SID_8080` both work.
* **AC5** API-key mode sends `Authorization: Bearer` and never calls `auth/login`; mode "none" never sends credentials.
* **AC6** MySpeed: both password headers are sent when configured and none when not; failed tests (`error`, `-1` values) never enter averages and appear as gaps; an empty list shows the "no tests yet" state; `truncated`/`coverageHours` are right when the page ends inside a window.
* **AC7** Every expected failure (unreachable, timeout, TLS, 401/403, bad body) produces an `unavailable` payload with a typed `problem`; the rendered tile is localized in en/ru/lv and contains no URL, body, cookie or credential.
* **AC8** Bodies larger than the per-call cap (16 MiB for maindata) end in `bad_response`, not an out-of-memory crash.
* **AC9** A `connectionId` that belongs to another workspace, or to a connection of the other type, resolves to `connection_missing` (integration test against the real service layer).
* **AC11** A `3xx` answer with a `Location` header, or a `200` with `Content-Type: text/html` where JSON was expected, (SSO/forward-auth proxy such as the lab's Authentik) is **not followed** (redirect case) and yields `sso_redirect` for both widgets, never a login attempt; the redirect target is never requested and never shown with its query string.
* **AC10** `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` pass; message parity test passes; widgets render at 2×2 without overflow and the config dialog works with keyboard only (labels, `aria-label` on the chart).

---

## 5. Test plan

### 5.1 Unit (`tests/unit/**`, no network, `vi.stubGlobal("fetch", …)` or a mocked `appFetch` as `tests/unit/dashboards/rss.test.ts` does; fake timers with `toFake: ["Date"]`)

Fixtures live in `tests/unit/dashboards/fixtures/` as JSON captured/hand-built from the documented shapes:

| Fixture | Content |
|---|---|
| `qb-maindata-5.3-full.json` | `full_update: true`, ~12 torrents covering every state group (incl. `stoppedUP`, `forcedMetaDL`, `moving`, `missingFiles`, `eta: 8640000`, `ratio: -1`), `server_state` with `global_ratio: "1.37"`, `free_space_on_disk`, `use_alt_speed_limits: true` |
| `qb-maindata-4.6.json` | same set using `pausedUP/pausedDL`, no `forcedMetaDL`, `global_ratio: "-"`, `free_space_on_disk: 0` |
| `qb-maindata-empty.json` | `torrents` absent/`{}` |
| `myspeed-tests-109.json` | 40 rows over 30 days incl. two failed rows (`error`, `-1`s) and rows at the exact 24 h/7 d boundaries |
| `myspeed-tests-dev.json` | same plus `jitter`, `serverName`, `serverHost` (unknown fields must be ignored) |

Cases:

* `qbittorrent-map.test.ts`: `classifyState` table (all strings of §2.1.3 + garbage); count semantics; sentinel handling (`eta`, `ratio`, `global_ratio`, limits `0`); `filter` × `hideCompleted` × `sort` × `descending` × `limit` matrix; `matchingCount`; name truncation; `freeSpaceBytes` null for `≤ 0`; payload contains none of `magnet_uri`/`content_path`/`save_path`.
* `qbittorrent-client.test.ts` (mock `appFetch`, fake clock): `302` + `Location` ⇒ `sso_redirect` without a second request; login interpretation for 200+`Ok.`, 200+`Fails.`, 204, 401, 403; cookie parsing for `SID=…; path=/`, `QBT_SID_8080=…; HttpOnly; SameSite=Strict`; 403→login→retry flow with exact call sequence; single-flight with 5 concurrent callers ⇒ 1 login; sticky auth failure (100 polls after a failed login ⇒ still 1 login request) and its reset on revision change / retest, `banned` ≈ 60 min wait; API-key headers; mode none; base-URL path prefix; no `Origin`/`Referer` header on login; API key sent only as `Authorization: Bearer`; maindata 404/HTML/oversized ⇒ `bad_response`; cache TTL behaviour (15 s hit, expiry, failure TTLs).
* `myspeed-map.test.ts`: lab-shaped fixture (a month of failed rows with `-1`/`null`/NaN values and `error`, then a few days of good rows: averages ignore failures, `coverageHours` ≈ the good span, "N failed in 30 d"); windows and averages (hand-computed expected values), exclusion of failed rows, gaps in `history`, bucket downsampling ≤ 120, `truncated`/`coverageHours`, empty list, latest failed.
* `myspeed-client.test.ts`: header construction (`x-password` URI-encoding with a non-ASCII password; no `password` header when not Latin-1; no headers without password), request URL (`hours=720&limit=1000`), 401 with/without password ⇒ `auth_failed`/`auth_required`, `status` failure tolerated, dev-shaped rows accepted.
* `validation/dashboards.test.ts`: defaults, rejects bad enums, `limit` range, `connectionId: ""` rejected.
* `ui/qbittorrent-widget.test.tsx`, `ui/myspeed-widget.test.tsx` (jsdom, `renderWithIntl`): not-configured, ready (2×2 and default content present), unavailable per problem key with localized text, stale `lastKnown` line, "and N more", chart `aria-label`.
* `ui/dashboard-widget-config.test.tsx` additions: connection select, filter/sort selects, checkboxes patch the right keys.
* `i18n/message-parity` (existing) covers the key mirror; `check:base-language` covers the lint rule.

### 5.2 Integration (`tests/integration/**`, test Postgres)

* Adding both kinds with no config yields their defaults (mirrors the weather test); migration applies.
* **AC9**: a widget whose `connectionId` points at another workspace's connection, and at a connection of the other type, resolves to `connection_missing` and never reaches the network (assert the fetch mock is not called).

### 5.3 E2E (Playwright, optional smoke)

A tiny stub HTTP server (started by the spec) emulating `auth/login` + `sync/maindata` and `/api/speedtests`, a connection pointing at it, add each widget, assert figures and a problem state when the stub answers 403. Only if the foundation's connection UI is stable by then.

### 5.4 Manual verification matrix (before release; not claims)

qBittorrent 4.6.7, 5.0.x, 5.2.x/5.3.x in Docker × {password, API key (≥5.2), whitelist bypass} × {direct, port-mapped (Host-header 401), reverse-proxy sub-path}; wrong password ⇒ exactly one failed login then silence (check qBittorrent's log / ban state), plus a deliberately banned IP ⇒ `banned`; a 5 000-torrent library to **measure** maindata size/time (replaces the ESTIMATEs in §2.1.5); MySpeed 1.0.9 (password none / "read" level / full password) and `germannewsmaker/myspeed:development` [S32]; both after a container restart (session loss).

---

## 6. Open questions

1. **Credential shape**: is `{apiKey?} | {username?, password?}` as optional-everything acceptable for the foundation's connection form, including "no credentials" for subnet-whitelisted qBittorrent?
2. **Kinds**: one enum value per app (as planned) or does the foundation prefer a generic `APP` kind with an `app` discriminator? Each new value costs a Postgres enum migration plus the exhaustive `Record`/`switch` sites (§4.3) and three locales.
3. **Faster refresh** for the torrent widget: 60 s feels slow for live speeds. A per-widget interval would need a change in `dashboard-view.tsx` (one global poll today); out of scope here — decide separately.
4. **Category filter** for qBittorrent (and tags): needs the category list in the config dialog targets (a `torrents/categories` call at dialog load) or free-text input. Deferred; is it wanted for v1?
5. **MySpeed units**: Mbit/s only (what the API stores) or an optional MB/s toggle?
6. **Delta sync** threshold: if a measured library makes a 15 s full snapshot too heavy (§5.4), we add `rid` deltas with an API-key-sharing guard. What library size must v1 comfortably support? (No source gives a number; I assume ≤ ~5 000 torrents.)
7. **History for qBittorrent speeds**: only possible with an InSpotter-side sampler; skip permanently or schedule for v2?
8. **Header link to the app**: the frame supports only internal `Link`s (`WIDGET_SECTION_HREF`); an "Open qBittorrent/MySpeed" external link built from the connection's base URL needs a frame change — foundation or us?
9. **Mutating actions** (alt-speed toggle, pause all, run speed test): wanted at all, and under which permission model?
10. **Sub-path / SSO**: reverse-proxy sub-paths are supported by construction (§4.5); SSO forward-auth in front of the apps is **not** supported as such: it is detected (`sso_redirect`) and the operator must use a direct URL or a no-SSO API route (§7 shows the home lab needs exactly this for qBittorrent) — confirm.
11. **MySpeed 1.1**: the `development` branch already breaks `/averages`, `/statistics` and the `hours` filter [S35][S37]. When it is released, re-verify and (if the list contract holds) nothing changes; if not, version-gate in `client.ts`.
12. **Stale data**: show `lastKnown` for up to 10 min after a failure (needs F6 stale-if-error) or drop to the problem card immediately?
13. **Retest UX**: after a sticky `auth_failed`, should the tile offer a "Retry" button (a real login attempt that counts toward the ban) or only point to editing the connection? Depends on the foundation's connection form (F8).
14. **`proxyAuth` vs API-key `Authorization: Bearer`** on qBittorrent ≥ 5.2: both want the `Authorization` header. Theoretical in the user's lab (v5.1.4), but the connection design must pick a rule (e.g. proxy credentials only when the app is in password/none mode, or a no-SSO route for the app's API).

## 7. Real deployment notes

Evidence from the owner's home lab (repository `E:\Projects\home-server`, read-only; only the non-secret files listed by the requesting session were read, no `.env`/`SECRETS*` files, no credentials used). Facts below are quoted from those files unless marked **PROBE** (my own unauthenticated GET, 2026-12-11 ≈ 21:29 UTC from the dev PC) or **UNVERIFIED**.

**Topology**

| Item | Fact | Source file |
|---|---|---|
| qBittorrent | `lscr.io/linuxserver/qbittorrent:latest`, image built **2026-01**, `WEBUI_PORT=8080`, 7 torrents, 4 × ~35 GB 4K downloads in flight; runs inside the **network namespace of the `amneziawg` VPN container** (`172.27.27.150:8080` on the NAS docker network `arr-stack`). The host port 8080 was **closed on 2026-12-10**; the only way in is Traefik. **Live facts (reported by the requesting session from the user's authenticated browser, not re-checked by me): qBittorrent v5.1.4** — i.e. WebAPI 2.11.4-class: `stoppedUP/stoppedDL`, cookie `SID`, login `200 Ok./Fails.`, **no API-key support** (§2.1.2). Its WebUI has `bypass_local_auth = true` and `bypass_auth_subnet_whitelist` = `172.27.27.26/32` (Traefik), so **behind Traefik there is no qBittorrent login at all**; the only gate is Authentik forward-auth. | `00-qnap/containers-usage.md`, `00-qnap/stacks/arr-1/docker-compose.yml`, `00-qnap/stacks/amneziawg/docker-compose.yml` |
| qBittorrent routing | Traefik router `qbittorrent.nas.neutron.lv` with the **Authentik forward-auth middleware**. The routes file says explicitly: *"qBittorrent and Jackett get no such [API] bypass: their API has no key of its own here"*, whereas Radarr/Sonarr/Lidarr have `*-api` routers (`PathPrefix(/api/)`) that skip Authentik. | `00-qnap/stacks/traefik/dynamic/routes.yml` |
| MySpeed | MySpeed **1.0.9** (`germannewsmaker/myspeed`; live: `/api/config` shows `passwordLevel` **"none"**, cron **every 3 h** `0 0,3,6,…,21 * * *`, provider `ookla` server 7322; `/api/info/version` and `/api/speedtests` answer **200 with no app password** — only Authentik gates it) in Proxmox CT 104 `tools`, published only on `10.40.40.39:5216` (LAN name `192.168.88.39`); via Traefik `myspeed.hm.neutron.lv` behind Authentik (`authentik-hm`). Test provider **Ookla** (server 7322, Riga) since 2026-12-07; the Cloudflare provider failed every test from **2026-11-07** ("Validation error", ping came out NaN; upstream gnmyt/myspeed#1460, no newer release). A PWA service-worker override is mounted over `/myspeed/build/sw.js` (irrelevant for the API). | `00-pve-24/README.md`, `00-pve-24/ct-104-tools/stacks/myspeed/compose.yaml`, `00-pve-24/traefik/dynamic/routes.yml` |
| InSpotter | Runs in the same CT 104 (`10.40.40.39:5075`, `dashboard.hm.neutron.lv`, replaced Homarr on 2026-12-10), compose network `dockge_default` (as MySpeed's compose declares; InSpotter's own network membership **UNVERIFIED**). So the sensible MySpeed base URL is `http://10.40.40.39:5216` (or `http://myspeed:5216` on `dockge_default`), not the Traefik name. | `00-pve-24/README.md` |

**LIVE-CONFIRMED (via the user's authenticated browser, reported by the requesting session):** `GET /api/status` is **404** on MySpeed 1.0.9. The plan never uses that route — the optional paused/running flag comes from `GET /api/speedtests/status` (§2.2.3, source-derived; **not confirmed live**). Because that call is optional and failure-tolerant (`status` ⇒ `null` flags), nothing breaks if it is missing on a given build; do not make any state depend on it.

**PROBE results (all GET, no credentials, no POST to `auth/login`)**

| Request | Result |
|---|---|
| `http://10.40.40.39:5216/api/speedtests/status` and `…/api/speedtests?hours=720&limit=3` | timeout after 6 s (the `10.40.40.x` VLAN is not routable from the dev PC) |
| `http://192.168.88.39:5216/…` | connection refused (the port is bound to `10.40.40.39` only) |
| `http://192.168.88.50:8080/api/v2/app/webapiVersion` | connection refused (port closed 2026-12-10, as documented) |
| `https://qbittorrent.nas.neutron.lv/api/v2/app/webapiVersion` | **302** to `auth.hm.neutron.lv/application/o/authorize/…` (Authentik) |
| `https://myspeed.hm.neutron.lv/api/speedtests/status` | **302** to `auth.hm.neutron.lv/application/o/authorize/…` (Authentik) |

Consequence: nothing about the live qBittorrent/MySpeed responses could be confirmed from here; the version-dependent claims in §2 stay source-derived. What the probes *do* prove is the failure mode below.

**What the real deployment changes in the plan**

1. **SSO proxies answer API calls with a 302 + HTML.** If an operator enters the Traefik URL, a naive client follows the redirect and fails with `bad_response` (or worse, treats the login page as data). Hence the new problem `sso_redirect` (§2.1.7, §2.2.5), `appFetch` option `redirect: "manual"` (F3), and an acceptance check (AC11 below). It also means the recommended qBittorrent connection in this lab is *not* `https://qbittorrent.nas.neutron.lv`; options for the operator: (a) a Traefik router for `Host(qbittorrent.nas.neutron.lv) && PathPrefix(/api/)` without Authentik, like the existing `radarr-api` routers — safe only because qBittorrent's own login (or, on ≥ 5.2, an API key) still guards it; (b) a direct route from CT 104 to `172.27.27.150:8080` (**routing from CT 104 to the NAS docker network: UNVERIFIED**; the host port is closed). On v5.1.4 there is no API key, but none is needed: requests arriving from Traefik's whitelisted address are unauthenticated by qBittorrent itself, so mode "none" (§2.1.2 subnet whitelist) is the correct connection mode and no login — hence no ban risk — exists in this lab; the open question is only how InSpotter passes Authentik (§7.5).
2. **Real-world proof for the session/ban design.** `containers-usage.md` §3 documents that the previous Homarr in CT 104 logged in to qBittorrent's WebAPI **anew on every refresh (~every 4.5–5 s)** through Traefik: **95 login entries** in the visible log, all from Traefik's address `172.27.27.26`, and qBittorrent sat at **24–54 % CPU** (the file lists it as "Biggest lever #1", partly attributed to this; the VPN container adds 40–83 % for the 4K downloads). Two lessons for the design: login only when no valid cookie exists (§3.3 session store; AC4), and — because qBittorrent only sees the **proxy's** IP unless "reverse proxy support" is configured — a ban triggered by InSpotter's wrong password would block *Traefik's address*, i.e. every client behind that proxy including the operator's own browser. That is why §2.1.2/§3.3 stop after the first failed login. (The same file notes the exact Homarr widget was not identified.)
3. **MySpeed fixture realism.** From 2026-11-07 to 2026-12-07 every scheduled test failed, so the 30-day window on 2026-12-11 holds roughly 240 *failed* rows (3-hourly) (`-1` values, `error: "Validation error"`; ping may have been stored as NaN/`null` — **UNVERIFIED**) and only ~4 days (≈ 24 rows) of good Ookla results. Required behaviour, now also in the test plan: failed rows never enter the averages; `sampleCount` and `coverageHours` tell the truth ("based on the last 4 days"); the mapper tolerates `-1`, `null` and non-finite numbers without throwing; the tile shows "N failed in 30 d" rather than an empty state. The cron is actually every 3 h (live config), so the failure period is ≈ 240 rows and the 30-day window ≈ 240 rows in total — far below `limit=1000`; the density/`truncated` logic is therefore only a safety net here (the hourly default in §2.2.4 still applies to other installs). The fixture shape (failures then good rows) is unchanged.
4. **Sub-path / reverse-proxy coverage.** Both apps here are host-routed (no sub-path), so sub-path support (§4.5, `new URL(…, base/)`) remains covered by unit tests only. Host-header validation: the old Homarr's logins through `qbittorrent.nas.neutron.lv` evidently succeeded (they were logged), so either validation is off or that name is allow-listed — **UNVERIFIED**, check in the preferences read below.

**5. Decision — how InSpotter gets through Authentik: option A, `proxyAuth = Basic`.** *Reported by the requesting session as approved by the user and verified live by it (an Authentik service account; the forward-auth outposts — MySpeed provider `forward_single`, NAS provider `forward_domain`, `intercept_header_auth = true` — accept `Authorization: Basic <user>:<app-password>`; without auth every API path answers 302, with it qBittorrent `/api/v2/app/version` → 200 text/plain, `/api/v2/transfer/info` → 200 JSON, MySpeed `/api/info/version` and `/api/speedtests` → 200 JSON). I did not repeat these calls myself.* The `proxyAuth` slot is therefore **`{ kind: "basic", username, password }`** (Bearer stays an optional later variant). The qBittorrent ≥ 5.2 `Authorization: Bearer` collision named under A below is **theoretical for this lab (v5.1.4 has no API key)**; the client still must not send two `Authorization` headers, so on ≥ 5.2 with both an API key and `proxyAuth` the plan needs a separate mechanism (open question 14). Original analysis kept below for the record.

**Options considered:** Both apps have *no application-level auth in practice* (qBittorrent whitelists Traefik's IP; MySpeed has `passwordLevel` none), so the connection needs two things the plan now carries: (i) an **`auth: none`** mode for both (qBittorrent already has "none" in §2.1.2; MySpeed's "no password" is the same); (ii) an optional **proxy-credentials** field on the connection — `proxyAuth: { kind: "basic", username, password } | { kind: "bearer", token }` sent as `Authorization` on every request (reported by the requesting session: Authentik proxy outposts accept `Authorization: Basic <service-account:app-password>` or `Bearer`; **UNVERIFIED by me** — depends on the provider's header-auth/"intercept header authentication" setting). Alternatives for the user to pick: **A** InSpotter uses the proxy credentials against the Traefik URL (needs F1 to store them encrypted, and `Authorization` must not collide with qBittorrent's own `Bearer` API key on ≥ 5.2 — then a separate header or a no-Authentik route is required); **B** a Traefik router that lets InSpotter's source address (`10.40.40.39`) skip Authentik, or direct access to `172.27.27.150:8080` / `10.40.40.39:5216` (the simplest here: both apps then run in "none" mode); **C** leave as is and accept `sso_redirect`. **Chosen: A.** Foundation impact: F1 gains the optional `proxyAuth` secret slot; §3.5 security notes get a line that the proxy credential is as sensitive as the app's.

**Clarification on the Traefik path (second note from the requesting session).** From the dev PC the direct ports do not answer, so both apps are reachable only through Traefik + Authentik. Checked in `00-qnap/stacks/traefik/dynamic/routes.yml`: there is **no** bypass router for qBittorrent (only `qbittorrent` with the `authentik` middleware) and none for MySpeed except the no-auth `/sw.js` router (`myspeed-sw`, irrelevant to the API). The old Homarr logins through Traefik (source `172.27.27.26`) were logged in the 2026-12-06 snapshot, **before** Authentik was put in front of the media apps on 2026-12-10, so they do not show a working bypass path today — an API call through the current Traefik URL gets the Authentik `302`. Design rule that follows: the connection layer must treat an HTML/redirect-to-login response (3xx with `Location`, or `200 text/html` where JSON was expected) as `sso_redirect`, distinct from `auth_failed` (wrong app credentials) and from `bad_response`; `sso_redirect` must never trigger a login attempt and never feeds the failed-login ban logic. Live probes stay unauthenticated GET only; `POST /auth/login` is never sent from this session.

**Requests that need credentials or an inside-LAN vantage point (for the user to approve; I did none of them)**

Run from CT 104 or the NAS shell, **never in a loop**, one attempt each, credentials supplied by the user and never printed:

| # | Request | Purpose |
|---|---|---|
| R1 | *(not needed in this lab: Traefik is whitelisted, no login happens)* qBittorrent (direct URL `http://172.27.27.150:8080` from the NAS, or a no-SSO route): `POST /api/v2/auth/login` **once**, only after the user confirms the username/password are right (a failure counts toward the ban, and behind Traefik the banned address is Traefik's) | obtain a session; alternatively the user creates an API key in the WebUI (≥ 5.2) and I use `Authorization: Bearer` with no login |
| R2 | ~~`GET /api/v2/app/version`~~ **answered: v5.1.4** | — |
| R3 | `GET /api/v2/sync/maindata?rid=0` (count torrents, measure bytes and time; `server_state.free_space_on_disk`, `global_ratio` type) | replaces the §2.1.5 ESTIMATE for this library; confirms the `stoppedUP` vs `pausedUP` spelling live |
| R4 | `GET /api/v2/app/preferences` — read only these keys: `web_ui_host_header_validation_enabled`, `web_ui_domain_list`, `web_ui_max_auth_fail_count`, `web_ui_ban_duration`, `web_ui_session_timeout`, `web_ui_reverse_proxy_enabled`, `web_ui_csrf_protection_enabled`, `bypass_local_auth`, `bypass_auth_subnet_whitelist_enabled`, `web_ui_api_key` presence only | confirms ban/Host-validation defaults on the real instance (do not print usernames or the key) |
| R5 | MySpeed from CT 104: `GET http://10.40.40.39:5216/api/speedtests/status` and `GET /api/speedtests?hours=720&limit=1000` (save the JSON as a fixture, count rows/failed rows, size in KB; add the `password` header only if a password is set) | live check of the 1.0.9 release contract: row shape, `error` text, NaN/`-1` handling, whether the limit/hours order matches §2.2 |
| R6 | MySpeed: `GET /api/speedtests?hours=24` (default `limit=10`) and `GET /api/speedtests/averages` | confirm the `limit`-before-`hours` quirk and the raw first element on 1.0.9 |

---

## Appendix A — Sources

Pinned to tags/SHAs unless stated. Fetched 2026-12-11.

qBittorrent
* **[S1]** WebUI API (qBittorrent 5.0) wiki — https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0) (unpinned wiki; also used: raw https://raw.githubusercontent.com/wiki/qbittorrent/qBittorrent/WebUI-API-(qBittorrent-5.0).md)
* **[S2]** WebUI API (qBittorrent 4.1) wiki — https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-4.1) (unpinned)
* **[S3]** WebAPI changelog @ master `cc47810` — https://github.com/qbittorrent/qBittorrent/blob/cc4781015c3b13abffa518f9cda8bc8e84bc2664/WebAPI_Changelog.md ; at tag 5.2.0 — https://github.com/qbittorrent/qBittorrent/blob/release-5.2.0/WebAPI_Changelog.md
* **[S4]** `API_VERSION` per tag — https://github.com/qbittorrent/qBittorrent/blob/release-4.6.7/src/webui/webapplication.h ; https://github.com/qbittorrent/qBittorrent/blob/release-5.0.0/src/webui/webapplication.h ; https://github.com/qbittorrent/qBittorrent/blob/release-5.1.0/src/webui/webapplication.h ; https://github.com/qbittorrent/qBittorrent/blob/release-5.2.0/src/webui/webapplication.h ; https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/webui/webapplication.h
* **[S5]** `webapplication.cpp` (session/cookie, API key, CSRF, ban, `isAuthNeeded`) — https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/webui/webapplication.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-4.6.7/src/webui/webapplication.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-5.0.0/src/webui/webapplication.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-5.2.0/src/webui/webapplication.cpp ; master (2.17.0 behaviours) https://github.com/qbittorrent/qBittorrent/blob/cc4781015c3b13abffa518f9cda8bc8e84bc2664/src/webui/webapplication.cpp
* **[S6]** `authcontroller.cpp` — https://github.com/qbittorrent/qBittorrent/blob/release-4.6.7/src/webui/api/authcontroller.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-5.0.0/src/webui/api/authcontroller.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/webui/api/authcontroller.cpp ; master https://github.com/qbittorrent/qBittorrent/blob/cc4781015c3b13abffa518f9cda8bc8e84bc2664/src/webui/api/authcontroller.cpp
* **[S7]** `serialize_torrent.cpp` — https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/webui/api/serialize/serialize_torrent.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-4.6.7/src/webui/api/serialize/serialize_torrent.cpp ; master (ratio clamp) https://github.com/qbittorrent/qBittorrent/blob/cc4781015c3b13abffa518f9cda8bc8e84bc2664/src/webui/api/serialize/serialize_torrent.cpp
* **[S8]** `synccontroller.cpp` — https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/webui/api/synccontroller.cpp
* **[S9]** `transfercontroller.cpp` — https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/webui/api/transfercontroller.cpp
* **[S10]** `torrentscontroller.cpp` — https://github.com/qbittorrent/qBittorrent/blob/release-4.6.7/src/webui/api/torrentscontroller.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-5.0.0/src/webui/api/torrentscontroller.cpp ; https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/webui/api/torrentscontroller.cpp
* **[S11]** `preferences.cpp` (defaults: SessionTimeout 3600, SessionsCountLimit 15, MaxAuthenticationFailCount 5, BanDuration 3600, CSRFProtection true, HostHeaderValidation true) — https://github.com/qbittorrent/qBittorrent/blob/release-5.3.1/src/base/preferences.cpp

Other dashboards
* **[S12]** Homepage qBittorrent widget docs — https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/docs/widgets/services/qbittorrent.md
* **[S13]** Homepage `src/widgets/qbittorrent/component.jsx` — https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/qbittorrent/component.jsx
* **[S14]** Homepage `src/widgets/qbittorrent/proxy.js` and `widget.js` — https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/qbittorrent/proxy.js
* **[S15]** Homarr downloads widget options — https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/widgets/src/downloads/index.ts ; docs https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/apps/docs/docs/widgets/downloads/index.mdx
* **[S16]** Homarr qBittorrent integration — https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/integrations/src/download-client/qbittorrent/qbittorrent-integration.ts
* **[S17]** Homarr item/status types — https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/integrations/src/interfaces/downloads/download-client-items.ts
* **[S18]** Homarr cache TTL (10 s) and router refresh — https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/request-handler/src/downloads.ts ; https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/api/src/router/widgets/downloads.ts ; secrets docs https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/apps/docs/docs/integrations/q-bittorent/index.mdx
* **[S19]** Glance community widgets (qBittorrent stats; tree shows speedtest-tracker, no MySpeed) — https://github.com/glanceapp/community-widgets/blob/c41000dcb2bdefc1cc31a1a13412826539f4059a/widgets/qbittorrent-stats/README.md
* **[S20]** Dashy widgets doc (no qBittorrent/MySpeed) — https://github.com/Lissy93/dashy/blob/98fc80b765146445d00fd198e2cda0b239345a10/docs/widgets.md
* **[S21]** Heimdall qBittorrent enhanced app — https://github.com/linuxserver/Heimdall-Apps/blob/7530e520925652ef179a6303a1dfeda308652f7a/qBittorrent/qBittorrent.php
* **[S22]** Homepage MySpeed docs — https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/docs/widgets/services/myspeed.md
* **[S23]** Homepage MySpeed widget — https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/myspeed/component.jsx ; https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/widgets/myspeed/widget.js
* **[S24]** Homepage credentialed proxy (sends `Password` header for `myspeed`) — https://github.com/gethomepage/homepage/blob/d563466fb49774966f0041f63b5fd51db807672f/src/utils/proxy/handlers/credentialed.js
* **[S25]** Homarr Speedtest Tracker widget (reference UX) — https://github.com/homarr-labs/homarr/blob/23c8161310f4a80f181372abc7f19216b0ed136b/packages/widgets/src/speedtest-tracker/index.ts
* **[S26]** Heimdall MySpeed enhanced app — https://github.com/linuxserver/Heimdall-Apps/blob/7530e520925652ef179a6303a1dfeda308652f7a/MySpeed/MySpeed.php (+ `livestats.blade.php` in the same folder)

MySpeed
* **[S27]** unit conversion `bandwidth / 1250 / 100` — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/util/providers/parseData.js
* **[S28]** 30-day retention (`removeOld`) — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/controller/speedtests.js
* **[S29]** route mounts — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/index.js
* **[S30]** releases (v1.0.9 latest, 2024-05-21) — https://github.com/gnmyt/myspeed/releases
* **[S31]** `development` branch (`316d327`, `package.json` version 1.0.9) — https://github.com/gnmyt/myspeed/tree/316d327008df7510971e81482ff3c98449f9947b
* **[S32]** Docker publish of `development` — https://github.com/gnmyt/myspeed/blob/316d327008df7510971e81482ff3c98449f9947b/.github/workflows/deploy_docker_dev.yml (`germannewsmaker/myspeed:development`); release image tag naming not verified (**UNVERIFIED**)
* **[S33]** password middleware 1.0.9 — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/middlewares/password.js
* **[S34]** password middleware development — https://github.com/gnmyt/myspeed/blob/316d327008df7510971e81482ff3c98449f9947b/server/middlewares/password.js
* **[S35]** development routes/controller/model/header helper — https://github.com/gnmyt/myspeed/blob/316d327008df7510971e81482ff3c98449f9947b/server/routes/speedtests.js ; https://github.com/gnmyt/myspeed/blob/316d327008df7510971e81482ff3c98449f9947b/server/controller/speedtests.js ; https://github.com/gnmyt/myspeed/blob/316d327008df7510971e81482ff3c98449f9947b/server/models/Speedtests.js ; https://github.com/gnmyt/myspeed/blob/316d327008df7510971e81482ff3c98449f9947b/server/util/passwordHeader.js
* **[S36]** 1.0.9 routes + controller — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/routes/speedtests.js ; https://github.com/gnmyt/myspeed/blob/v1.0.9/server/controller/speedtests.js
* **[S37]** 1.0.9 `/averages` + `/statistics` implementations (`listAverage`, `listStatistics`) — same controller file as [S36]
* **[S38]** `/api/info/version` — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/routes/system.js
* **[S39]** 1.0.9 model — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/models/Speedtests.js
* **[S40]** see [S27]
* **[S41]** failed test row (`-1,-1,-1,null,0,type,null,error`) — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/tasks/speedtest.js
* **[S42]** `calculateTestAverages` — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/util/helpers.js
* **[S43]** default schedule cron (`0 * * * *`) — https://github.com/gnmyt/myspeed/blob/v1.0.9/server/controller/config.js

Repo files read for this plan (all at `f9ffb23`): `src/lib/dashboards/widget-kinds.ts`, `src/components/dashboards/widget-catalog.ts`, `src/lib/dashboards/widget-payloads.ts`, `src/lib/services/dashboard-widget-data.ts`, `src/components/dashboards/widgets/widget-body.tsx`, `src/components/dashboards/widget-config-fields.tsx`, `src/components/dashboards/dashboard-widget-frame.tsx`, `src/components/dashboards/dashboard-view.tsx` (poll interval), `src/lib/validation/dashboards.ts`, `src/lib/dashboards/feeds/rss.ts`, `src/lib/dashboards/feeds/cache.ts`, `src/lib/net/feed-fetch.ts`, `src/lib/format/bytes.ts`, `src/lib/crypto/credentials.ts`, `src/lib/services/dashboard-widget-targets.ts`, `src/components/ui/time-series-chart.tsx`, `prisma/schema.prisma` (`DashboardWidgetKind`), `prisma/migrations/20261015120000_dashboard_feed_widgets`, `tests/unit/dashboards/rss.test.ts`, `tests/unit/ui/dashboard-widget-config.test.tsx`, `tests/integration/services/dashboards.test.ts`, `AGENTS.md`.
