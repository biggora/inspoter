# Self-hosted app widgets — the shared foundation

Eight dashboard widgets read from self-hosted apps: **AdGuard Home, Radarr,
Sonarr, Lidarr, Prowlarr, qBittorrent, Seerr, MySpeed**. This document is the
contract between the foundation (already merged on this branch) and the eight
per-app implementations. Read it, then read
`tests/unit/dashboards/integrations/reference-app/` — one fully worked example.

The foundation is deliberately **pre-wired**: every enum value, spec, icon,
catalog title, payload-union member, dispatcher case, config-field case and
placeholder tile for all eight apps exists already. A per-app session therefore
edits **only files inside its own app's folders** (listed in §3) plus its own
subtree of the message files. No shared file is edited, so eight sessions merge
with no conflicts.

## 1. What is in the box

| Concern                | Where                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------ |
| Saved connection model | `AppConnection` (`prisma/schema.prisma`), migration `20261212100000_app_connections` |
| Connection service     | `src/lib/services/app-connections.ts`                                                |
| Connection API         | `/api/app-connections` (+ `/[id]`, `/[id]/test`)                                     |
| Settings UI            | `/settings/integrations` (`src/components/settings/app-connection*.tsx`)             |
| Outbound HTTP          | `src/lib/net/integration-fetch.ts` (on `src/lib/net/guarded-fetch.ts`)               |
| Per-connection client  | `src/lib/dashboards/integrations/core/client.ts`                                     |
| Cache / session / auth | `core/client.ts` (`cached`), `core/session.ts`, `core/auth.ts`                       |
| Error vocabulary       | `core/errors.ts` (`IntegrationError`, stable codes)                                  |
| Widget dispatch        | `integrations/resolve.ts`, `integrations/registry.ts`                                |
| Tile building blocks   | `src/components/dashboards/widgets/integrations/shared/`                             |

### Why a new `AppConnection` model and not `ProviderCredential`

`ProviderCredential` is wired to the _hosting/DNS provider_ domain: a
`ProviderType` enum of registrars and clouds, the provider registry, the
snapshot scheduler, resource bindings and the Domains/Hosting pages that list
every credential. A Radarr key would show up there, need a fake provider type
and a no-op adapter, and trip code that assumes "credential ⇒ provider that can
list resources". The needs also differ: an app connection has a **base URL**
(the provider credential has none), a **per-connection TLS exception**, an
optional **public address**, and **username + password or API key** rather than
one token. What _is_ shared is the crypto: the same AES-256-GCM helpers
(`src/lib/crypto/credentials.ts`, `CredentialData` gained an `APP_CONNECTION`
variant), the same `CREDENTIAL_ENCRYPTION_KEY`, the same masked-hint idea and
the same backup policy (§8).

A widget's config stores **only `connectionId`** (plus the app's own display
options). It never holds a URL or a secret.

## 2. How a widget works end to end

```
dashboard page / GET /api/dashboards/:id/data
  └─ resolveWidgetData(workspaceId, widgets)            services/dashboard-widget-data.ts
       └─ resolveIntegrationWidget(workspaceId, widget)  integrations/resolve.ts
            1. parse config with <app>/schema.ts
            2. connectionId null            → { kind, data: null }  (tile: "choose a connection")
            3. getResolved(workspaceId, id) → missing / other workspace / other app
                                              → IntegrationError CONNECTION_NOT_FOUND
            4. <app>/resolver.ts  resolve(client, config)   ← 12 s hard deadline → TIMEOUT
                 └─ client.cached("resource", () => client.json({...}))
                      └─ integrationFetch → guardedFetch (SSRF policy, TLS flag, redirects)
            5. { kind, data }   — or an IntegrationError, which becomes { error, code }
  └─ WidgetBody → IntegrationWidgetBody → <App>Widget({ data })      (client component)
```

Failures are per widget: an `IntegrationError` becomes `{ error, code }`, and the
tile shows the localized `integrations.errors.<code>` card. **The upstream's own
words never reach the screen** (they can echo a credential or an internal
hostname). Anything that is _not_ an `IntegrationError` is a bug and surfaces as
a generic error.

## 3. How to add an app — the exact files

For app `<slug>` (lowercase: `radarr`, `qbittorrent`, …) and `<Pascal>`
(`Radarr`, `Qbittorrent`, …). Every file already exists as a placeholder;
**replace its body, keep its path and exports.**

### Server / shared (`src/lib/dashboards/integrations/<slug>/`)

| File          | You provide                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------- |
| `meta.ts`     | `<slug>Meta: AppMeta` — label, icon, `auth` kind, default/min size, **`implemented: true`**. |
| `types.ts`    | `<Pascal>Payload` — what the tile draws. Dependency-free (client imports it).                |
| `schema.ts`   | `<slug>ConfigSchema = integrationConfigSchema({ ...options })` and `<Pascal>Config`.         |
| `client.ts`   | `probe(client)` and the typed API calls.                                                     |
| `resolver.ts` | `resolve(client, config)` → `<Pascal>Payload`.                                               |

```ts
// schema.ts — shared `title` + `connectionId` come from integrationConfigSchema
export const radarrConfigSchema = integrationConfigSchema({
  limit: z.number().int().min(1).max(20).default(5),
});
export type RadarrConfig = z.infer<typeof radarrConfigSchema>;

// client.ts
export async function probe(client: ConnectionClient): Promise<ProbeResult>;
//   one cheap AUTHENTICATED call; return { version, authVerified: true }.
//   Throw IntegrationError on failure (client.json already does).

// resolver.ts
export async function resolve(
  client: ConnectionClient,
  config: RadarrConfig,
): Promise<RadarrPayload>;
```

Add config fields **with defaults** so every stored config keeps parsing. Never
put a secret in a config or a payload.

### Client (`src/components/dashboards/widgets/integrations/`)

| File                       | You provide                                                         |
| -------------------------- | ------------------------------------------------------------------- |
| `<slug>-widget.tsx`        | `<Pascal>Widget({ data })` — the tile, built from `shared/` blocks. |
| `<slug>-config-fields.tsx` | `<Pascal>ConfigFields` — keep `ConnectionField`, add your options.  |

The tile receives `data: <Pascal>Payload | null` (`null` = no connection chosen
yet → render `IntegrationEmptyState reason="not_configured"`). Layout is yours
within the size in `meta.ts`.

### Messages (`src/messages/{en,ru,lv}/integrations.json`)

Put every string under **`apps.<slug>`** (already present with an `about` key —
add siblings; do not move or rename `about`). Read them with
`useTranslations("integrations.apps.<slug>")`. English is the base; ru and lv
are required (`pnpm lint` and `tests/unit/i18n/message-parity.test.ts` enforce
both). Pluralised text uses ICU `{count, plural, …}`.

### Do **not** edit

`widget-kinds.ts`, `widget-payloads.ts`, `validation/dashboards.ts`,
`dashboard-widget-data.ts`, `widget-body.tsx`, `widget-config-fields.tsx`,
`registry.ts`, `resolve.ts`, `integration-widget-body.tsx`,
`integration-config-fields.tsx`, `widget-catalog.ts`, `prisma/schema.prisma`,
`core/*`, `shared/*`. They already route to your files. If you need something in
`core/` or `shared/` that is missing, add it as a **separate, small commit**
and say so in your report (it is a shared file now) — do not fork a private copy.

### Make the widget appear in the picker

Placeholder kinds are hidden from the widget picker. `PICKABLE_WIDGET_CATALOG`
(`widget-catalog.ts`) filters on `APP_META[app].implemented`. **Flip
`implemented: false` → `true` in your `meta.ts`** in the same change that makes
the tile real. Existing widgets of that kind keep working either way; the flag
only controls whether people can add new ones.

## 4. The connection client

`resolve(client, config)` and `probe(client)` receive a `ConnectionClient`:

```ts
client.connection   // { id, app, label, baseUrl, publicUrl, allowInsecureTls, secret, … }
client.request(req) // one HTTP exchange against baseUrl → IntegrationResponse (not cached)
client.json<T>(req) // request + JSON parse
client.cached(resource, load, ttl?)  // per-connection TTL cache with in-flight de-dup
client.session      // per-connection session store (qBittorrent SID, …)
```

- **Requests** — `{ path, query?, method?, headers?, json?, form?, timeoutMs?,
maxBytes?, acceptStatus? }`. The base URL's path prefix is kept (an app behind
  `/radarr`). Defaults: 8 s timeout (max 30 s), 2 MB body (max 16 MB), 2xx only.
  `401/403 → AUTH_FAILED`; any other rejected status `→ BAD_RESPONSE`. Pass
  `acceptStatus` when a non-2xx status is meaningful (qBittorrent answers `403`
  to a dead session, `200` with `Fails.` to a bad login). `IntegrationResponse`
  has `status`, `headers`, `text`, `setCookies` (every `Set-Cookie`),
  `finalUrl`, `json()`.
- **Auth** — nothing is added automatically. Compose what the app wants from
  `core/auth.ts`: `apiKeyHeaders(secret, name?)` (`X-Api-Key`), `basicAuthHeaders`
  (AdGuard), `cookieHeaders` / `readSetCookie` (qBittorrent).
- **Proxy credential** — a connection may carry an optional credential for a
  reverse proxy / SSO gateway in front of the app (`proxyUsername` +
  `proxyPassword` → Basic, or `proxyToken` → Bearer; secret fields of the
  encrypted blob, `ConnectionSecret`). The connection client adds it as
  `Authorization` to **every** request automatically, so it works for apps that
  authenticate with `X-Api-Key`. An app whose own credential is also sent as `Authorization` (AdGuard Home's
  Basic auth) sets `usesAuthorizationHeader: true` in its `meta.ts`: the connection
  form and the API then **reject** a proxy credential next to the app's own one
  (`proxyConflict` validation error) instead of letting one overwrite the other. No Authentik-specific flow exists; it is just that header.
  Apps that need no credentials of their own set `authOptional: true` in `meta.ts`
  (qBittorrent and MySpeed behind a trusted proxy; the proxy credential or a
  bypass route does the gating).
- **Cache** — wrap **every** upstream read in `client.cached("name", load)`.
  Resources are keyed per connection _and revision_ (editing a connection starts
  clean). Defaults: **20 s** success, **10 s** failure; override per call with
  `{ successTtlMs, errorTtlMs }`. Failures that are `IntegrationError`s are
  cached too — and by code: `AUTH_FAILED` for **10 min**, `HOST_BLOCKED` /
  `TLS_ERROR` / `CREDENTIALS_UNAVAILABLE` for 1 min (`ERROR_TTL_MS` in
  `core/client.ts`). That is deliberate: **qBittorrent bans the caller's IP for
  an hour after 5 bad logins and AdGuard Home for 15 minutes after 5 bad Basic
  attempts**, so a wrong password must not be retried every poll. Saving or
  re-testing the connection drops the cache, so the long window never outlives
  the fix. On top of that, **one rejected login on a connection stops every
  further cached read and every `session.ensure` login on it** (`core/auth-latch.ts`,
  10 min) — a resolver that reads three resources with a wrong password makes
  one failed attempt, not three. This only covers calls made through
  `client.cached` / `client.session`; a bare `client.request` loop is on you.
  Cache the _shared_ upstream document under one resource and apply
  per-widget config (limits, filters) after it, so two widgets cost one call.
- **Session** — `client.session.ensure(login, ttlMs)` returns the live session,
  running `login()` once for any number of concurrent callers. On a
  session-expired answer, `client.session.clear()` and retry **once**. Never
  loop logins.
- **Deadline** — `resolveIntegrationWidget` aborts a widget at **12 s**
  (`WIDGET_DEADLINE_MS`) with `TIMEOUT`, because `resolveWidgetData` waits for
  all widgets (`Promise.all`). Keep the sum of sequential calls well under it;
  run independent calls with `Promise.all`.
- **Links** — `appLink(connection, path?)` (`core/links.ts`) gives the address a
  _browser_ can open (the connection's optional `publicUrl`, else `baseUrl`).
  Put that string in the payload for "open in app" links; never put the
  server-side `baseUrl`-derived request URL or anything carrying a credential.

## 5. Errors

`IntegrationError(code, message?, status?)` — the code is the contract.

| Code                      | Meaning                                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONNECTION_NOT_FOUND`    | deleted, another workspace's, or another app's connection                                                                                                  |
| `UNREACHABLE`             | DNS failure, refused, reset                                                                                                                                |
| `TIMEOUT`                 | request timeout or the 12 s widget deadline                                                                                                                |
| `AUTH_FAILED`             | 401/403 or a refused login                                                                                                                                 |
| `BAD_RESPONSE`            | not the documented answer (status, non-JSON, too large)                                                                                                    |
| `HOST_BLOCKED`            | SSRF policy refuses the address                                                                                                                            |
| `TLS_ERROR`               | certificate could not be verified (see `allowInsecureTls`)                                                                                                 |
| `CREDENTIALS_UNAVAILABLE` | stored secret cannot be decrypted (`CREDENTIAL_ENCRYPTION_KEY`)                                                                                            |
| `SSO_REDIRECT`            | an SSO proxy (Authentik, Authelia) answered instead of the app: a redirect to another host, or a web page where JSON was expected. **Not** a wrong API key |

Throw these from `client.ts`/`resolver.ts` when the app's _semantics_ fail
(e.g. a 200 whose body says "not logged in" → `AUTH_FAILED`). If your app truly
needs a new code, add it to `INTEGRATION_ERROR_CODES` **and** its message in
`integrations.errors.<CODE>` in all three locales, as its own small commit.
Per-widget "partial data" (e.g. one of several calls failed) is payload, not an
error: carry `partial: true` / per-section `null`s and let the tile say so.

## 6. Network policy

`integrationFetch` shares `guarded-fetch.ts` with the RSS/YouTube feeds:

- Always refused: link-local, unspecified, broadcast, multicast, reserved, cloud
  metadata (`169.254.169.254`, `100.100.100.200`, …). LAN/RFC1918/loopback are
  **allowed** (these apps live on the LAN, often behind a reverse proxy that
  resolves to a LAN address) unless the operator sets
  **`INTEGRATIONS_BLOCK_PRIVATE=true`** — a switch of its own, independent of
  the feeds' `DASHBOARD_FEEDS_BLOCK_PRIVATE`.
- DNS is resolved inside the connection (rebinding-safe); a hostname that
  resolves to a blocked address is refused.
- Redirects: same-origin redirects are followed by hand (max 3, each hop
  re-validated; a `301/302/303` on a POST becomes a GET). **A redirect to
  another origin is never followed** and no header or cookie is sent there: to
  another _host_ it is `SSO_REDIRECT` (the usual "SSO sent us to the login
  page"), to the same host on another scheme or port it is `BAD_RESPONSE` with a
  message saying to use that address.
- A **web page where JSON was expected** (`text/html` or a body starting with
  `<`) is also `SSO_REDIRECT` — a proxy that answers 200 with its login form.
- `allowInsecureTls` on a connection trusts its self-signed certificate — that
  connection only.

## 7. Shared tile blocks (`shared/`)

Import from `…/integrations/shared`:

`StatTile`/`StatTileGrid`, `KeyValueRow`, `ProgressBar`, `ListRow`/`ListRows`
(compact rows), `Sparkline` (inline SVG, no chart library), `StatusPill`,
`IntegrationEmptyState` (reasons: `not_configured`, `not_implemented`, or any
error code), plus config controls `ConnectionField`,
`NumberField`, `CheckboxField`, `SelectField`. Use them rather than hand-rolled
markup so the eight tiles look like one family. Native `<input>/<select>` are
rejected by `pnpm lint` (`check-native-controls`) — use the controls above or
`@/components/ui/*`.

## 8. Backup and restore

App connections travel in the **`providers`** backup section, exactly like
provider credentials: exported **decrypted** (the archive is passphrase-sealed)
and re-encrypted with the target installation's key on restore; export/restore
fails with `EncryptionNotConfiguredError` if the key is missing. Restore creates
new ids and **rewrites `config.connectionId`** of every restored dashboard
widget to the new id (an id not in the archive is left alone). A per-app session
does nothing for backup — unless it adds a field that references another
connection by id; then extend `remapConnectionId` in `services/backup.ts`.

## 9. Testing pattern

Fixtures and tests live in **`tests/unit/dashboards/integrations/<slug>/`**.
Copy `reference-app/` and change:

1. Put captured/hand-written upstream JSON in `<slug>/fixtures.ts` (or `.json`).
2. Mock only the edges: `vi.mock("node:dns")`, `vi.stubGlobal("fetch", …)`,
   `vi.mock("@/lib/services/app-connections")` (`getResolved`), `vi.mock("@/lib/db")`.
   Do **not** mock `core/*` or `integrationFetch` — the point is to prove the
   real chain: connection → fetch → cache → payload → error code.
   **When you copy `reference-app/`, delete its registry mock and fake app**:
   the reference swaps the registry for its stand-in, so a copy that keeps the
   mock never exercises your own `schema.ts` and registration.
3. Per app, prove at least: payload shape from the fixture; request path/query/
   headers (auth, base-path prefix); one upstream call for two widgets;
   `AUTH_FAILED`, `UNREACHABLE`, `BAD_RESPONSE` mapping; probe result; and any
   semantic error you map (a 200 that means "not logged in"). Call
   `clearIntegrationState()` in `beforeEach`.
4. Because `resolveWidgetData` parses the config with the **registered** schema,
   going through it exercises your `schema.ts`. (The reference swaps the
   registry for its fake app and tests the fake's schema directly.)

Unit tests run with `pnpm test:unit` (no database). A DB-backed test belongs in
`tests/integration/`; per-app sessions normally need none.

Checks to run before finishing: `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`.

## 10. Known gaps — decide before you hit them

These came up in the per-app research and are **not** in the foundation:

- **Image proxy (Seerr posters, Radarr/Sonarr covers).** The browser must not
  hotlink the app or TMDB. There is no proxy route yet. The shape the Seerr plan
  proposes (owned by the first session that needs it): a route
  `/api/dashboards/widget-images/<source>/…` that fetches a fixed host or a
  connection's own path from an allow-list through `integrationFetch`
  (`maxBytes` up to 16 MB; `response.bytes` is the raw body), `nosniff`, long `Cache-Control`.
  Payloads carry only the relative path.
- **Other redirect codes.** Only `SSO_REDIRECT` exists; there is no generic
  `REDIRECTED`, `NOT_FOUND` or `UPSTREAM_ERROR` (a 404 is `BAD_RESPONSE`; accept it
  with `acceptStatus` when it is meaningful). Add one per §5 if a tile needs it.
- **Stale-if-error** is not implemented; failures are cached, successes are not
  served past their TTL.
- **Write actions** (approve a request, pause a torrent) are out of scope — all
  widgets are read-only.
- **Real-app verification.** The foundation was tested against mocked HTTP only;
  no real app was contacted.

## 11. Checklist for a per-app session

- [ ] `meta.ts` — auth kind right, sizes sensible, `implemented: true`
- [ ] `types.ts`, `schema.ts` (defaults on every option), `client.ts` (`probe` is
      an authenticated call), `resolver.ts` (all reads through `client.cached`)
- [ ] `<slug>-widget.tsx` handles `data === null`, empty and partial data
- [ ] `<slug>-config-fields.tsx` keeps `ConnectionField`
- [ ] strings in `integrations.apps.<slug>` for en, ru, lv
- [ ] tests in `tests/unit/dashboards/integrations/<slug>/` per §9
- [ ] `pnpm lint && pnpm typecheck && pnpm test:unit`
- [ ] no edits outside the files above (or a separate commit, called out)
