# Inspot Dashboard — Architecture

**Version:** 1.33
**Status:** Note images (editor paste/drop/upload and MCP `note_image_upload`) implemented and verified; workspace-in-URL (Q-16, plan Slices 0–5) implemented in source; the other Q-13 targets stay not implemented
**Owner:** Architect
**Date:** 2026-12-14
**Normative inputs:** `docs/prd.md` v3.26, `docs/plans/workspace-in-url.md` v3 (Q-16), `docs/design.md` v2.26, Q-13, Q-14, Q-15, `specs/mail-label-filtering-plan.md` v0.3, `docs/remediation-plan.md`, `docs/progress.md`, `docs/idea.md`
**Implementation evidence:** repository state and retained Phase 5 runtime evidence on 2026-07-21

## 0. Reading contract

This document separates repository facts from planned work. Every behavioral statement uses one of these labels:

- **CURRENT** — verified in the repository.
- **GAP** — verified divergence between the repository and approved requirements or the intended boundary.
- **TARGET (Phase N)** — planned remediation. A target path or behavior does not exist until its phase implements and verifies it.

The repository is authoritative for **CURRENT**. PRD v3.1, Design v2, accepted Q-1…Q-13, and the remediation plan are authoritative for **TARGET**. Version 1.3 remains the approved pre-Q-13 snapshot; version 1.4 supersedes its Domains/Servers workspace exception but preserves the historical record.

### 0.1 Changelog

- **v1.33 (2026-12-14):** slice C2 of `docs/plans/agent-config-via-mcp-and-api.md` is shipped (FR-AGT-007 in full): `agents:write`, `agent_create`, `agent_update`, `POST /api/v1/agents` and `PATCH /api/v1/agents/{agentId}`, the delegation rules, the review flag and its UI. The counts that v1.32 held back are now CURRENT: 128 MCP tools, 22 token scopes, 76 paths (117 operations). §6.6, §7I.1, §7I.6 and §7I.8 change **(planned, FR-AGT-007)** to CURRENT; the SEC-C2 hardening is recorded in §6.6 (scheduled-run re-check, per-token cap serialized with its journal row, reserved system agent name). Two deviations are recorded in §6.6: a bearer request without a session to `POST /api/agents/{id}/token-review` gets a 307 to `/login` from the shared proxy (nothing is written), and the dashboard `PATCH /api/agents/{id}` takes an optional `baseTokenPromptEditAt`. No code change.
- **v1.32 (2026-12-14):** records the target of `docs/plans/agent-config-via-mcp-and-api.md` v1.4 (PRD v3.26, FR-AGT-007, D-26): an API token reads agents, external MCP servers and app connections and edits agents within its own scopes. Adds the token-only scopes `agents:read` and `agents:write` (`TOKEN_ONLY_SCOPES` and `TOKEN_SCOPES`, separate from `MCP_SCOPES` and `AGENT_SCOPES`), token-only tools kept out of `ALL_TOOLS`, a journal for configuration writes, and three entries for the unreachable list. Updates §6.6, §7I.1, §7I.6 and §7I.8 with **(planned, FR-AGT-007)** statements; every CURRENT statement and count stays as it is until slices C1 and C2 ship, and the architect updates the counts at the end of each. The Version header was 1.30 although v1.31 was already recorded; it now reads 1.32. No code change.
- **v1.31 (2026-12-12):** agent-only servers can be deleted from the Servers page. New `DELETE /api/servers/local/[id]` (204/404/409) backed by `deleteAgentServer()` in `src/lib/services/servers.ts`; provider-origin servers are refused. Adds §7C.8. No migration.
- **v1.30 (2026-10-12):** records the Q-16 target from `docs/plans/workspace-in-url.md` v3 (PRD v3.24). The workspace of a tab lives in the URL `/w/<slug>`. `X-Inspoter-Workspace` becomes a membership-verified selector (`403 WORKSPACE_ACCESS_DENIED`) and replaces the `409 WORKSPACE_CONTEXT_STALE` precondition. `Session.activeWorkspaceId` keeps only the last-used workspace, which serves prefix-less URLs. `WorkspaceBoundary` is the keyed `[workspace]` layout. Updates §4.2, §5, §5.1, §5.2, ADR-011, ADR-020, §11.1, §12, and §13. CURRENT statements stay unchanged until the slices ship. No code change.
- **v1.29 (2026-10-12):** adds images to notes. The `NoteImage` model (migration `20260831120000_note_images`) stores the bytes in Postgres next to the note, with the content type detected from the magic bytes (PNG, JPEG, WebP; at most 2 MiB) rather than from the declared upload type. `POST /api/notes/images` uploads (workspace header guard) and `GET /api/notes/images/[id]` serves (session-authenticated; an `<img>` cannot send the header, so the image is served to a member of the workspace that owns it, and an unknown id and a foreign image both answer 404); the editor takes an image by paste, drop or toolbar button and inserts `![alt](/api/notes/images/<id>)`. An upload precedes the note that will reference it, so `noteId` starts null and `notes_create`/`notes_update` link every image their `content` references in the same save; a scheduler sweeps rows still unlinked after 24 hours. The new MCP tool `note_image_upload` (`notes:write`) takes standard base64 and returns `{ id, url, markdown }` for the caller to paste into `notes_create`/`notes_update`; `notes_get` returns the markdown unchanged. Note images are deliberately outside backup export/import. The public catalogue is now 121 MCP tools; `/api/v1/**` and `specs/openapi.json` are unchanged.
- **v1.28 (2026-08-30):** adds atomic JSON contact creation for 1–500 records through `POST /api/v1/contacts/bulk` and MCP `contacts_create_many`, plus MCP `contact_photo_set`. `ContactCreateRequest` stores the normalized request hash and ordered result under `(workspaceId, callerId, key)` so a lost response can be replayed without duplicate contacts; the same key with changed input answers `409`. The structured path deliberately performs no email/phone/name duplicate matching and validates all labels before the transaction writes. Single-contact REST and MCP creation accept the same idempotency key optionally. The public catalogue is now 120 MCP tools and 71 REST paths/110 operations. Migration `20260830150000_contact_bulk_create`.
- **v1.27 (2026-08-25):** the New/Edit agent and skill dialogs can draft their own **Description** and **Instructions** with the connected model. A sparkle button beside each of those two labels, in create and in edit mode: the description button briefs the model with the name and the current description, the instructions button adds the current instructions. Nothing else is drafted — scopes, `Limit to tools` and the step/token/time ceilings are the safety envelope of §7I.6 and stay the operator's. Four new modules and one route: `src/lib/agents/authoring-prompts.ts` (pure; prompts, brief hygiene and the four deterministic mock answers — named for authoring because `src/lib/agents/prompt.ts` next door builds what a *run* says to the model), `src/lib/validation/agents-ai.ts` (`.strict()` request, `.strip()` answer, an answer cap of 1.5× the target field's own limit), `src/lib/services/agents-ai.ts` (no Prisma import at all — nothing is read and nothing is written), `src/components/agents/use-ai-draft.ts` plus `ai-draft-button.tsx`, and `POST /api/agents/ai/draft` carrying `kind` and `field` as body enums rather than as four near-identical route files. The one property that is new against §7F.6: mail's model output was inert, while a drafted instruction becomes the **trusted** system text `prompt.ts` injects at run time — the boundary is the operator reading it before pressing Create, so the draft is form state until then. An answer inside the slack is trimmed on a word boundary and reported as `trimmed`; the trim is load-bearing because `agent-dialog.tsx` has no error slot for `description`. Drafting shares Mail's 60/hour `LLM_CALL_RATE_LIMIT` window, deliberately. 13 new keys in the `agents` namespace, one new step in the help article. No migration, no new env var, no schema change. New §7F.7; cross-reference in §7I.1.
- **v1.26 (2026-08-25):** settles the AI Assistant route tree and the deployment contract behind it. The run and skill families move from `/api/agent-runs/**` and `/api/skills/**` to `/api/agents/runs/**` and `/api/agents/skills/**`, where §3.1 and the section they belong to already put them; the shadowing the flat paths avoided cannot happen, because Next.js resolves a static segment before its sibling `[id]` and `Agent.id` is a cuid. `src/lib/config/env.ts` drops blank values before parsing: Compose renders an unset `${VAR:-}` as an empty string, `z.coerce.number()` reads `""` as `0`, and every optional numeric knob in `docker-compose.prod.yml` — plus the four `AUTHENTIK_*` URLs — therefore stopped the container at boot. That compose file gains the `LLM_*` and `AGENT_*` passthrough it was missing. New §7I.9 states what an image update preserves and pins it with an integration test; §7I.9 Verification becomes §7I.10. Updates §3.2 (216 route files, 326 handlers, AI Assistant family) and the 118-tool/20-scope counts left stale in §6.6, README and `specs/ai-integration.md`. No migration.
- **v1.25 (2026-08-25):** adds the **AI Assistant** section — the first AI layer that acts on its own, alongside §7F (app → model), §6.6 (external client → app) and §7H (browser agent → page). Six Prisma models over two migrations (`20260826120000_agents`, `20260827120000_agent_report_webhooks`): `Agent` (instructions + a subset of the §6.6 scopes + step/token/time ceilings), `Skill` (a reusable prompt fragment that narrows the toolset and never widens it), the `AgentSkill` join whose `position` is the injection order, `AgentSchedule` (`INTERVAL`/`DAILY`/`WEEKLY` with an IANA zone, no cron string), `AgentRun` — which **is** the work queue, `MailFilterRun`-shaped, carrying an immutable snapshot of the agent it executed — and `AgentRunStep` for the audited timeline. `LlmProvider` gains a required `chat()` with messages, tools and a stop reason, implemented in `openai.ts`, in `anthropic.ts` (whose tool results have to be regrouped into user turns) and deterministically in `mock.ts`, which picks its scripted turn by counting the assistant turns already in the transcript so a multi-step run is reproducible; `src/lib/services/llm.ts` gains `chat()` on a rate-limit window of its own (`LLM_AGENT_CALL_RATE_LIMIT`), because one run is one model call per step and a shared counter would take the Mail AI features offline. `defineTool` now publishes `title`/`description`/`inputSchema`/`invoke` instead of hiding them in the `register` closure, so `src/lib/agents/tools.ts` can advertise the same catalogue to a model — permission stays structural, an out-of-scope tool is simply absent. The catalogue grows to **118 tools over 12 domains** and `MCP_SCOPES` to **20**: notes read/write, activity read, domains read. Two new in-process schedulers (ninth and tenth) drain the run queue and prune its history. Reports reuse the outgoing-webhook machinery with one new event, `AGENT_RUN_COMPLETED`, and one new format, `TELEGRAM_BOT`, whose bot token rides in the encrypted payload (it is a path segment, so it cannot sit in the plaintext `url`) while its chat id gets a plain `targetChatId` column. Updates §3.1, §3.2, §4.1, §6.4, §7F.1; new section §7I.
- **v1.24 (2026-08-24):** grows the browser WebMCP layer from six tools across four domains to **98 across twelve**, every one of them page-independent. Each domain keeps a `create<Domain>Tools(deps): WebMcpTool[]` factory in `src/components/<domain>/web-mcp-tools.ts` whose deps interface is that feature's injected client-api callables, so a factory builds and unit-tests without React: notes 6, mail 14, contacts 13, messages 12, logs 1, activity 1, services 13, servers 4, bookmarks 9, domains 5, kanban 16, alerts 4. `src/components/shell/web-mcp-global-tools.tsx` composes all twelve and registers them in one call to the new `useWebMcpTools(tools, enabled)` in `src/hooks/use-web-mcp-tool.ts` — an array hook because the rules of hooks forbid a call per tool once the count varies, with `useWebMcpTool` kept as a thin wrapper — mounted from `(dashboard)/layout.tsx` outside the `{children}` slot, so the catalog survives client-side navigation. The four page-scoped tools of v1.21 are deleted along with their registrations in `kanban-board-view.tsx`, `alerts-view.tsx` and `server-detail-view.tsx`; `kanban_card_move`, `kanban_card_create`, `alerts_set_category` and `server_power_action` cover the same capability from the global catalog by taking explicit ids instead of reading page state, and `data-alert-id` on the alert rows is kept. The design discipline is lifted from the server-side catalog in `src/lib/mcp/tools/`: no tool accepts free text where an id is required, every id parameter's `.describe()` names the tool the id comes from, every domain has one search/list entry point returning flat rows that pair each id with its human-readable name, and output is capped and projected to stay near ~1500 characters. Two route additions, both to make bookmarks reachable at all from a client (the list is server-rendered and no client read existed): `GET` handlers on `src/app/api/bookmarks/route.ts` and `src/app/api/categories/route.ts`, previously POST-only, over the same `bookmarksService.search()`/`list()` that `/api/v1/bookmarks` and the server-side MCP tool call, with `bookmarksApi.search` and `categoriesApi.list` added to `src/components/bookmarks/api.ts`. Kept deliberately off the surface: anything carrying a plaintext password or raw credential (mail-account create/update/test, workspace `addMember`, `credentialsApi.create`/`update`), webhook-token issue/rotate and channel-webhook creation (the create response carries the full ingest URL with its secret, so an agent would hold it in its transcript — `channel_webhooks_list`, returning only a prefix, is exposed), backup export/import (passphrase, and `mode: "replace"` wipes every section), `workspacesApi.switchTo` (it silently re-targets the workspace header every other tool depends on), anything taking a `File`/`Blob`, and the three mail AI endpoints. `tests/unit/web-mcp/global-tools.test.ts` builds the whole catalog from the twelve factories with stub deps and pins the count, the absence of a duplicate name across domains, a non-empty title everywhere, the 30-char name and 1–500-char description budgets, and a description of at most 150 chars on every advertised parameter. No migration, no new env var, no new auth path, no change to `src/lib/mcp/`. Rewrites §7H.
- **v1.23 (2026-08-24):** corrects the WebMCP layer against a real browser and widens it to always-on tools. v1.21 registered only against `document.modelContext` (the W3C draft surface) and assumed `registerTool()` returns a Promise unregistered through an `AbortSignal`; Chrome builds shipping the API today expose `navigator.modelContext` and return a handle carrying `unregister()`, so no tool ever registered — `getTools()` returned empty in the field. `src/lib/web-mcp/support.ts` now exports `getModelContexts()`, resolving every surface present and deduplicating by identity, and `src/hooks/use-web-mcp-tool.ts` registers on each and cleans up through both idioms. `defineWebMcpTool()` now resolves to the MCP result shape (`{ content: [{ type: "text", text }], isError? }`) instead of a bare value, and tool handlers signal failure by throwing rather than returning `{ error }` — the kanban and servers guards were converted accordingly, message text unchanged. Adds the first tools that are not page-scoped: `note_search` (read-only, `untrustedContentHint: true`) and `note_create` in `src/components/notes/web-mcp-tools.ts`, mounted through the new client component `src/components/shell/web-mcp-global-tools.tsx` rendered from `(dashboard)/layout.tsx` outside the `{children}` slot, so they survive client-side navigation and are available on every dashboard route. Six tools in total. Ambient types gain `Navigator.modelContext`, the registration-handle union, and `getTools`/`executeTool` declarations. Two further field corrections: `title` is required at the type level on `WebMcpToolConfig`/`WebMcpTool` and all six tools now carry one, because a client that captions a tool with its title rendered a blank; and `z.toJSONSchema()` is called with `io: "input"`, so a field carrying `.default()` — `note_search.limit`, `kanban_move_card.position` — is advertised as optional with its default as a hint rather than as required, which had obliged a strict client to send a value the schema itself supplies. No migration, no new env var, no new auth path. Updates §7H.
- **v1.22 (2026-08-25):** turns the LLM scaffolding into a shipped feature and widens it to a second transport. `src/lib/llm/anthropic.ts` speaks `POST {baseUrl}/v1/messages` for z.ai/GLM and Anthropic (mandatory `max_tokens`, content blocks, the typed HTTP 400 bodies, 529 as `rate_limit`, `embed()` reporting `unsupported`); `LlmCompletionRequest` gains `responseFormat` and `mockAnswer`, and `src/lib/llm/json.ts` extracts and validates a JSON answer without ever putting model output into a failure message. Migration `20260825120000_llm_anthropic_default_credential` adds the `ANTHROPIC_COMPATIBLE` `ProviderType` value and `ProviderCredential.isDefault`, so the operator picks the active model at `/settings/providers` (`PATCH /api/credentials/[id]/default`) instead of the oldest credential winning by insert order. The Mail section gains three request-scoped features — summary, reply draft, filter-rule proposal — through `src/lib/services/mail-ai.ts`, `src/lib/mail/ai-prompts.ts`, `src/lib/validation/mail-ai.ts` and `POST /api/mail/[id]/ai/**`, none of which writes anything: the model proposes and the operator confirms. No `/api/v1/**` twins and no MCP tools, on purpose. Rewrites §7F; new §7F.6.
- **v1.21 (2026-08-24):** adds a browser-native WebMCP layer — `document.modelContext.registerTool()` exposing page tools to an in-tab AI browser agent, entirely separate from the server-side Agent API for external clients in §6.6. `src/types/web-mcp.d.ts` declares the ambient `document.modelContext` API; `src/lib/web-mcp/` (`defineWebMcpTool()`, `isWebMcpSupported()`) and `src/hooks/use-web-mcp-tool.ts` back four tools, each validating its own zod input at runtime and calling the same `api.ts` functions the UI already uses: `kanban_move_card` and `kanban_create_card` (`src/components/kanban/web-mcp-tools.ts`, wired into `kanban-board-view.tsx`), `alert_set_category` (`src/components/alerts/web-mcp-tools.ts`, wired into `alerts-view.tsx`, which also gains a `data-alert-id` attribute on each table row), and `server_power_action` (`src/components/servers/web-mcp-tools.ts`, wired into `server-detail-view.tsx`, registered only while that server's own detail page is mounted and power actions are available). No migration, no new env var, no new auth path, no change to `src/lib/mcp/`. New section §7H.
- **v1.20 (2026-08-23):** completes the agent surface across all six operator-facing sections and renames §6.6 from "Messages management API" to "Agent API". MCP grows from 44 tools to 109 and `/api/v1/**` from 16 paths to 71: bookmarks, kanban, mail and services gain a REST family of their own, and contacts and messages gain the operations they were missing. Adds the `services:write` scope (15 in total) and widens `McpToolContext` with the token id, so a row that records its author can name the token rather than its (renameable) label. Search predicates shared by both surfaces move into the services (`bookmarks.search()`, `kanban.searchCards()`, `services.filterOverview()`); the kanban card webhook fan-out moves into `src/lib/kanban/card-events.ts`; the favicon probe into `src/lib/bookmarks/favicon.ts`. Services whose write path took an operator id now accept `null` for a token. `specs/openapi.json` gains `components.responses` for the shared auth, limit and error answers, and the path inventory is pinned in `scripts/check-public-openapi.mjs` alone — the unit test and the api-docs e2e read the spec. No migration. Updates §3.2; rewrites §6.6.
- **v1.19 (2026-08-06):** adds the eleventh dashboard widget kind, `MESSAGES`, through migration `20260806120000_dashboard_messages_widget` (the enum value plus a `Message(workspaceId, createdAt, id)` index, which the existing channel-first index cannot serve for a cross-channel read). The tile watches a whole message category or hand-picked channels of one, optionally unread only, resolved by the new `messages.listRecentMessages()` beside the section's existing `listMessages()` timeline; `listConfigurableTargets()` grows the category and channel option lists. `/messages` accepts `?channel=…` as a deep-link hint, mirroring `/mail?account=…&message=…`. Updates §7E.2 and §7E.7.
- **v1.18 (2026-08-05):** documents the agent-facing Messages management API as CURRENT (FR-MSG-004): the REST family `/api/v1/messages/**` — the first versioned namespace in the tree — and the ten MCP tools in `src/lib/mcp/tools/messages.ts` under the new `messages:read`/`messages:write` scopes, both calling the same `messages.ts`/`webhookTokens.ts` services. Adds `src/lib/api/token-auth.ts` (bearer authentication, scope check, shared webhook rate limiter, `{ error: { code, message } }` envelope) and the fifth NFR-SEC-001 exemption in `src/proxy.ts`. `MessageOrigin` gains `AGENT` through migration `20260805120000_message_origin_agent`; `McpToolContext` carries the token name so agent-written messages are attributable. `scripts/check-public-openapi.mjs` now pins allowed methods per path instead of requiring POST-only, and `specs/openapi.json` grows from 6 to 13 paths. Updates §3.2 and §6.5. New section §6.6.
- **v1.17 (2026-08-02):** documents Discord webhook compatibility as CURRENT in both directions, normatively specified in [`specs/discord-webhook-compatibility.md`](../specs/discord-webhook-compatibility.md). Ingress adds `POST/GET /api/discord/webhooks/{webhookId}/{token}` plus the `/slack` and `/github` suffixes on a separate route prefix (Next.js forbids a second slug name beside `[type]`), reusing the existing channel credential unchanged; `Message` gains `embeds`/`avatarUrl`/`tts`/`flags` through migration `20260803120000_discord_webhook_compatibility`. Egress adds `OutgoingWebhookFormat { INSPOT, DISCORD_EXECUTE, DISCORD_EVENTS }` with Ed25519 signing, PING handshake, per-format backoff, and `WEBHOOK_AUTO_DISABLE_AFTER`. Shared ingest helpers move to `src/lib/webhooks/{body,channelMessage}.ts`; `checkRateLimit` now returns window bookkeeping. Updates §3.2, §4.1, §6.3, §6.4. New section §6.5.
- **v1.16 (2026-08-02):** documents the LLM provider scaffolding as CURRENT: `src/lib/llm/` (result contract with typed error categories, deterministic mock driver, single-attempt OpenAI-compatible REAL driver, workspace registry), the `OPENAI_COMPATIBLE` `ProviderType` value with migration `20260802120000_llm_provider` reusing the encrypted `ProviderCredential` store, the audit-and-limit seam `src/lib/services/llm.ts` (`Activity` row per model call, `LLM_CALL_RATE_LIMIT` window), and the new `LLM_*` environment variables. Records the model endpoint as the application's second outbound destination after Open-Meteo, with a local model as the recommended deployment. New section §7F.
- **v1.15 (2026-07-31):** adds workspace default-mailbox persistence: `MailAccount.isDefault`, migration `20260731150000_default_mail_account`, a partial unique index enforcing one flagged account per workspace, atomic selection/replacement in `mail-accounts.ts`, default-first client selection with deep-link precedence, and backup portability that restores the flag only when the target has no existing default. Also records the calendar's validated `/alerts?date=YYYY-MM-DD` UTC-day query and the grid's shared 20-row vertical limit. Updates §4.1, §7A, §7B.5, and §7E.
- **v1.14 (2026-07-31):** documents the server detail page as CURRENT: the `ServerMetricSample` time series (36 models) with migration `20260731120000_server_metric_samples`, written by the same ingest transaction that accepts a snapshot and pruned by a fourth in-process scheduler (`server-metrics-retention-scheduler.ts`, `SERVER_METRICS_RETENTION_*`); the bucket-aggregating history service (`src/lib/services/serverMetricsHistory.ts`, five ranges from 24 h to 30 d, 120–180 points each); the `local/[id]` read routes keyed by LocalServer id; and the dependency-free SVG chart (`src/components/ui/time-series-chart.tsx`). Updates §3.2, §4.1, and §7C. New section §7C.7.
- **v1.13 (2026-07-30):** documents the Dashboards section as CURRENT: the `Dashboard`/`DashboardWidget` pair (35 models) with migration `20260730120000_dashboards` and its partial unique "one start dashboard per workspace" index; the dependency-free grid engine (`src/lib/dashboards/grid.ts`) shared by the client drag/resize path and server-side layout validation; the per-widget-isolated data resolver and the single polling endpoint `GET /api/dashboards/[id]/data`; the client-safe payload contract (`src/lib/dashboards/widget-payloads.ts`) that keeps Prisma out of the browser bundle; Open-Meteo as the only outbound call; and the post-login landing move from `/bookmarks` to `/dashboards`. Updates §3.1, §3.2, §3.4, §4.1, and §7B.3. New section §7E.
- **v1.12 (2026-07-26):** records two field-verified corrections in §7C. The agent now sends `User-Agent: inspoter-metrics-agent/<version>`: urllib's default is a bot signature that Cloudflare's Browser Integrity Check answers with 403 (`error code: 1010`), so every push failed while the identical payload succeeded via `curl`. Hetzner server cards now report `primary_disk_size` (the VM's own disk) instead of `server_type.disk` (the plan's nominal disk), which diverge permanently after a keep-disk rescale. Updates §7C.3 and §7C.4.
- **v1.11 (2026-07-24):** replaces the per-server `ServerAgentToken` state machine with universal API tokens. Migration `20260724100000_universal_api_tokens` drops the `ServerAgentToken` model and enum; workspace-level `WebhookToken` rows (`channelId: null`) now authenticate both webhook ingestion and `POST /api/server-metrics`, with member-level list/create/revoke/rotate lifecycle in Settings (new `POST /api/webhook-tokens/[id]/rotate`). Server identity is resolved per ingest from reported global IPv4 claims (claim match → provider discovery → agent-only auto-create), metrics states reduce to `not_configured`/`live`/`stale`, the ingestion response body is `{ code, localServerId }`, and the rate-limit key becomes `${tokenId}:${clientIp}`. Rewrites §7C.1–7C.3 and corrects the §4.1 model inventory (33 models).
- **v1.10 (2026-07-21):** reconciles Q-15 with the implemented schema, services, routes, UI, shared live/backfill matcher, one existing Mail scheduler, bounded historical batches, durable leases, retry API, and bounded status polling. Records verified migration, performance, encrypted restore, prior-runtime rollback, restart recovery, regression, and independent-review evidence.
- **v1.9 (2026-07-21):** documents the VPS Metrics Agent system as CURRENT: LocalServer/LocalServerAddress/ServerAgentToken/ServerMetricSnapshot models (4 new, 27 total), SHA-256 token enrollment with IPv4 provider matching, public `POST /api/server-metrics` ingestion endpoint with per-token rate limiting, provider reconciliation with discriminated union DTOs and metrics state composition, ordered credential/workspace deletion, Hetzner pagination, Python 3.12 Docker agent, and `ipaddr.js` IP validation. New section §7C.
- **v1.8 (2026-07-20):** documents the implemented workspace backup/restore slice as CURRENT: the `.inspot-backup` v1 binary container (AES-256-GCM + scrypt + gzip, `src/lib/backup/format.ts`), the versioned JSON payload and section→model mapping (`src/lib/backup/serialization.ts`), the owner-only `/settings/backup` page and `POST /api/backup/{export,import}` routes, single-transaction import with id regeneration/global collision skips, the `BACKUP_MAX_IMPORT_BYTES` / `BACKUP_IMPORT_TX_TIMEOUT_MS` env variables, and the streaming-NDJSON future-work boundary. New section §7B.
- **v1.7 (2026-07-20):** adds the checked-in OpenAPI 3.1.1 contract for the two public webhook ingress operations, the authenticated `/settings/api-docs` Swagger UI, and CI contract validation. Internal dashboard APIs, OIDC, and webhook-management routes remain outside the public specification.
- **v1.6 (2026-07-18):** documents the source-present channel-scoped webhook migration, management/public API contracts, atomic channel-message idempotency, structured message origin, legacy null-channel compatibility, and tokenized-path redaction requirement. Runtime status remains pending.
- **v1.5 (2026-07-18):** documents the implemented Q-14 multi-account mail client as CURRENT: the four-model mail cluster (`MailAccount`, `MailFolder`, extended `MailItem`, `MailAttachment`) with the `20260718130000_mail_client_multi_account` migration and webhook-mailbox backfill; the `src/lib/mail/` transport driver boundary (MOCK/REAL, imapflow + mailparser + nodemailer); the lease-locked sync engine and second in-process scheduler; the full `/api/mail/**` surface; new `MAIL_*` env variables; `serverExternalPackages` and the ES2020 TypeScript target; and the mail security posture (credential encryption, DOMPurify, attachment Content-Type allowlist, send rate limit, accepted private-range SSRF trade-off). Updates page/route/model counters and relaxes the Slice-0 "one migration" P-1 note (see §4.1). New section §7A.
- **v1.4 (2026-07-14):** defines the approved but unimplemented Q-13 target: every visible/operable area follows the active workspace; provider credentials remain deployment-scoped; exclusive resource bindings, repair/forward migrations, stale-context preconditions, durable provider leases, workspace-bound UI/cache/cursors, and facet gates are normative.
- **v1.3 (2026-07-14):** reconciles the document with Next.js 16.2.10, `src/proxy.ts`, 12 pages, 29 route files, 42 handlers, 15 Prisma models, active Settings routes, D-20, FR-MSG-003, AC-ALR-008, the verified webhook idempotency race, real-provider stubs, deployment gaps, and the Phase 3 provider target.
- **v1.2 (2026-07-13):** historical workspace revision.

## 1. Scope and system context

**CURRENT:** Inspot Dashboard is one Next.js App Router application backed by PostgreSQL through Prisma. It is a modular monolith deployed as one application container plus one database container. Browser operators use authenticated dashboard routes. External systems use the public webhook endpoint. Domains and Servers currently read deployment-wide provider-account inventory through provider adapters; this is a Q-13 isolation GAP.

**CURRENT:** The architecture has no microservices, queue, Redis dependency, provider-resource binding table, vault integration, or general provider SDK. The in-process webhook rate limiter and mock-provider state assume one application process; mutable mock state is shared across workspaces.

**TARGET (R2.1e, Phase 3):** Keep the modular monolith. Add local provider-resource binding/operation metadata, a validated provider configuration boundary, a thin injected HTTP boundary, complete adapters, typed error mapping, and tests. Do not persist credentials or provider snapshots, and do not add a queue, vault, general SDK, or separate service.

```mermaid
flowchart LR
    Operator["Operator browser — CURRENT"] --> Proxy["src/proxy.ts — CURRENT optimistic redirect"]
    Proxy --> App["App Router pages and layouts — CURRENT"]
    App --> DAL["Auth DAL — CURRENT authoritative check"]
    App --> Routes["Route Handlers and login actions — CURRENT"]
    Routes --> Services["Domain services — CURRENT"]
    DAL --> DB[("PostgreSQL via Prisma — CURRENT")]
    Services --> DB
    Services --> Providers["Provider factories/adapters — CURRENT"]
    Providers --> Mock["Process-local mocks — CURRENT"]
    Providers --> Stubs["Real-mode classes returning unsupported — CURRENT GAP"]
    Sender["External webhook sender — CURRENT"] --> Webhook["POST /api/webhooks/[type] — CURRENT public route"]
    Webhook --> Services
    HTTP["Injected provider HTTP boundary — TARGET Phase 3"] --> Upstream["Cloudflare / Hetzner / GoDaddy — TARGET Phase 3"]
    Providers -.-> HTTP
```

### 1.1 Architectural layers

| Label            | Layer                                                      | Current responsibility                                                                                   |
| ---------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| CURRENT          | `src/app`, `src/components`                                | App Router layouts/pages, Server Components, interactive Client Components, login actions, REST handlers |
| CURRENT          | `src/lib/auth`                                             | Cookie/session primitives and authoritative operator/workspace resolution                                |
| CURRENT / GAP    | `src/lib/services`                                         | Database-content workspace operations; provider orchestration currently omits workspace bindings         |
| CURRENT          | `src/lib/webhooks`                                         | Public ingest pipeline, dispatch, rate limiting, idempotency lookup/record                               |
| CURRENT          | `src/lib/providers`                                        | DNS/server contracts, factories, deterministic mocks, incomplete real-mode classes                       |
| CURRENT          | `src/lib/db.ts`, Prisma                                    | Prisma client and persisted PostgreSQL state                                                             |
| GAP              | Cross-layer Prisma imports                                 | Five runtime callers outside the intended service/Auth-DAL rule remain; §4.4 lists them                  |
| TARGET (Phase 3) | `src/lib/config/providers.ts`, `src/lib/providers/http.ts` | Central server-only provider configuration and thin injected HTTP behavior; both paths are absent now    |

## 2. Technology and deployment

### 2.1 Exact current stack

| Label   | Component                        | Declared       | Resolved / runtime contract         | Evidence                         |
| ------- | -------------------------------- | -------------- | ----------------------------------- | -------------------------------- |
| CURRENT | Next.js                          | `16.2.10`      | `16.2.10`                           | `package.json`, `pnpm-lock.yaml` |
| CURRENT | React / React DOM                | `19.1.0`       | `19.1.0`                            | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Prisma CLI / client / PG adapter | `^7.8.0`       | `7.8.0`                             | `package.json`, `pnpm-lock.yaml` |
| CURRENT | `pg`                             | `^8.22.0`      | `8.22.0`                            | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Zod                              | `^4.4.3`       | `4.4.3`                             | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Tailwind CSS                     | `^4`           | `4.3.2`                             | `package.json`, `pnpm-lock.yaml` |
| CURRENT | TypeScript                       | `^5`           | `5.9.3`                             | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Vitest                           | `^4.1.10`      | `4.1.10`                            | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Playwright                       | `^1.61.1`      | `1.61.1`                            | `package.json`, `pnpm-lock.yaml` |
| CURRENT | ESLint                           | `^9`           | `9.39.5`                            | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Swagger UI React                 | `5.32.9`       | `5.32.9`                            | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Redocly CLI                      | `2.39.0`       | `2.39.0`                            | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Package manager                  | `pnpm@11.28.2` | lockfile format `9.0`               | `package.json`, `pnpm-lock.yaml` |
| CURRENT | Application image                | —              | `node:26-slim` in all Docker stages | `Dockerfile`                     |
| CURRENT | Database image                   | —              | `ghcr.io/biggora/postgres-postgis-pgvector:v1.0.0@sha256:7b23a45f31ef203cba4a27a341327ae1351c6775afbc0a3928c746fcf852f8e3` | `docker-compose.yml`        |

**CURRENT:** A developer workstation may use Node 22, but workstation Node is not a deployment contract. The Docker contract is `node:26-slim`.

### 2.2 Deployment gaps

| Label                          | Finding                                                                                                                                                                                     | Required disposition                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| CURRENT                        | Compose maps application port `3800` to container port `3000` and database port `3832` to `5432`; the runtime runs migrations before `pnpm run start`.                                      | Preserve unless deployment validation changes the contract.                                                                         |
| CURRENT / PENDING REVALIDATION | Docker, CI, and Playwright use Node 24, Corepack, `pnpm@11.28.2`, and `pnpm-lock.yaml`; dependency installation is frozen-lockfile, and Playwright starts the built application.            | R2.0 implementation is complete; only the three-run `R2.0-G` runtime integration gate remains pending.                              |
| CURRENT                        | Provider credentials are not passed through environment variables at all; they live in the encrypted `ProviderCredential` store and are managed in the UI (`/settings/providers`).          | Preserve; only `CREDENTIAL_ENCRYPTION_KEY` is required in the environment.                                                          |
| CURRENT                        | `src/instrumentation.ts` imports base env validation at Node server startup. `src/lib/config/env.ts` validates database, pagination, webhook limits, and operator authentication variables. | Preserve fail-fast startup.                                                                                                         |
| GAP                            | Base env validation does not validate provider credentials or complete credential sets.                                                                                                     | TARGET (Phase 3): move provider mode selection to centralized, server-only validated configuration.                                 |
| REQUIRED BEFORE DEPLOYMENT     | Channel webhook credentials are embedded in `/api/webhooks/channels/<webhook-id>/<token>`. Default reverse-proxy access/error logging can therefore disclose the credential.                | Reverse proxies **MUST redact the full request path for `/api/webhooks/channels/*`**; verify sanitized log fixtures before rollout. |

## 3. App Router and presentation boundary

### 3.1 Complete current page tree

**CURRENT (2026-07-30):** The application contains 26 `page.tsx` files. The `(dashboard)` route group does not add a URL segment. Beyond the v1.3 table below, later slices added `/services`, `/services/[id]`, `/settings/providers`, `/settings/api-docs`, `/no-workspace`, `/settings/backup`, `/help`, `/help/[article]`, the Dashboards pair below, and — with the Q-14 mail client — `/settings/mail`.

| Label   | URL                   | File                                                      | Boundary and data source                                                                                         |
| ------- | --------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| CURRENT | `/`                   | `src/app/[locale]/page.tsx`                               | Server Component; redirects an authenticated visitor to `/dashboards`, otherwise renders the marketing page      |
| CURRENT | `/dashboards`         | `src/app/[locale]/(dashboard)/dashboards/page.tsx`        | Server Component router: forwards to the workspace's start dashboard, or renders the Client create prompt        |
| CURRENT | `/dashboards/[id]`    | `src/app/[locale]/(dashboard)/dashboards/[id]/page.tsx`   | Server Component loads board, siblings, widget payloads and config targets; Client `DashboardView` owns the grid |
| CURRENT | `/login`              | `src/app/login/page.tsx`                                  | Server Component; awaits `searchParams`, renders Client `LoginForm`                                              |
| CURRENT | `/bookmarks`          | `src/app/(dashboard)/bookmarks/page.tsx`                  | Server Component; `requireAuth()` plus workspace-scoped service read                                             |
| CURRENT | `/domains`            | `src/app/(dashboard)/domains/page.tsx`                    | Server Component; `requireAuth()` plus provider aggregation                                                      |
| CURRENT | `/servers`            | `src/app/(dashboard)/servers/page.tsx`                    | Authenticated Server Component shell; Client view fetches API                                                    |
| CURRENT | `/servers/[id]`       | `src/app/[locale]/(dashboard)/servers/[id]/page.tsx`      | Authenticated Server Component shell; Client detail view fetches server + metric history by LocalServer id       |
| CURRENT | `/mail`               | `src/app/(dashboard)/mail/page.tsx`                       | Authenticated Server Component shell; Client three-pane mail client (`MailClientView`) fetches API               |
| CURRENT | `/settings/mail`      | `src/app/(dashboard)/settings/mail/page.tsx`              | Authenticated Server Component shell; Client mail-account management (owner-gated mutations)                     |
| CURRENT | `/messages`           | `src/app/(dashboard)/messages/page.tsx`                   | Authenticated Server Component shell; Client view fetches API                                                    |
| CURRENT | `/logs`               | `src/app/(dashboard)/logs/page.tsx`                       | Authenticated Server Component shell; Client view fetches API                                                    |
| CURRENT | `/alerts`             | `src/app/(dashboard)/alerts/page.tsx`                     | Authenticated Server Component shell; Client view fetches API                                                    |
| CURRENT | `/settings`           | `src/app/(dashboard)/settings/page.tsx`                   | Server Component under authenticated dashboard layout; links to active settings destinations                     |
| CURRENT | `/settings/api-docs`  | `src/app/[locale]/(dashboard)/settings/api-docs/page.tsx` | Authenticated Server Component imports the checked-in spec and passes it to a narrow Swagger Client Component    |
| CURRENT | `/settings/backup`    | `src/app/[locale]/(dashboard)/settings/backup/page.tsx`   | Authenticated Server Component computes the owner role; owner sees Client export/import forms, member a notice   |
| CURRENT | `/settings/workspace` | `src/app/(dashboard)/settings/workspace/page.tsx`         | Server Component; workspace/member service read, Client mutation forms                                           |
| CURRENT | `/settings/webhooks`  | `src/app/(dashboard)/settings/webhooks/page.tsx`          | Authenticated Server Component shell; Client token management                                                    |
| CURRENT | `/w/<slug>`, `/w/<slug>/<section>/...` | `src/app/[locale]/(dashboard)/w/[workspace]/**` | The 19 section directories live here, with `layout.tsx` and `not-found.tsx`; `page.tsx` redirects `/w/<slug>` to `/w/<slug>/management`. Every page and the layout call `requireWorkspaceBySlug(slug)`; the layout remounts the provider subtree with `key={workspace.id}` (§5.2) |
| CURRENT | `/<section>/...` (no workspace prefix) | `src/app/[locale]/(legacy)/<section>/[[...rest]]/page.tsx` (19 section routes sharing `src/app/[locale]/(legacy)/legacy-section-page.tsx`) | Server Component; redirects to `/w/<slug>/<section>/...`, keeping query and locale. `src/lib/auth/legacy-redirect.ts` picks the slug: the owning entity of a deep link (`src/lib/services/legacy-link-resolver.ts`, Slice 5), then a same-origin Referer the operator is a member of, then last-used. No membership leads to `/no-workspace` (§5). One route per section instead of a catch-all, so a first segment that is not a workspace section matches no route and keeps the global 404 (plan K-1) |
| CURRENT | `/w/<slug>/...` with an unknown or foreign slug | `src/app/[locale]/(dashboard)/w/not-found.tsx` | Non-disclosing 404 rendered without the workspace shell, with a link to `/` |

### 3.2 Complete current route-handler families

**CURRENT (2026-08-25):** `src/app/api` contains 216 `route.ts` files and 326 exported handlers: 103 GET, 98 POST, 65 PATCH, 53 DELETE, and 7 PUT. Beyond the v1.3 families below, later slices added Services (`/api/services/**`), provider credentials (`/api/credentials/**`), Authentik OIDC (`/api/auth/authentik/**`), the MCP endpoint (`/api/mcp`), Dashboards (`/api/dashboards/**`), the token-authenticated agent API (`/api/v1/**`, §6.6), and the AI Assistant (`/api/agents/**`, §7I); the Q-14 mail client expanded the Mail family as shown.

| Label   | Family                                 | Current URL patterns and methods                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Files / handlers |
| ------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| CURRENT | Workspaces                             | `GET,POST /api/workspaces`; `PATCH,DELETE /api/workspaces/[id]`; `GET,POST /api/workspaces/[id]/members`; `DELETE /api/workspaces/[id]/members/[memberId]`; `POST /api/workspaces/switch`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 5 / 8            |
| CURRENT | Bookmark categories and bookmarks      | `POST /api/categories`; `PATCH,DELETE /api/categories/[id]`; `POST /api/bookmarks`; `PATCH,DELETE /api/bookmarks/[id]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 4 / 6            |
| CURRENT | Dashboards and widgets (§7E)           | `GET,POST /api/dashboards`; `PATCH,DELETE /api/dashboards/[id]`; `GET /api/dashboards/[id]/data`; `PATCH /api/dashboards/[id]/layout`; `POST /api/dashboards/[id]/widgets`; `PATCH,DELETE /api/dashboards/[id]/widgets/[widgetId]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 6 / 9            |
| CURRENT | Domains and DNS records                | `GET /api/domains`; `GET,POST /api/domains/[providerId]/[domainId]/records`; `PATCH,DELETE /api/domains/[providerId]/[domainId]/records/[recordId]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 3 / 5            |
| CURRENT | Servers and power                      | `GET /api/servers`; `GET /api/servers/[id]`; `POST /api/servers/[id]/power`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 3 / 3            |
| CURRENT | Mail (Q-14 client)                     | `GET /api/mail`; `GET,PATCH,DELETE /api/mail/[id]`; `POST /api/mail/[id]/move`; `GET /api/mail/[id]/attachments/[attachmentId]`; `POST /api/mail/send`; `GET,POST /api/mail/accounts`; `POST /api/mail/accounts/test`; `PATCH,DELETE /api/mail/accounts/[id]`; `POST /api/mail/accounts/[id]/sync`; `GET /api/mail/accounts/[id]/folders`                                                                                                                                                                                                                                                                                                                                                                                            | 10 / 14          |
| CURRENT | Message categories, channels, messages | `GET,POST /api/message-categories`; `PATCH,DELETE /api/message-categories/[id]`; `POST /api/channels`; `PATCH,DELETE /api/channels/[id]`; `GET /api/channels/[id]/messages`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 5 / 8            |
| CURRENT | Logs                                   | `GET /api/logs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 1 / 1            |
| CURRENT | Alerts and alert categories            | `GET /api/alerts`; `GET,POST /api/alert-categories`; `PATCH,DELETE /api/alert-categories/[id]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 3 / 5            |
| CURRENT | API tokens (universal)                 | `GET,POST /api/webhook-tokens`; `DELETE /api/webhook-tokens/[id]`; `POST /api/webhook-tokens/[id]/rotate`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 3 / 4            |
| CURRENT | Workspace backup (§7B)                 | `POST /api/backup/export`; `POST /api/backup/import`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 2 / 2            |
| CURRENT | Public webhook ingest                  | `POST /api/webhooks/[type]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 1 / 1            |
| CURRENT | Discord-compatible ingest (§6.4)       | `POST,GET /api/discord/webhooks/[webhookId]/[token]`; `POST /api/discord/webhooks/[webhookId]/[token]/slack`; `POST /api/discord/webhooks/[webhookId]/[token]/github`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 3 / 4            |
| CURRENT | Agent API — messages (§6.6)            | `GET,POST /api/v1/messages/categories`; `PATCH /api/v1/messages/categories/[categoryId]`; `POST /api/v1/messages/channels`; `GET,PATCH /api/v1/messages/channels/[channelId]`; `POST /api/v1/messages/channels/[channelId]/read`; `GET,POST /api/v1/messages/channels/[channelId]/messages`; `GET,POST /api/v1/messages/channels/[channelId]/webhooks`; `DELETE /api/v1/messages/channels/[channelId]/webhooks/[webhookId]`                                                                                                                                                                                                                                                                                                          | 8 / 12           |
| CURRENT | Agent API — contacts (§6.6)            | `GET,POST /api/v1/contacts`; `GET,PATCH,DELETE /api/v1/contacts/[contactId]`; `GET,POST,DELETE /api/v1/contacts/[contactId]/photo`; `POST,PATCH /api/v1/contacts/bulk`; `GET /api/v1/contacts/duplicates`; `POST /api/v1/contacts/merge`; `GET /api/v1/contacts/export`; `POST /api/v1/contacts/import`; `GET /api/v1/contacts/suggest`; `GET,POST /api/v1/contacts/labels`; `PATCH,DELETE /api/v1/contacts/labels/[labelId]`                                                                                                                                                                                                                                                                                                        | 11 / 19          |
| CURRENT | Agent API — bookmarks (§6.6)           | `GET,POST /api/v1/bookmarks`; `GET,PATCH,DELETE /api/v1/bookmarks/[bookmarkId]`; `PATCH /api/v1/bookmarks/reorder`; `GET,POST /api/v1/bookmarks/categories`; `PATCH /api/v1/bookmarks/categories/[categoryId]`; `PATCH /api/v1/bookmarks/categories/reorder`; `GET /api/v1/bookmarks/favicon-suggest`                                                                                                                                                                                                                                                                                                                                                                                                                                | 7 / 11           |
| CURRENT | Agent API — kanban (§6.6)              | `GET,POST /api/v1/kanban/boards`; `GET,PATCH /api/v1/kanban/boards/[boardId]`; `PATCH /api/v1/kanban/boards/reorder`; `POST /api/v1/kanban/columns`; `PATCH /api/v1/kanban/columns/[columnId]`; `PATCH /api/v1/kanban/columns/reorder`; `GET,POST /api/v1/kanban/cards`; `PATCH /api/v1/kanban/cards/move`; `GET,PATCH,DELETE /api/v1/kanban/cards/[cardId]`; `PUT /api/v1/kanban/cards/[cardId]/labels`; `GET,POST /api/v1/kanban/cards/[cardId]/checklist`; `GET,POST /api/v1/kanban/cards/[cardId]/comments`; `PATCH,DELETE /api/v1/kanban/checklist/[itemId]`; `DELETE /api/v1/kanban/comments/[commentId]`; `GET,POST /api/v1/kanban/labels`; `PATCH,DELETE /api/v1/kanban/labels/[labelId]`; `GET /api/v1/kanban/link-targets` | 17 / 26          |
| CURRENT | Agent API — mail (§6.6)                | `GET /api/v1/mail`; `GET,PATCH,DELETE /api/v1/mail/[mailId]`; `POST /api/v1/mail/[mailId]/move`; `PUT,DELETE /api/v1/mail/[mailId]/labels/[labelId]`; `GET /api/v1/mail/[mailId]/attachments/[attachmentId]`; `GET /api/v1/mail/accounts`; `GET /api/v1/mail/accounts/[accountId]/folders`; `POST /api/v1/mail/accounts/[accountId]/sync`; `POST /api/v1/mail/send`; `POST /api/v1/mail/drafts`; `GET,POST /api/v1/mail/labels`; `PATCH,DELETE /api/v1/mail/labels/[labelId]`; `GET,POST /api/v1/mail/filter-rules`; `PATCH,DELETE /api/v1/mail/filter-rules/[ruleId]`; `GET /api/v1/mail/filter-runs/[runId]`; `POST /api/v1/mail/filter-runs/[runId]/retry`                                                                        | 16 / 22          |
| CURRENT | Agent API — services (§6.6)            | `GET,POST /api/v1/services`; `GET,PATCH,DELETE /api/v1/services/[serviceId]`; `POST /api/v1/services/[serviceId]/check-now`; `GET /api/v1/services/[serviceId]/checks`; `GET,POST /api/v1/services/labels`; `PATCH,DELETE /api/v1/services/labels/[labelId]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 6 / 10           |
| CURRENT | AI Assistant (§7I)                     | `GET,POST /api/agents`; `GET,PATCH,DELETE /api/agents/[id]`; `POST /api/agents/[id]/run`; `PUT /api/agents/[id]/skills`; `GET,POST /api/agents/[id]/schedules`; `PATCH,DELETE /api/agents/[id]/schedules/[scheduleId]`; `GET /api/agents/runs`; `GET /api/agents/runs/[id]`; `POST /api/agents/runs/[id]/cancel`; `GET,POST /api/agents/skills`; `GET,PATCH,DELETE /api/agents/skills/[id]`                                                                                                                                                                                                                                                                                                                                          | 11 / 19          |

**GAP:** `src/app/api/channels/[id]/messages/route.ts` exports GET only. No authenticated human-message POST exists, so FR-MSG-003 and AC-MSG-009…014 are not implemented.

**TARGET (Phase 2.7):** Add authenticated `POST /api/channels/[id]/messages` to the existing route file. Derive operator identity from `requireAuth()`, reject blank content and foreign/missing channels, persist origin, and return failure without optimistic success.

**GAP:** No alert-delete handler or `src/app/api/alerts/[id]/route.ts` exists. AC-ALR-008 is not implemented.

**TARGET (Phase 2.5):** Add a workspace-scoped confirmed alert deletion. The minimal proposed route is `DELETE /api/alerts/[id]`; this path is explicitly absent from the current tree. Do not add acknowledge or resolve actions.

### 3.3 Special files and navigation states

| Label            | Finding                                                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| CURRENT          | `src/app/layout.tsx` is the root layout; `src/app/(dashboard)/layout.tsx` resolves auth/workspace and renders the shell.                        |
| CURRENT          | Only Bookmarks has route-level streaming UI: `src/app/(dashboard)/bookmarks/loading.tsx`.                                                       |
| GAP              | No `error.tsx`, `global-error.tsx`, or `not-found.tsx` exists under `src/app`. The other dashboard routes have no route-level loading boundary. |
| TARGET (Phase 4) | Add route-appropriate loading, error/retry, and not-found boundaries where Design v2 requires them. Keep error details sanitized.               |

### 3.4 Server/Client boundaries, fetching, mutation, navigation

**CURRENT:** Pages and layouts remain Server Components by default. They call `requireAuth()` and may call services directly. Interactive boards, dialogs, filters, pagination, power actions, and settings forms are narrow Client Components marked with `"use client"`.

**CURRENT:** Bookmarks and workspace settings load initial database state in Server Components and pass serializable props to Client Components. Domains aggregates providers in its Server Component. Servers, Mail, Messages, Logs, Alerts, and webhook-token settings fetch their Route Handlers from Client views.

**CURRENT:** Most mutations use Client `fetch()` helpers, then update local state or call `router.refresh()`. Login and logout use Server Actions. Internal navigation uses `next/link`, `redirect()`, and `useRouter`; an authenticated `/` redirects to `/dashboards` (§7E). After login, the Client applies one string-prefix check, `next.startsWith("/")`, before `router.push()`; this is not a validated target.

**CURRENT (2026-07-30):** The post-login landing path has exactly one definition, `POST_LOGIN_PATH` in `src/lib/auth/redirect.ts`, used as `sanitizeNextPath()`'s fallback. The password form, the Authentik callback, `/`, and `/no-workspace` all resolve through it, so the landing section moves in one edit.

**GAP:** The prefix check also accepts protocol-relative values such as `//attacker.example`. The Client neither normalizes the value nor proves that it is a same-origin local path.

**TARGET (Phase 2.1):** Accept only a normalized same-origin local path. Reject `//`, encoded or normalized external forms, backslashes, and control characters where applicable; preserve safe deep links. Test malicious and valid targets.

**GAP:** Several Client sections cannot use route-level streaming because their initial read begins after hydration. This is a documented current boundary, not a claim that Client fetching is always preferred.

**TARGET (Phase 4):** Keep interactivity client-side, but move stable initial reads to Server Components when this removes a loading waterfall without duplicating state. Pass only serializable data and keep server-only modules outside the Client graph.

## 4. Persistence and workspace boundary

### 4.1 Exact current Prisma model inventory

**CURRENT (2026-07-30):** `prisma/schema.prisma` defines exactly 35 models. `ServerAgentToken` was dropped by migration `20260724100000_universal_api_tokens` (§7C.1):

1. `Operator`
2. `ExternalIdentity` (Authentik OIDC slice)
3. `Session`
4. `Workspace`
5. `WorkspaceMember`
6. `Category`
7. `Bookmark`
8. `MessageCategory`
9. `Channel`
10. `Message`
11. `MailAccount` (Q-14 mail client)
12. `MailFolder` (Q-14 mail client)
13. `MailItem` (extended by Q-14: account/folder ownership, addresses, bodies, flags, `uid BigInt?`)
14. `MailAttachment` (Q-14 mail client)
15. `MailLabel` (Q-15 labels/filtering)
16. `MailItemLabel` (Q-15 labels/filtering)
17. `MailFilterRule` (Q-15 labels/filtering)
18. `MailFilterRun` (Q-15 durable backfill runs)
19. `Activity` (activity journal slice)
20. `LogEntry`
21. `AlertCategory`
22. `Alert`
23. `Service` (Services slice)
24. `ServiceCheck` (Services slice)
25. `WebhookToken` (universal API tokens — null-channel rows authenticate webhook ingest **and** metrics ingest; channel-scoped rows are channel webhooks)
26. `IdempotencyKey`
27. `OutgoingWebhook` (outgoing webhooks slice)
28. `WebhookDelivery` (outgoing webhooks slice)
29. `ProviderResourceBinding` (Q-13 R2.1e)
30. `ProviderCredential` (provider credentials slice)
31. `LocalServer` (VPS Metrics Agent — durable workspace-local server identity)
32. `LocalServerAddress` (VPS Metrics Agent — IPv4/IPv6 address claims)
33. `ServerMetricSnapshot` (VPS Metrics Agent — latest-only metrics upsert per server)
34. `Dashboard` (Dashboards slice — named widget board, workspace-shared)
35. `DashboardWidget` (Dashboards slice — one tile: kind, grid rectangle, per-kind `config` JSON)
36. `ServerMetricSample` (VPS Metrics Agent — metric time series behind the server detail charts)

**CURRENT — Dashboards cluster (2026-07-30):**

- `Dashboard` — workspace-scoped board with `name`, `position` (tab order, assigned at creation), and `isDefault`. At most one default per workspace is enforced by a raw partial unique index in the migration SQL (`CREATE UNIQUE INDEX … ON "Dashboard"("workspaceId") WHERE "isDefault"`) — the same technique as the WEBHOOK `MailAccount` uniqueness, and not expressible in the Prisma DSL. Creation never sets the flag: `getLandingDashboard()` falls back to the first board by position, so the section always has a landing target without a write that could race.
- `DashboardWidget` — composite-FK child of `Dashboard` with `kind DashboardWidgetKind` (10 values), the grid rectangle `x`/`y`/`w`/`h` in cells, and `config Json @default("{}")`. A `CHECK` constraint keeps `workspaceId = dashboardWorkspaceId`. Non-overlap is a service-layer invariant (`saveLayout`), not a database constraint: one legal move rewrites several rows at once, so the check has to see the whole proposed layout.
- `config` is opaque JSON rather than ten nullable columns because no two widget kinds share an option, and adding a kind must not require a migration. Each kind's shape is validated by `WIDGET_CONFIG_SCHEMAS` (`src/lib/validation/dashboards.ts`) on the way in and re-parsed on the way out, so a config that predates a schema change degrades to that kind's defaults instead of breaking the board.

**CURRENT — VPS Metrics Agent cluster (2026-07-24):**

- `LocalServer` — durable workspace-local identity keyed by `(workspaceId, providerCredentialId, providerRemoteId)`. `origin` enum (`PROVIDER`|`AGENT`) controls which fields are required: PROVIDER must have the provider credential FK and remoteId; AGENT must have null provider fields. CHECK constraint (`LocalServer_origin_provider_tuple_check`) enforces this at the database level. `providerMissingAt` tracks servers no longer reported by the provider.
- `LocalServerAddress` — per-server IP addresses with `family` (IPV4/IPV6), `scope` (GLOBAL/PRIVATE/LINK_LOCAL/LOOPBACK/RESERVED/OTHER), `source` (AGENT/PROVIDER), and enrollment claim management (`isCurrent`, `retiredAt`, `matchKey`, `isEnrollmentClaim`). Partial unique index `local_server_address_one_current_ipv4_claim` ensures at most one current global IPv4 claim per address string per workspace.
- Agent authentication — no dedicated token model. Migration `20260724100000_universal_api_tokens` dropped `ServerAgentToken` (and its state enum); metrics ingestion authenticates with universal API tokens: workspace-level `WebhookToken` rows with `channelId: null` (§7C.1). Server identity is resolved per ingest from reported global IPv4 claims, never from the token.
- `ServerMetricSnapshot` — latest-only upsert per `localServerId` (1:1). Stores CPU usage, load averages, memory/swap/filesystem totals and available bytes (BigInt), uptime, hostname, agent version. `receivedAt` drives the 180-second stale threshold.
- `ServerMetricSample` (2026-07-31) — append-only time series alongside the snapshot: the same metric columns keyed by `(localServerId, capturedAt)`. The snapshot answers "what is this server doing now" for the cards; this table answers "what did it do over the last two days" for the detail page's charts (§7C.7). A row is written only where the snapshot's out-of-order guard accepted the payload, with `ON CONFLICT DO NOTHING` so a redelivered push can never abort the ingestion transaction. `@@index([capturedAt])` serves the cross-workspace retention sweep; `@@index([workspaceId, localServerId, capturedAt])` serves the range query. Like `ServerMetricSnapshot` it is droppable data — reconstructible only by waiting, never by re-reading a provider — and cascades with its server.
  **CURRENT — P-1 note revision (2026-07-18):** the Slice-0 decision P-1 ("full schema in one initial migration, no per-slice incremental models") applied to the original 13-entity baseline. Later feature slices legitimately extend the schema with reviewed, hand-authored follow-on migrations (workspaces, Q-13 ownership, provider credentials, bookmark color, services, category hierarchy, external identity, and `20260718130000_mail_client_multi_account`). P-1 now means "no _unreviewed ad-hoc_ incremental models", not "the schema never grows"; the same note is updated in the `prisma/schema.prisma` header comment.

**CURRENT — Q-14 mail cluster:**

- `MailAccount` — per-workspace mailbox: `kind WEBHOOK|IMAP`, `mode` (existing `ProviderMode` MOCK/REAL), IMAP/SMTP host/port/`MailSecurity SSL|STARTTLS`, username, AES-256-GCM password payload (`encryptedData`/`iv`/`authTag`/`maskedHint` — same scheme as `ProviderCredential`), `isValid`/`lastCheckedAt`, workspace selection flag `isDefault`, and sync bookkeeping (`syncStatus IDLE|SYNCING|ERROR`, `syncError`, `lastSyncAt`, `nextSyncAt`, `syncLeaseExpiresAt`, `syncIntervalSeconds` default 300). Composite `@@unique([id, workspaceId])`; the scheduler due-query index `[isActive, nextSyncAt]` is intentionally not workspace-prefixed (cross-tenant sweep). At most one WEBHOOK account and at most one default account per workspace are enforced by separate raw partial unique indexes in migration SQL. `updateAccount()` clears the previous default and sets the requested row in one transaction; deleting the default promotes the oldest remaining IMAP account, then the WEBHOOK fallback. The original Q-14 migration backfills a system WEBHOOK account and an «Входящие» INBOX folder for every existing workspace and re-homes legacy `MailItem` rows onto them; `20260731150000_default_mail_account` backfills one default per existing workspace, preferring its oldest IMAP account.
- `MailFolder` — composite-FK child of `MailAccount` with `path`, Russian-mapped `specialUse` (`INBOX|SENT|DRAFTS|TRASH|JUNK|ARCHIVE|OTHER`), `position` (INBOX first), and IMAP sync positions `uidValidity BigInt?` / `lastSeenUid BigInt?`. `@@unique([accountId, path])` makes folder upserts idempotent.
- `MailItem` — extended, not replaced: renamed `sender`→`fromAddress` and `body`→`bodyText` (SQL `RENAME COLUMN`), plus `fromName`, JSON recipient lists, `replyToAddress`, `bodyHtml`, `snippet`, flags (`isRead`/`isAnswered`/`isFlagged`/`hasAttachments`), and `uid BigInt?` (null for webhook items). `@@unique([folderId, uid])` gives idempotent sync upserts; per-folder keyset and unread-count indexes exist alongside the preserved `[workspaceId, receivedAt, id]` index.
- `MailAttachment` — metadata captured at sync (`partId`, `filename`, `contentType`, `sizeBytes`, `contentId`, `isInline`) with lazily cached binary `content Bytes?` + `fetchedAt` (bytea-in-database storage: one container + PostgreSQL, database-only backups, free cascade on workspace deletion).

**CURRENT SOURCE / PENDING RUNTIME — channel webhooks:** migration `20260718170000_channel_webhooks` adds nullable `WebhookToken.channelId/channelWorkspaceId`, a strict both-null-or-both-present CHECK, workspace equality CHECK, and compound `Channel(id, workspaceId)` FK with cascade. Null-channel rows remain legacy workspace-wide tokens. `Message.origin` uses `MessageOrigin { LEGACY, OPERATOR, WEBHOOK }`; the migration default/backfill is `LEGACY`, while new operator and channel-webhook writes explicitly persist their origin. `Message.author` remains the immutable display-name snapshot. Migration `20260803120000_discord_webhook_compatibility` adds `Message.embeds` (JSONB), `avatarUrl`, `tts` and `flags` for the Discord-compatible route (§6.4); all four are nullable or defaulted and only that route writes them. Channel deletion cascades its scoped tokens, then existing token→idempotency cascade removes their keys.

**BigInt boundary rule (CURRENT):** `uid`/`uidValidity` are `BigInt` and are always serialized with `.toString()` in DTOs; Prisma rows are never returned raw from mail routes. This required raising the TypeScript `target` to ES2020 (see §7A.5).

### 4.2 Current ownership boundary and Q-13 replacement

| Label                            | Data family         | Ownership and persistence                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CURRENT                          | Auth and workspace  | `Operator`, `Session`, `Workspace`, `WorkspaceMember` persist in PostgreSQL. `Session.activeWorkspaceId` records only the last-used workspace, and a tab's workspace comes from `/w/<slug>` (§5.1).                                                                                                                                                                                                                                                                                                                                                         |
| CURRENT                          | Bookmarks           | `Category.workspaceId` owns categories; `Bookmark` is a category child.                                                                                                                                                                                                                                                                                                                                          |
| CURRENT                          | Messages            | `MessageCategory.workspaceId` owns categories; `Channel` and `Message` are children.                                                                                                                                                                                                                                                                                                                             |
| CURRENT                          | Mail (Q-14)         | `MailAccount.workspaceId` owns accounts; `MailFolder` and `MailItem` are composite-FK children carrying both direct `workspaceId` and parent-workspace shadows; `MailAttachment` is a `MailItem` child. The system WEBHOOK account is workspace-unique via a partial unique index.                                                                                                                               |
| CURRENT                          | Logs                | `LogEntry.workspaceId` directly owns rows.                                                                                                                                                                                                                                                                                                                                                                       |
| CURRENT                          | Alerts              | `AlertCategory.workspaceId` currently provides the only workspace path for `Alert`.                                                                                                                                                                                                                                                                                                                              |
| CURRENT SOURCE / PENDING RUNTIME | Webhook tokens      | `WebhookToken.workspaceId` owns every token and `IdempotencyKey` is a token child. Null-channel tokens retain Q-9 workspace-wide behavior; non-null `channelId/channelWorkspaceId` creates a message-only capability for one channel.                                                                                                                                                                            |
| CURRENT                          | Server Metrics      | `LocalServer.workspaceId` owns server identity; `LocalServerAddress` and `ServerMetricSnapshot` are children. Metrics ingestion authenticates with workspace-level universal API tokens (`WebhookToken`, `channelId: null`). Provider reconciliation upserts LocalServer rows per `(workspaceId, providerCredentialId, providerRemoteId)` tuple. Agent-only servers carry AGENT origin without provider binding. |
| CURRENT / GAP                    | Domains and Servers | Provider DTOs only. There are no local bindings, so every workspace sees the same provider-account and mutable mock inventory.                                                                                                                                                                                                                                                                                   |
| TARGET (Q-13, R2.1e)             | Domains and Servers | `ProviderResourceBinding` exclusively assigns each real or mock resource to one workspace. Reads and operations start from `(workspaceId, localBindingId)`; a foreign/missing binding returns non-disclosing 404 before provider access.                                                                                                                                                                         |
| TARGET (Q-13)                    | Workspace lifecycle | Switching changes all content and operations. Workspace deletion removes idle local bindings and local content but never deletes upstream provider resources. Provider credentials remain deployment-level `.env` secrets.                                                                                                                                                                                       |

### 4.3 Verified ownership gaps

**GAP:** Bookmark categories are scoped correctly, but bookmark child mutations are not. `POST /api/bookmarks` discards the workspace from `requireAuth()` and accepts any `categoryId`. `PATCH` and `DELETE /api/bookmarks/[id]` operate by bookmark id alone. `src/lib/services/bookmarks.ts` therefore permits create, move, update, or delete without proving that the bookmark and target category belong to the active workspace.

**TARGET (Phase 2.1):** Pass `workspaceId` into every bookmark child mutation. Scope bookmark lookup through `category.workspaceId`, validate both source and destination ownership, return a non-disclosing not-found response for foreign ids, and add cross-workspace API/e2e tests.

**GAP:** `PATCH` and `DELETE /api/workspaces/[id]`, `GET` and `POST /api/workspaces/[id]/members`, and `DELETE /api/workspaces/[id]/members/[memberId]` call `requireAuth()` but do not authorize the target workspace or owner role. `src/lib/services/workspaces.ts` accepts arbitrary target ids, so membership in the active workspace does not prevent reading or mutating another workspace by id.

**TARGET (Phase 2.1):** Require target-workspace membership for member-list reads. Require the target workspace's owner role for rename, delete, add-member, and remove-member mutations, as defined by the PRD owner boundaries. Return a non-disclosing response for foreign ids, and add API/e2e isolation tests for member and non-member callers.

**GAP:** `Alert.alertCategoryId` is nullable with `onDelete: SetNull`, but `Alert` has no `workspaceId`. Deleting a category can therefore remove the only workspace ownership path. The current list query filters through `alertCategory.workspaceId`, so a null-category alert becomes inaccessible; a future id-only delete would also lack an ownership predicate.

**TARGET (Phase 2.5):** Add durable workspace ownership to `Alert` and scope list/delete by that field. Keep category optional if reassign-to-uncategorized remains the chosen no-orphan behavior. Backfill category-linked alerts during migration; explicitly disposition any legacy null-category rows whose workspace cannot be inferred before enforcing the relation.

**GAP:** `Message` stores optional `author` text but no explicit origin and no authoring operator relation. The current UI composer is demo-only and does not persist.

**TARGET (Phase 2.7):** Add persisted `operator | webhook` origin. Store the authenticated `operatorId` for operator posts; retain a sanitized available source for webhook posts. Backfill existing persisted messages as webhook-origin, because current operator compose does not write. Render origin in the feed.

### 4.4 Prisma access boundary

**CURRENT:** Exactly 13 files under `src` import `@/lib/db`: seven service modules and six files outside `src/lib/services`.

| Label   | Group                                   | Files                                                                                                                                                              |
| ------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CURRENT | Intended service callers                | `services/alerts.ts`, `bookmarks.ts`, `logs.ts`, `mail.ts`, `messages.ts`, `webhookTokens.ts`, `workspaces.ts`                                                     |
| CURRENT | Intended authoritative DAL              | `src/lib/auth/dal.ts`                                                                                                                                              |
| GAP     | Direct callers outside service/DAL rule | `src/app/login/actions.ts`, `src/app/api/workspaces/switch/route.ts`, `src/lib/auth/session.ts`, `src/lib/webhooks/idempotency.ts`, `src/lib/webhooks/pipeline.ts` |

**TARGET (Phase 2):** ADR-012 keeps services and the authoritative auth DAL as runtime Prisma entry points. Move membership lookup, session persistence, webhook token lookup, and idempotency persistence behind narrow service/DAL functions. `src/lib/db.ts` remains the only Prisma client constructor. `prisma/seed.ts` remains an operational bootstrap path, not a request-layer exception.

**CURRENT:** Mail, Logs, Alerts, and Messages use cursor pagination with timestamp/id tie-breakers and `LIST_PAGE_SIZE`. Text search uses Prisma case-insensitive `contains`; no trigram/full-text index exists.

**CURRENT:** The pagination-only substring-search fallback remains explicit. The 500 ms indexed-read objective does not cover substring scans. A future trigram/full-text change requires a measured need and a migration; it is not part of this rewrite.

### 4.5 Q-13 target relational contract — not implemented

**TARGET (R2.1a/e):** The schema below is normative for the Q-13 relational contract. The current 23-model schema (ten committed migrations as of 2026-07-18) implements it only partially; unimplemented rows remain TARGET.

| Model                           | Required Q-13 ownership and relation                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WorkspaceMember`               | Replace free-form/default role with `WorkspaceRole { OWNER, MEMBER }`; preserve `@@unique([workspaceId, operatorId])`. A workspace and operator must each retain at least one membership, and a workspace must retain at least one owner.                                                                                                                                                                                  |
| `Session`                       | Add nullable `activeWorkspaceOperatorId`. Replace the direct `Session.activeWorkspaceId → Workspace.id` FK with composite `(activeWorkspaceId, activeWorkspaceOperatorId) → WorkspaceMember(workspaceId, operatorId) ON DELETE SET NULL`. SQL CHECK requires either both active fields NULL, or both non-NULL with `activeWorkspaceOperatorId = operatorId`; the application writes the authenticated `operatorId` shadow. |
| `Category → Bookmark`           | `Category` gains `@@unique([id, workspaceId])`. `Bookmark` gains required `workspaceId` and `categoryWorkspaceId`; CHECK `categoryWorkspaceId = workspaceId`; composite FK `(categoryId, categoryWorkspaceId) → Category(id, workspaceId) ON DELETE CASCADE`.                                                                                                                                                              |
| `MessageCategory → Channel`     | `MessageCategory` gains `@@unique([id, workspaceId])`. `Channel` gains required `workspaceId` and `messageCategoryWorkspaceId`; equality CHECK; composite parent FK with cascade.                                                                                                                                                                                                                                          |
| `Channel → Message`             | `Channel` gains `@@unique([id, workspaceId])`. `Message` gains required `workspaceId` and `channelWorkspaceId`; equality CHECK; composite parent FK with cascade.                                                                                                                                                                                                                                                          |
| `AlertCategory → Alert`         | `AlertCategory` gains `@@unique([id, workspaceId])` and `@@unique([workspaceId, name])`. `Alert` gains required `workspaceId` and nullable `alertCategoryWorkspaceId`; composite `(alertCategoryId, alertCategoryWorkspaceId) → AlertCategory(id, workspaceId) ON DELETE SET NULL`.                                                                                                                                        |
| `WebhookToken → IdempotencyKey` | `WebhookToken` gains `@@unique([id, workspaceId])`. `IdempotencyKey` gains required `workspaceId` and `tokenWorkspaceId`; equality CHECK; composite parent FK with cascade.                                                                                                                                                                                                                                                |
| Existing roots                  | `Category`, `MessageCategory`, `MailItem`, `LogEntry`, `AlertCategory`, and `WebhookToken` retain required direct `workspaceId`. `Workspace` gains inverse relations for every direct owner, including all new children and provider bindings.                                                                                                                                                                             |

The Alert optional-pair constraint is strict despite PostgreSQL `MATCH SIMPLE`:

```sql
CHECK (
  ("alertCategoryId" IS NULL AND "alertCategoryWorkspaceId" IS NULL)
  OR
  ("alertCategoryId" IS NOT NULL
   AND "alertCategoryWorkspaceId" IS NOT NULL
   AND "alertCategoryWorkspaceId" = "workspaceId")
)
```

`Session` uses this strict predicate: both active fields are NULL, or both are non-NULL and `activeWorkspaceOperatorId = operatorId`. Its composite FK still targets the active `(workspaceId, operatorId)` membership; partial-null rows must fail. The forward migration must drop these superseded single-column FKs after the compound FKs exist: `Bookmark_categoryId_fkey`, `Channel_messageCategoryId_fkey`, `Message_channelId_fkey`, `Alert_alertCategoryId_fkey`, and `IdempotencyKey_tokenId_fkey`. PostgreSQL 16 verification must prove their absence and exercise populated cascades, `Alert` composite `SET NULL`, and binding `RESTRICT` behavior.

Workspace-leading indexes are required on every scoped lookup path: category/child ordering; channel/message keyset pagination; mail/log/alert time cursors; alert category, severity, and source filters; token/idempotency lookup; and binding workspace/provider/type/mode/lease scans. Existing non-workspace indexes may remain only when a measured global operational query uses them.

### 4.6 `ProviderResourceBinding` target

**TARGET (R2.1e):** `ProviderResourceBinding` is local ownership/operation metadata, not a credential store or provider snapshot.

| Field family        | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity            | Local `id`; required `workspaceId` with `ON DELETE RESTRICT`; `provider`, exact `ProviderResourceType` values `{DOMAIN, SERVER}` in `resourceType`, and `mode`; non-secret stable `accountKey`; stable provider `remoteId`; `displayName`; optimistic `version`. Global uniqueness is `(provider, accountKey, resourceType, mode, remoteId)`, which makes one remote resource exclusive to one workspace.                                                                                                                                                                                                                                                                     |
| Mock identity       | `accountKey = 'mock:v1'`; `remoteId = 'mock:v1:<workspaceId>:<provider>:<key>'`. REAL rows cannot use a `mock:` prefix. No mutable module-global mock state remains.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Identity validation | Application and SQL enforce UTF-8 bounds: `accountKey` 1–256 bytes, `remoteId` 1–512, `displayName` 1–512; values are trimmed and contain no control characters. Provider/resource-type pairs are restricted by CHECK.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Operation lease     | Exact fields are `operationState`, `operationId`, `operationKind`, `operationIntent`, `operationStartedAt`, `operationLeaseExpiresAt`, `lastReconciledAt`, and `version`. `operationState` is `IDLE`, `RUNNING`, or `RECONCILE_REQUIRED`; `operationId` is unique. The CHECK treats `operationId`, `operationKind`, credential-free canonical `operationIntent`, `operationStartedAt`, and `operationLeaseExpiresAt` as one active-evidence group: all are NULL in `IDLE`, and all are non-NULL in `RUNNING` or `RECONCILE_REQUIRED`. `lastReconciledAt` is optional reconciliation metadata outside that group. Intent is at most 16 KiB and must never contain credentials. |
| Indexes             | Required indexes are unique `(id, workspaceId)`, workspace-leading `(workspaceId, resourceType, provider, mode)`, lease `(operationState, operationLeaseExpiresAt)`, and global identity unique `(provider, accountKey, resourceType, mode, remoteId)`.                                                                                                                                                                                                                                                                                                                                                                                                                       |

`Workspace` deletion first requires all bindings `IDLE`, then deletes local binding rows in a controlled transaction; it never sends provider delete calls. The Prisma relation remains `Restrict` so an accidental cascade cannot bypass this gate.

### 4.7 Existing-database repair and forward migration

**TARGET (R2.1a):** Deployment enters maintenance mode before repair. A signed repair manifest covers every existing operator/content row exactly once: desired memberships; all roots (`Category`, `MessageCategory`, `MailItem`, `LogEntry`, `AlertCategory`, `WebhookToken`); every null-category `Alert`; every `Session`, including an explicit null destination; and every orphan disposition (attach or delete with data-loss acknowledgement). Preflight verifies source digest, full coverage, referential validity, reserved-value collisions, and zero guessing. It detects duplicate `AlertCategory (workspaceId, name)` groups; each group requires an explicit human merge/rename disposition in the manifest or the repair aborts.

Repair runs at `SERIALIZABLE` under an advisory lock and writes **only columns that already exist**: membership string roles, root `workspaceId`, existing child parent ids, `Session.activeWorkspaceId`, and `Alert.alertCategoryId`. A null-category Alert is transported through a temporary `AlertCategory` whose id is exactly `q13-repair-uncategorized:<workspaceId>` and whose reserved key is `(workspaceId, '__q13_repair_uncategorized__')`. Any collision aborts before writes.

The committed Q-13 forward migration is one explicit `BEGIN`/`COMMIT` unit:

1. Re-run guards and reserved-id/name collision checks.
2. Create `WorkspaceRole`; remove the legacy role default; convert only `owner`/`member` values.
3. Drop the old Session→Workspace FK, add/derive the operator shadow only for valid memberships, then add the composite membership FK and strict optional-pair CHECK.
4. Add direct child ownership and parent-workspace shadows; derive them from repaired parents; add equality CHECKs, parent composite uniques, and compound FKs; then remove superseded single-column FKs.
5. Add/derive durable Alert ownership from repaired categories. For sentinel Alerts, derive `workspaceId`, null both category columns, delete all sentinels, and assert zero sentinel ids/names/rows.
6. Add workspace-leading indexes, `ProviderResourceBinding`, identity/state CHECKs, and generated mock-resource inserts.
7. Commit only after every invariant query returns zero violations.

If repair commits but the forward migration fails, PostgreSQL rolls back the forward transaction completely. The repaired rows remain compatible with the old binary; maintenance stays enabled, the new binary is prohibited, and operators inspect Prisma/PostgreSQL diagnostics before retrying. No guessed down migration or data rewrite is allowed.

Fresh installation remains an exact historical replay: `init` → historical workspace migration with zero operator/content → Q-13 forward migration with zero workspace/mock rows → updated transactional seed. The seed creates the operator, workspace, `OWNER` membership, and mock bindings. Do not squash, edit, or baseline old migrations.

### 4.8 Canonical mock manifest and migration parity

`prisma/mock-provider-resources.v1.json` is the canonical mock catalog. A deterministic pre-release generator canonicalizes JSON, computes SHA-256, and writes an immutable version/hash header plus a marked SQL `VALUES` region into the checked-in Q-13 migration. The SQL performs `Workspace CROSS JOIN VALUES` inside the migration transaction and uses the exact global identity conflict key. PostgreSQL never imports JSON at runtime.

CI regenerates the SQL region and compares version, SHA-256, and bytes. Prisma's migration checksum remains authoritative. `seed`, `createWorkspace`, and provider adapters read the same JSON. A changed catalog requires a new versioned JSON file and a new forward migration; editing an applied migration is forbidden.

Production order is fixed: maintenance on → preflight → manifest repair → repair verification → `prisma migrate deploy` → `pg_constraint`/index/manifest parity inspection → application smoke → maintenance off. Repair and migration execute with provider credentials unavailable and must make zero network/provider calls.

The mandatory PostgreSQL 16 gate covers fresh replay, repaired replay, forced forward failure/retry, sentinel success/collision/zero-remnant checks, partial-null rejection, composite cascades/`SET NULL`, binding `RESTRICT`, identity length/control/prefix checks, lease-state checks, JSON↔SQL byte parity, Prisma validate/checksum, and zero provider/network access.

**CURRENT:** `src/proxy.ts` is an optimistic redirect layer. It checks only whether the `session` cookie exists. It redirects missing-cookie requests to `/login?next=<pathname>` and excludes login, public webhooks, framework assets, and the favicon from its matcher. It performs no database authorization.

## 5. Authentication, session, and proxy

**CURRENT:** `src/lib/auth/dal.ts` is authoritative. `requireOperator()` verifies a live database session and operator. `requireWorkspaceBySlug(slug)` (pages and the `[workspace]` layout) and the API selectors below add the membership check for one workspace. `requireAuth()`, which resolved the workspace from `Session.activeWorkspaceId`, was removed in workspace-in-url Slice 4.

**CURRENT (Q-16, `docs/plans/workspace-in-url.md` Slices 1, 3 and 4):** `requireWorkspaceBySlug(slug)` (React `cache()`) resolves a page's workspace from the `[workspace]` route param through a membership lookup. An unknown or foreign slug calls `notFound()`. A member render records the workspace on the session as last-used. `resolveLastUsedWorkspace()` runs the current fallback chain (session → `operator.defaultWorkspaceId` → earliest membership) without writing. It serves only prefix-less URLs through the `src/app/[locale]/(legacy)/<section>/[[...rest]]/page.tsx` routes, which prefer a same-origin `/w/<slug>` Referer the operator is a member of (Slice 5 first tries the deep-linked entity's owner). `requireWorkspaceFromHeader`/`requireWorkspaceFromParam` select the workspace for API routes after a membership check and never write the session. `/api/workspaces/default` uses `requireOperator()`. `requireAuth()` has no caller and was removed in Slice 4.

**CURRENT:** Session ids are opaque random values stored in PostgreSQL. The cookie is HTTP-only, secure, same-site `lax`, path `/`, and expires after seven days. Logout deletes the database session and cookie. Password verification uses scrypt. Base env validation accepts `OPERATOR_PASSWORD_HASH` as preferred and `OPERATOR_PASSWORD` as a development convenience; if both exist, the hash wins.

**GAP:** Cookie presence in the proxy never proves identity or workspace membership. Any document or test that treats the proxy as authoritative is incorrect.

**GAP:** Active-workspace resolution does not authorize a different workspace id supplied to an administration handler. §4.3 records this target-workspace ownership gap.

**TARGET (Phase 2.1):** Preserve the two-tier design: fast optimistic redirect in `src/proxy.ts`, authoritative database validation in the DAL on every protected request. Add coverage for expired sessions, removed membership, workspace fallback, and switch authorization. Enforce the workspace-administration boundary in §4.3 and the safe login target in §3.4 while preserving valid deep links.

**TARGET (Phase 3):** Add `import "server-only"` guards to database, auth, config, and provider modules where applicable. This prevents accidental import into a Client Component; it does not replace request-time authorization.

### 5.1 Q-13 request-context and authorization order, revised by Q-16 — Q-16 implemented

**TARGET (R2.1b/c):** `WorkspaceRole` has exactly `OWNER` and `MEMBER`. A member may use normal content, DNS record operations, server power actions, create a new workspace, and list members. An owner additionally renames/deletes the workspace, adds/removes members, discovers/claims/removes provider bindings, and participates in binding transfer. The service layer rejects removal of the last owner or an operator's last workspace membership. Session fallback is deterministic. Mutations acquire locks in this order: workspace → operator → membership → provider binding.

Workspace creation trims the name and rejects an empty result. It produces a nonempty ASCII slug; a Cyrillic-only name uses a deterministic nonempty ASCII fallback. Slug candidates are `base`, `base-2`, and so on, with at most five candidates. Each candidate runs in a fresh top-level transaction that creates the workspace and caller's `OWNER` membership. Catch occurs outside the transaction callback: retry only the named `Workspace_slug_key` constraint, fail every non-slug error immediately, and return a typed conflict when the bound is exhausted. Tests must prove the fresh-transaction boundary, retry-only behavior, non-slug immediate failure, Cyrillic fallback, and five-candidate exhaustion.

**CURRENT (Q-16, Slices 3–4):** Every session-authenticated browser API method requires `X-Inspoter-Workspace`, including workspace list, create, administration, and switch. Login, logout, the operator-level `/api/workspaces/default`, public webhook ingest, the token-authenticated machine surfaces of NFR-SEC-001 (`/api/v1/**`, `/api/mcp`, `/api/server-metrics`, Discord webhooks), static assets, and direct Server Component reads are the only exceptions. The header is non-empty ASCII, at most 128 bytes, and carries the id of the tab's active workspace: the workspace of the `/w/<slug>` layout that rendered the tab (`WorkspaceProvider`). The browser issues two read-only GETs without custom headers, `GET /api/indicators/stream` and `GET /api/contacts/[id]/photo`. They carry the same id as `?workspace=` and pass the same checks.

The server processes a request in this exact order:

1. Validate the session and operator from the database; the session's last-used workspace plays no part.
2. Parse the expected-workspace header. Missing or malformed returns `400` with `WORKSPACE_CONTEXT_REQUIRED`.
3. Verify the operator's membership in the header's workspace (`@@unique([workspaceId, operatorId])`). An unknown id and a non-member id return the same `403` with `WORKSPACE_ACCESS_DENIED`. The request never writes the session.
4. Apply target-resource membership/role authorization.
5. Only then perform a business query, cache read, write, binding lookup, or provider/network call.

The header selects the request's workspace. It selects only among the operator's own memberships and is re-verified on every request, so it never grants authority. `POST /api/workspaces/switch` remains: the header names a current membership, the body names the destination, and the endpoint sets only the last-used workspace. The UI no longer calls it. A foreign or missing local id returns the same non-disclosing 404 before provider access.

**Transition (plan §4.3, complete):** Slice 1 added the ASCII/≤128 validation and the selector functions without wiring them into live paths. Slice 3 moved pages to `/w/<slug>` and switched `requireAuthWithWorkspaceHeader`/`requireAuthWithWorkspaceParam` to the selector in the same change. Slice 4 removed `WorkspaceContextStaleError` and its `409 WORKSPACE_CONTEXT_STALE` mapping, moved `GET /api/contacts/[id]/photo` to the `?workspace=` selector, and seeds the per-tab header id (`src/lib/client/active-workspace.ts`) from `WorkspaceProvider` in a layout effect (on commit).

### 5.2 Q-13 browser, cache, and cursor boundary — not implemented

**CURRENT (Q-16, Slices 3–4):** The keyed `WorkspaceBoundary` is the `src/app/[locale]/(dashboard)/w/[workspace]/layout.tsx` layout. Its provider subtree (`IndicatorStoreProvider`, `WorkspaceProvider`) carries `key={workspace.id}`, so a change of the `[workspace]` param remounts it and discards the previous workspace's client state. Each tab owns its boundary. Switching navigates the tab to `/w/<other>/<section>` instead of refreshing a session-wide workspace, and other tabs are unaffected. The Router Cache is keyed by URL, so `/w/a/...` and `/w/b/...` never share an RSC payload. Switcher links use `prefetch={false}` so that a prefetch never records another workspace as last-used. Mutations never retry automatically.

Workspace responses are private and non-cacheable: `Cache-Control: private, no-store, max-age=0`, with `Vary: Cookie, X-Inspoter-Workspace`. Do not use shared Next.js caches for workspace data. Any future cache key includes workspace id and authorization dimension. Every cursor is an opaque versioned envelope bound to workspace, normalized filter, and sort/order; malformed envelopes and replays under any mismatched binding are rejected before a database query.

Domains, DNS records, Servers, Bookmarks, Mail, Messages, Logs, Alerts, Settings, and tokens all obey this boundary. A stale in-flight response cannot repaint a newly selected workspace.

## 6. Public webhook architecture

### 6.1 Current ordered pipeline

**CURRENT:** The public token-authenticated Route Handler families are legacy `POST /api/webhooks/[type]` and channel-scoped `POST /api/webhooks/channels/[webhookId]/[token]`; neither requires a session. `/login` and its login Server Action are the separate public human-authentication surface. `src/lib/webhooks/pipeline.ts` processes legacy requests in this order:

1. Enforce declared and streamed body-size limits.
2. Parse JSON.
3. Parse Bearer authorization, hash the token, load `WebhookToken`, and reject missing, invalid, or revoked tokens.
4. Apply the process-local fixed-window rate limit by token id.
5. Resolve the type schema and validate the payload with Zod.
6. Check an optional token-scoped idempotency key.
7. Dispatch synchronously to the workspace-scoped Mail, Message, Log, or Alert service.
8. Insert the idempotency record after dispatch.
9. Return `201` for a new effect or `200` for a previously recorded key.

**CURRENT:** The endpoint returns structured errors for 401, 400, 413, and 429. It sets `Retry-After` for its own rate limit. A missing idempotency key intentionally permits duplicate effects under retry.

```mermaid
sequenceDiagram
    participant Sender as External sender
    participant Route as Webhook route CURRENT
    participant Pipe as Pipeline CURRENT
    participant DB as PostgreSQL CURRENT
    participant Service as Workspace service CURRENT
    Sender->>Route: POST /api/webhooks/[type]
    Route->>Pipe: request and type
    Pipe->>Pipe: size, parse
    Pipe->>DB: token hash lookup and revocation check
    Pipe->>Pipe: rate limit, type and Zod validation
    Pipe->>DB: idempotency lookup when key exists
    Pipe->>Service: dispatch
    Service->>DB: create content row
    Pipe->>DB: insert IdempotencyKey after effect
    Note over Pipe,DB: GAP: check, dispatch, record are not atomic
    Pipe-->>Sender: 201 new or 200 known replay
```

### 6.2 Idempotency invariant

**CURRENT:** Prisma enforces `@@unique([tokenId, key])` on `IdempotencyKey`.

**GAP:** The code performs check → dispatch → record outside a transaction. Concurrent requests with the same new key can both create effects before one idempotency insert loses the unique race. The losing insert error is swallowed, so uniqueness protects only the key table, not the side effect.

**TARGET (Phase 2.2):** Claim the token/key before dispatch and keep claim, content creation, and final target id under transaction semantics. A duplicate completed claim returns `200` with the stored id; a new claim returns `201` after commit. A failed transaction must not leave a successful-looking claim. Add concurrent same-key tests that prove exactly one effect, replay tests, no-key duplicate tests, and failure/rollback tests.

**CURRENT:** The rate limiter is a module-scope map. It resets on restart and is not shared across replicas.

**TARGET (Phase 2.2):** Keep the in-process limiter for the single-process deployment and test its exact limits. A shared limiter becomes necessary only if deployment topology changes.

### 6.3 Channel-scoped message webhooks — current source, runtime pending

Authenticated management routes call `requireAuthWithWorkspaceHeader`; all workspace members may manage webhooks, and foreign channel/webhook ids are mapped to non-disclosing `404`:

| Method and route                                 | Request                         | Success                                                               |
| ------------------------------------------------ | ------------------------------- | --------------------------------------------------------------------- |
| `GET /api/channels/[id]/webhooks`                | no body                         | `200` metadata array without secret/hash                              |
| `POST /api/channels/[id]/webhooks`               | strict `{ name }`, trimmed 1–80 | `201 { webhook, url }`; `url` is a relative tokenized path shown once |
| `DELETE /api/channels/[id]/webhooks/[webhookId]` | no body                         | `204`, including repeated revoke of the same existing webhook         |

Legacy `/api/webhook-tokens/**` service queries explicitly require `channelId: null`, so they cannot list or revoke channel credentials. Creation generates 24 random bytes encoded as 48 hex characters; persistence contains only SHA-256 and the 12-character prefix. The browser accepts only a single-leading-slash path, resolves it against `window.location.origin`, verifies same-origin, and keeps URL/cURL in component state until the dialog closes.

`src/lib/webhooks/channelPipeline.ts` enforces declared/streamed body limit → JSON parse → exact id+SHA-256 credential lookup → per-token rate limit → strict payload validation → optional idempotency-key validation → message create. Payload is `{ content: string, author?: string }`, with trimmed content 1–4000 and optional trimmed author 1–80; unknown keys such as `channelId` fail `400`, and absent author uses the configured webhook name. `Idempotency-Key`, when present, is 1–128 printable ASCII.

For keyed delivery, lookup, `Message(origin=WEBHOOK)` insert, and `IdempotencyKey` insert share one transaction. A `P2002` loser reads the winner after rollback and returns `200 { id }`; a new commit returns `201 { id }`. Invalid/revoked/cascade-deleted credentials return `401`; malformed JSON/schema/key `400`; oversized body `413`; throttle `429` with `Retry-After`. No-key retries remain at-least-once. Responses set `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Content-Type-Options: nosniff`.

Management responses pass through `jsonResponse`/`emptyResponse`, which add `Cache-Control: private, no-store` and workspace `Vary`; GET/POST additionally set `Referrer-Policy: no-referrer`. This is source-present and unit-asserted, but runtime revalidation remains pending. Application and proxy logs must never record route parameters; reverse-proxy path redaction is a deployment gate because application response headers cannot sanitize upstream access logs.

### 6.4 Discord-compatible webhooks

**CURRENT:** [`specs/discord-webhook-compatibility.md`](../specs/discord-webhook-compatibility.md) is the normative contract; this section records only the repository facts.

**Ingress.** `POST /api/discord/webhooks/{webhookId}/{token}` accepts a Discord Execute Webhook payload, `GET` on the same path returns a Discord webhook object, `POST …/slack` accepts the Slack incoming-webhook form, and `POST …/github` answers `404 { code: 10015 }`. The prefix is separate from `/api/webhooks/**` because Next.js rejects a second slug name (`[webhookId]`) beside `[type]` at the same dynamic level. The credential is the existing channel `WebhookToken` — no new model, no re-issue, and both routes authenticate through the same `authenticateChannelWebhook`. `src/proxy.ts` exempts the prefix from the session redirect, and reverse proxies must redact it from logs exactly as they redact `/api/webhooks/channels/*`.

`src/lib/webhooks/discordPipeline.ts` keeps the §3.2 fail-closed order: size → parse (JSON or `multipart/form-data` via `payload_json`) → auth → rate limit → Zod → idempotency → message create. Success is `204` by default and `200` with a Discord message object under `?wait=true`; errors carry Discord's `{ message, code, errors }` envelope (`50035`, `50006`, `40005`, `10015`, and `401: Unauthorized` for both an unknown id and a bad secret). Every rate-limited response, and every success, carries `X-RateLimit-*`; `429` adds `Retry-After`, `X-RateLimit-Scope` and a `retry_after` body. Identifiers leave as surrogate snowflakes (`src/lib/discord/snowflake.ts`): deterministic, time-ordered, and never accepted as input.

Two shared modules were extracted rather than copied: `src/lib/webhooks/body.ts` (the byte-capped body reader used by all three pipelines) and `src/lib/webhooks/channelMessage.ts` (the transactional keyed-insert shared with the native channel route). `checkRateLimit` now also returns `limit`/`remaining`/`resetAtMs`; existing callers ignore the additions.

**Storage.** Migration `20260803120000_discord_webhook_compatibility` adds `Message.embeds` (JSONB), `avatarUrl`, `tts`, and `flags`. All are nullable or defaulted, so the native route and every existing row are unaffected. `SUPPRESS_EMBEDS` (`1 << 2`) drops embeds before the insert. Embeds render as cards in `src/components/messages/message-embed.tsx`; only `http(s)` URLs become links or images.

**Egress.** The same migration adds `OutgoingWebhookFormat { INSPOT, DISCORD_EXECUTE, DISCORD_EVENTS }` (default `INSPOT`, so no existing subscription changes), `OutgoingWebhook.publicKey`, and `consecutiveFailures`. `DISCORD_EXECUTE` posts an Execute Webhook body with one event-derived embed and honours a `429`'s `retry_after` over the generic ladder. `DISCORD_EVENTS` posts Discord's `{ version, application_id, type, event }` envelope signed with Ed25519 over `timestamp + rawBody` (`X-Signature-Ed25519` / `X-Signature-Timestamp`), sends a `type: 0` PING at creation and on test, times out at 3 s, and retries on a 1 s → 5 m ladder. The Ed25519 private key rides in the existing AES-256-GCM payload as `WEBHOOK_ED25519_KEY`; the public half is shown to the operator. `WEBHOOK_AUTO_DISABLE_AFTER` (default 10) consecutive terminal failures flips `isActive` to false; a manual re-enable resets the counter. Backup carries `format`/`publicKey` and the new `Message` columns as optional fields, so pre-Discord archives still import.

### 6.5 Public OpenAPI and protected Swagger UI

**CURRENT:** `specs/openapi.json` is the repository artifact for OpenAPI 3.1.1. It declares `POST /api/webhooks/{type}`, `POST /api/webhooks/channels/{webhookId}/{token}`, `POST /api/server-metrics`, `POST /api/mcp`, the Discord operations of §6.4, and the Messages management family `/api/v1/messages/**` (§6.6). Internal dashboard APIs, Authentik OIDC, and webhook-management routes are outside its scope. Every ingress route derives the workspace from its credential and omits `X-Inspoter-Workspace`.

The localized `/settings/api-docs` page stays inside the authenticated dashboard layout. Its Server Component imports the JSON artifact and passes the object to a Client Swagger component; the client bundle does not import the specification directly. The application exposes no `/openapi.json`, `url`, or `configUrl` endpoint. Swagger receives `spec` with POST-only submission, disabled authorization persistence and query configuration, and no external validator.

The legacy operation uses HTTP Bearer authentication. The channel and Discord operations declare `security: []` because their credential is the required path `token`; the schema marks that parameter as sensitive and supplies no example or default. API descriptions and examples are English, while the surrounding page follows the dashboard locale. Channel webhook URLs remain secrets and must stay out of logs, storage, snapshots, screenshots, and CI artifacts.

`scripts/check-public-openapi.mjs` pins the path inventory and the methods allowed per path, confirms every declared ingest route file exports `POST`, and rejects workspace headers, external server URLs, and secret examples; `tests/unit/openapi/public-openapi.test.ts` carries the per-operation assertions, including the Discord payload limits and rate-limit headers. The full CI profile runs this gate before lint, type checking, database setup, tests, and build; the e2e-only profile remains unchanged.

### 6.6 Agent API — CURRENT (2026-08-23)

**CURRENT:** the same capability is published twice for a caller that holds an API token rather than a session: as MCP tools on `POST /api/mcp` (`src/lib/mcp/tools/*.ts`, 128 tools, seven of them the token-only assistant-configuration tools of slices C1 and C2: five reads and `agent_create` and `agent_update`) and as the REST family `/api/v1/**` (76 paths and 117 operations in `specs/openapi.json`). Seven sections are covered end to end — bookmarks, contacts, kanban, mail, messages, notes and services — plus read access to activity, alerts, domains, logs and servers. The three domains §7I.8 added for the agent runtime — notes, domains and activity — exist on the MCP surface only; `/api/v1/**` is written one route file per path and does not grow with the catalogue.

Both surfaces call the same `src/lib/services/*` functions the dashboard's own routes call, so behaviour cannot drift between them. Where a question has to be answered identically on both — the flat bookmark search, the flat kanban card search, the service list filter — the predicate lives in the service rather than in either adapter (`bookmarks.search()`, `kanban.searchCards()`, `services.filterOverview()`). Card writes fan out to the outgoing webhooks through the shared `src/lib/kanban/card-events.ts`, so a card moved by an agent raises the same events as one dragged in the interface.

Authorization lives in `src/lib/api/token-auth.ts` and mirrors the fail-closed order of `/api/mcp`: authenticate the bearer token, check the required scope (`403` when it is missing), apply the shared per-token rate limit (`429` with `Retry-After`), then serve. The workspace comes from the token only; `X-Inspoter-Workspace` plays no part, and `src/proxy.ts` exempts the `/api/v1/` prefix from the session-cookie redirect alongside `/api/mcp`, `/api/server-metrics`, and the webhook paths — a fifth NFR-SEC-001 exception. Responses use `{ error: { code, message } }` with plain `Cache-Control: no-store`, and each family maps its own domain errors in an `errors.ts` beside its routes.

**A token is neither an operator nor a workspace member.** Services that take an operator id for a membership check accept `null` from these surfaces and skip it — the token's own workspace scope is the authority (`requireWriteAccess` in `contacts.ts`, `contact-labels.ts`, `service-labels.ts`, `kanban-labels.ts`, `mail-labels.ts`, `mail-filter-rules.ts`, `mail-filter-runs.ts`). Where a row records its author the token's id and name stand in, so `McpToolContext` carries both: a kanban comment written by an agent is signed with the token's name and can be deleted only by that same token, and a message is stored with `MessageOrigin.AGENT` so the timeline labels it. Assigning a kanban card still needs a real member id, because that column is a foreign key.

Three classes of action are deliberately absent from both surfaces:

1. **Cascading deletes.** A kanban board or column, a bookmark category, a Messages category or channel, and a mail account each take content the agent never saw. Deleting a leaf — a card, checklist item, comment, bookmark, label, message, service or contact — is allowed. `tests/unit/mcp/scopes.test.ts` pins the absences by name, so adding such a tool has to fail there first.
2. **Mail credentials.** Creating, editing, deleting and testing an IMAP/SMTP account would put a password through an assistant's context. Accounts stay in `/settings/mail`; the agent gets reading, organizing, sending, filter rules and on-demand sync.
3. **Server power actions.** `servers:read` has no write counterpart.

Scopes are one read plus one write for mutable domains and read-only scopes for the four deliberately non-mutating domains (`src/lib/mcp/scopes.ts`, 20 in `MCP_SCOPES` and 22 token scopes with the token-only `agents:read` and `agents:write` of slices C1 and C2). Writes through the REST family are journalled in `Activity` under the token's id and name; MCP tool calls are not, matching every pre-existing tool, except `agent_create` and `agent_update`, which are journalled on both surfaces.

**CURRENT (FR-AGT-007, slices C1 and C2):** Two further groups of scopes and tools join the token surfaces and not the agent runtime. `src/lib/mcp/scopes.ts` gains `TOKEN_ONLY_SCOPES = ["agents:read", "agents:write"]` and `TOKEN_SCOPES = [...MCP_SCOPES, ...TOKEN_ONLY_SCOPES]`, **separate from** `MCP_SCOPES` and from `AGENT_SCOPES` (which spreads `MCP_SCOPES`, so a member added there would become an agent scope at once). Only the token's own places move to `TOKEN_SCOPES`: parsing and validation of a token's scopes, `authenticateApiToken`, `requireApiToken` and the permission picker. The five read tools of slice C1 (`agents_list`, `agent_get`, `mcp_servers_list`, `mcp_server_get`, `app_connections_list`) and the two write tools of slice C2 (`agent_create`, `agent_update`) are **token-only tools** built with `defineTokenOnlyTool` (type `TokenOnlyToolDefinition`, handler context `TokenToolContext` whose `scopes` is `readonly TokenScope[]`). They live in `TOKEN_ONLY_TOOLS` (`src/lib/mcp/tools/agent-config.ts`) and never enter `ALL_TOOLS`; `buildMcpServer` registers `selectTools(mcpScopes)` plus `selectTokenOnlyTools(scopes, { loopback })`, while the agent runtime, `findTool` and skills see `ALL_TOOLS` only. Token-only tools mirror the agent-only `apps:*` bindings (§7I.1, §7I.11) in the other direction: `apps:*` is published on neither token surface, `agents:*` on both and on no agent. They are also published on `/api/v1` (five more paths, 71 → 76: `/api/v1/agents`, `/api/v1/agents/{agentId}`, `/api/v1/mcp-servers`, `/api/v1/mcp-servers/{serverId}`, `/api/v1/app-connections`; C2 adds the operations `POST /api/v1/agents` and `PATCH /api/v1/agents/{agentId}` to existing paths, 115 → 117 operations), so AC-AGT-003 parity applies to them. Counts, all CURRENT after C2: 128 MCP tools, 22 token scopes and 76 paths (117 operations).

**CURRENT (FR-AGT-007, slice C2):** Configuration writes through a token **are journalled**, unlike every other MCP tool call: `agent_create` and `agent_update` (and the REST `POST` and `PATCH`) call one wrapper, `services/agent-config-token.ts`, which awaits `recordActivity` with `operatorId` = the token id, `details: { via: "token", surface, fields, scopesAdded, scopesRemoved }` and no instruction text; a refused write goes to Logs at `warn` and not to `Activity`. The flag `tokenPromptEditPending` (with `tokenPromptEditAt` and `tokenPromptEditTokenId`) lives in three additive `Agent` columns rather than in `Activity`, because the journal can lose a row. Delegation is bounded by `agents/delegation.ts` (PRD AC-AGT-017) and the write is atomic on `updatedAt`. SEC-C2 hardening (commit `5cee3dd`): the per-token cap of 20 agents is counted under a per-token advisory lock inside the transaction that creates the agent and its journal row, so parallel creates cannot pass it; a scheduled run re-checks, under a share lock, that its schedule and its agent are still active before the run is created; and the name of the executive-brief agent is reserved for the system (`AGENT_NAME_CONFLICT` for a token). Two deviations are recorded here and in PRD AC-AGT-019: (a) a bearer request without a session to `POST /api/agents/{id}/token-review` is redirected (307) to `/login` by the shared proxy and not answered with 401, and nothing is written; (b) the dashboard `PATCH /api/agents/{id}` accepts an optional `baseTokenPromptEditAt`, the date of the token edit the form showed: an omitted value never clears the flag, and a mismatch answers 409 with nothing written.

The OpenAPI document shares its auth, limit and error responses through `components.responses`, and `scripts/check-public-openapi.mjs` is the single place the path inventory is pinned — `tests/unit/openapi/public-openapi.test.ts` and `e2e/api-docs.spec.ts` read the spec instead of restating it.

## 7. Provider architecture

### 7.1 Current contracts and mode selection

**CURRENT:** Provider operations return exactly one of these `ProviderResult<T>` shapes:

| Label   | Shape                                                   | Current HTTP mapping                                    |
| ------- | ------------------------------------------------------- | ------------------------------------------------------- |
| CURRENT | `{ ok: true, data: T }`                                 | configured success status; `undefined` data becomes 204 |
| CURRENT | `{ ok: false, kind: "error", message: string }`         | 502                                                     |
| CURRENT | `{ ok: false, kind: "unsupported", operation: string }` | 501                                                     |

**CURRENT:** DNS factories return Cloudflare, Hetzner DNS, and GoDaddy providers. Server factory returns Hetzner Cloud. Providers are built exclusively from workspace `ProviderCredential` records (managed in the UI at `/settings/providers`, encrypted with `CREDENTIAL_ENCRYPTION_KEY`). There is no env-var or mock fallback: a workspace without credentials gets an empty provider list, and `/domains` / `/servers` render empty states.

**GAP:** Every real-mode operation currently returns `unsupported`; no upstream request exists. Credential presence therefore does not mean a working real integration.

**CURRENT / GAP:** DNS and server mocks make zero external requests. Their mutable module state resets at process restart and is shared across all workspaces, violating Q-13. Domains aggregation uses `Promise.allSettled`, so one provider failure does not remove healthy providers.

**GAP:** Mock mutations are ephemeral and not workspace-scoped. Q-13 rejects this shared mutable state. R2.1e replaces it with deterministic workspace-exclusive bindings generated from the canonical manifest.

### 7.2 Target provider modes and configuration

**TARGET (Phase 3):** Add a centralized `server-only` provider configuration module. Resolve each provider independently:

- Cloudflare DNS requires its complete credential.
- Hetzner Cloud requires its complete credential.
- Hetzner DNS requires its complete credential.
- GoDaddy requires both key and secret.
- An absent credential set yields an empty provider list and causes zero upstream calls.
- A complete configured set selects real mode.
- An incomplete set fails configuration explicitly; it does not silently choose mock.
- Invalid or revoked real credentials produce typed provider authentication failure and never fall back to mock.

**TARGET (Phase 3):** Keep provider credentials in the encrypted `ProviderCredential` store, managed only through the UI — never in environment variables. Never return decrypted credentials through APIs, render them, or log them.

### 7.3 Target HTTP boundary

**TARGET (Phase 3):** Add `src/lib/providers/http.ts`. This path is absent now. Keep it thin and provider-neutral. Inject `fetch`, timeout, sleeper, clock, and random source. Use `AbortSignal` for deadlines. Parse provider envelopes through typed decoders and return sanitized metadata only.

**TARGET (Phase 3):** Provider adapters own provider-specific URL construction, authentication headers, payloads, response envelopes, pagination, and DTO mapping. The HTTP boundary owns transport timeout, retry scheduling, `Retry-After` parsing, safe body limits, and redaction. Do not build a general external-service SDK.

### 7.4 Target result and HTTP mapping

| Label            | Target `ProviderResult` category | Route response                                                      |
| ---------------- | -------------------------------- | ------------------------------------------------------------------- |
| TARGET (Phase 3) | success                          | operation-specific 2xx                                              |
| TARGET (Phase 3) | `auth`                           | 502; provider-account authentication is not operator authentication |
| TARGET (Phase 3) | `rate_limit`                     | 429 plus sanitized `Retry-After`                                    |
| TARGET (Phase 3) | `not_found`                      | 404                                                                 |
| TARGET (Phase 3) | `validation`                     | 422                                                                 |
| TARGET (Phase 3) | `conflict`                       | 409                                                                 |
| TARGET (Phase 3) | `upstream` or malformed response | 502                                                                 |
| TARGET (Phase 3) | `timeout`                        | 504                                                                 |
| TARGET (Phase 3) | `unsupported`                    | 501                                                                 |

**TARGET (Phase 3):** Client responses expose a stable category and safe message, never upstream response bodies, credentials, authorization headers, or sensitive query values.

### 7.5 Target timeout and retry policy

**TARGET (Phase 3):** Retry only network failures and HTTP 408, 425, 429, and 5xx. Honor `Retry-After` in delta-seconds and HTTP-date forms. Use at most three total attempts with capped exponential backoff and jitter.

**TARGET (Phase 3):** Never retry authentication, authorization, validation, unsupported, not-found, or conflict results. Reads may retry. Mutations retry only when the provider operation and idempotency mechanism make replay safe.

**TARGET (Phase 3):** Do not retry DNS create, server reboot/restart, or any ambiguous commit without provider-supported idempotency or an explicit reconciliation/readback algorithm. After a successful mutation, reread provider state as required by AC-REAL. If transport fails after a possible commit, reconcile before deciding whether another mutation is safe.

### 7.6 Target observability, redaction, and tests

**TARGET (Phase 3):** Structured provider logs contain only `provider`, `operation`, result `category`, safe status, attempts, duration, timeout/retry flags, and sanitized request id. Redact credentials, authorization headers, sensitive query values, and upstream bodies before logging or returning an error.

**TARGET (Phase 3):** Inject test seams for fetch, time, sleep, and randomness. Required coverage:

- unit tests for timeout, retry eligibility, backoff cap/jitter, both `Retry-After` forms, typed parsing, and redaction;
- provider fixture contract tests for success and every supported error envelope;
- mutation readback/reconciliation tests for AC-REAL;
- invalid/revoked credential tests proving typed auth and no mock fallback;
- optional real-account smoke tests outside normal CI, with no secrets in artifacts.

### 7.7 Q-11 rollout

| Label              | Order | Provider       | Exit evidence                                                                                                                                     |
| ------------------ | ----- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| TARGET (Phase 3.1) | 1     | Cloudflare DNS | list zones/records; create/update/delete confirmed by reread; AC-REAL-CF-001…004                                                                  |
| TARGET (Phase 3.2) | 2     | Hetzner Cloud  | list/status; start/stop/restart confirmed by polling; AC-REAL-HC-001…004                                                                          |
| TARGET (Phase 3.3) | 3     | Hetzner DNS    | list zones/records; mutations confirmed by reread; AC-REAL-HD-001…004                                                                             |
| TARGET (Phase 3.4) | 4     | GoDaddy DNS    | list domains/records; mutations confirmed by reread; AC-REAL-GD-001…004 or evidenced account/API ineligibility plus dated explicit user exclusion |

**TARGET (Phase 3):** Credentials arrive incrementally through `.env`. Missing credentials alone do not exclude GoDaddy or satisfy its release gate.

### 7.8 Q-13 provider identity, claim, transfer, and lease — not implemented

A provider adapter must return a stable non-secret `accountKey` and stable remote resource id. Credential rotation preserves `accountKey`. Invalid/revoked credentials return typed auth failure without mock fallback. If the configured account identity changes, existing bindings block; neither display names nor account labels may auto-match, reassign, or claim resources.

Owner-only discovery performs provider I/O outside a database transaction and omits resources already assigned to another workspace. Claim repeats fresh discovery, then inserts by the global identity key with `ON CONFLICT`: the same workspace receives the existing local binding idempotently; a different workspace receives generic `409` without identity disclosure.

Provider mutations use a durable lease/reconciliation state machine:

1. Short transaction locks `(workspaceId, localBindingId)`, verifies role/context/version and `IDLE`, writes unique operation id, kind, credential-free canonical intent, start/expiry, and `RUNNING`, then commits.
2. Provider mutation and readback execute outside every database transaction.
3. A short compare-and-swap transaction clears operation fields and advances version after confirmed success. Ambiguous transport or readback moves to `RECONCILE_REQUIRED`.
4. An expired lease is never stolen. Reconciliation is read-only provider inspection. Any `RUNNING` or unresolved binding blocks mutation, transfer, removal, and workspace deletion.

Transfer requires owners of both workspaces, operates on local metadata only, and acquires locks in §5.1 order. Only a REAL binding can transfer. A MOCK binding is non-transferable because its `remoteId` embeds `workspaceId`; rejection occurs before provider access and makes zero provider calls. Removal is owner-only and deletes only the local idle binding. Workspace deletion follows the same rule. None of claim, transfer, removal, or workspace deletion deletes or mutates the upstream resource.

Provider-specific identity, capability, pagination, and reconciliation facts remain R3.1–R3.4 validation work. Q-13 does not invent an upstream capability before fixture and real-account evidence exists.

## 7A. Mail client architecture — CURRENT (Q-14, 2026-07-18)

The Q-14 mail client follows the provider playbook (§7): a narrow driver contract, a deterministic mock, a real adapter, and a factory that selects by mode. Unlike DNS/server providers, mail state is persisted locally (accounts/folders/messages/attachments, §4.1) and kept fresh by a sync engine.

### 7A.1 Transport driver (`src/lib/mail/`)

| File           | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts`     | `MailDriver` interface: `verify()`, `listFolders()`, `fetchMessages(path, {afterUid?, initialLimit?})`, `listUidsWithFlags(path, uids)` (flag down-sync + deletion detection), `setSeen`, `move`, `downloadAttachment(path, uid, partId)`, `send(msg)` (returns the raw RFC 822 message), `append(path, raw, flags)`, `close()`; DTO types `MailAddress`, `RemoteFolder`, `RemoteMessage`, `OutgoingMessage`.                                                                                           |
| `imap-smtp.ts` | `ImapSmtpMailDriver` — real driver on `imapflow` (IMAP, SPECIAL-USE detection with name-based fallback) + `mailparser` (MIME → text/html/attachments) + `nodemailer` (SMTP send and raw build for APPEND to Sent). Lazy connections; split timeouts (IMAP 30 s connect / 20 s greeting / 120 s socket, SMTP 20 / 20 / 60 — the SMTP socket budget has to cover a 25 MiB DATA upload); TLS-only (`SSL` = implicit TLS, `STARTTLS` = mandatory upgrade via `requireTLS`), no `rejectUnauthorized: false`. |
| `mock.ts`      | `MockMailDriver` — deterministic in-memory dataset per account id (INBOX with HTML bodies and attachments, Sent/Trash/Archive folders); mutations change the shared store; `send` writes to an exported outbox so unit/e2e tests can assert sends. Used for dev and the whole e2e suite — no real IMAP server is ever needed.                                                                                                                                                                           |
| `index.ts`     | `getMailDriver(account)` factory: decrypts the password via `src/lib/crypto/credentials.ts` (`MAIL_PASSWORD` member of the `CredentialData` union), returns the mock driver for `mode === "MOCK"`, and throws for WEBHOOK accounts (they have no transport).                                                                                                                                                                                                                                            |

`verify()` returns a `MailVerifyResult`: the joined `error` summary (now prefixed with the failing `host:port`) plus a per-transport `MailVerifyFailure` carrying the machine-readable transport code. The settings dialog uses that code to decide whether to add a localized "the port did not answer — it is probably blocked" hint above the technical line; a blocked outbound submission port is the one failure the raw text cannot explain on its own.

Transport failures reach the Logs page through `onTransportError(source, message, details)`, where `source` is `mail:imap` or `mail:smtp`. The two sides are deliberately asymmetric: IMAP reports from the ImapFlow `'error'` event channel, which would otherwise swallow the failure entirely, while SMTP has no such channel and reports from the `verify()`/`send()` catch blocks purely so an operator can see the attempt. Both SMTP call sites are user-initiated, so they cannot flood the table.

### 7A.2 Sync engine and scheduler #2

`src/lib/services/mail-sync.ts` — `syncAccount(accountId, workspaceId)`:

1. **Lease lock:** one atomic `updateMany` (`syncStatus != SYNCING OR lease expired` → `SYNCING` + 5-minute `syncLeaseExpiresAt`); `count === 0` means another sync is running → skip/409. Expired leases are reclaimed, never stolen mid-run.
2. **Folders:** `listFolders()` → upsert by `[accountId, path]`, delete vanished folders (cascade), position INBOX=0 → special-use → alphabetical.
3. **Per folder, sequentially:** UIDVALIDITY change → wipe + full resync; initial sync (`lastSeenUid == null`) imports the newest `MAIL_INITIAL_SYNC_LIMIT` messages; incremental sync fetches `afterUid: lastSeenUid`; upsert by `[folderId, uid]`; flag down-sync + server-deletion detection via `listUidsWithFlags` in chunks of 500 over the locally stored window.
4. **Finalize:** `IDLE`/`ERROR` + truncated `syncError`, `lastSyncAt`, `nextSyncAt = now + syncIntervalSeconds` (also on error — no hot-loop), driver `close()` in `finally`.

Flag **up-sync is not in the engine:** the PATCH/DELETE/move routes call the driver synchronously (server first, database second; a driver failure maps to 502 without touching local state). WEBHOOK items mutate the database only.

`src/lib/services/mail-scheduler.ts` is a copy of the `scheduler.ts` pattern (module-global guard + `tickInFlight`): tick every `MAIL_SYNC_TICK_MS` (30 s), pick due accounts by `[isActive, nextSyncAt]`, sync in chunks of 3 (IMAP syncs are heavier than HTTP checks). Registered next to the services scheduler in `src/instrumentation.ts`, so the single Node process now runs **two** in-process schedulers. Manual sync is `POST /api/mail/accounts/[id]/sync` (busy → 409 `SYNC_IN_PROGRESS`); account creation fire-and-forgets a first sync.

### 7A.3 API surface

The full family table is in §3.2. Contract highlights: all routes use `requireAuthWithWorkspaceHeader`; account mutations additionally require the workspace owner role (shared `requireWorkspaceOwner` in `src/lib/services/workspace-auth.ts`); `GET /api/mail` returns a list projection (snippet, no bodies) with keyset pagination and `accountId`/`folderId`/`unread=1` filters; `DELETE /api/mail/[id]` is trash-first (permanent only from TRASH); `POST /api/mail/send` enforces ≤50 recipients, ≤500 KB body, and the per-workspace rate limit (429); the attachment route streams from the database cache or lazily fetches from IMAP (413 over `MAIL_MAX_ATTACHMENT_BYTES`, 409 before first sync). Error mapping: `MailTransportError` → 502, `SyncInProgressError` → 409, `WorkspaceOwnerRequiredError` → 403, `EncryptionNotConfiguredError` → 503. Zod schemas live in `src/lib/validation/mail.ts`. `POST /api/webhooks/mail` is untouched; `mailService.create` resolves the webhook account + INBOX internally.

### 7A.4 Environment variables

All validated in `src/lib/config/env.ts` with defaults and documented in `.env.example`:

| Variable                    | Default           | Meaning                                           |
| --------------------------- | ----------------- | ------------------------------------------------- |
| `MAIL_SYNC_TICK_MS`         | 30000             | mail scheduler tick                               |
| `MAIL_INITIAL_SYNC_LIMIT`   | 200               | newest messages imported per folder on first sync |
| `MAIL_MAX_ATTACHMENT_BYTES` | 26214400 (25 MiB) | attachment download/cache cap → 413               |
| `MAIL_SEND_RATE_LIMIT`      | 30                | sends per workspace per window → 429              |
| `MAIL_SEND_RATE_WINDOW_MS`  | 3600000 (1 h)     | send rate-limit window                            |

`CREDENTIAL_ENCRYPTION_KEY` (already required for provider credentials) also encrypts mail passwords and is allowlisted in `scripts/test-env.mjs` for the test harness.

### 7A.5 Build and runtime configuration

- `next.config.ts` declares `serverExternalPackages: ["imapflow", "mailparser", "nodemailer"]` so Turbopack leaves the Node-native mail stack external (verified by `pnpm build`).
- `tsconfig.json` `target` was raised to **ES2020** for native `BigInt` literals/serialization (IMAP `uid`/`uidValidity`).
- `dompurify` is a client-side dependency for HTML body sanitization (§7A.6).

### 7A.6 Security posture

| Concern              | Disposition                                                                                                                                                                                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credentials at rest  | AES-256-GCM via `CREDENTIAL_ENCRYPTION_KEY` (same primitive as `ProviderCredential`); APIs return only `maskedHint`; blank-password-means-keep on edit; decrypted values never logged or rendered.                                                                                      |
| XSS from mail bodies | `bodyHtml` is rendered only through client-side `DOMPurify.sanitize` (style/form/input forbidden; links forced `target="_blank"` + `rel="noopener noreferrer"`); plain-text fallback otherwise. The unsanitized prototype pattern was explicitly not copied.                            |
| SSRF                 | Zod hostname validation (no schemes/paths), ports 1–65535, TLS-only modes, split driver timeouts. **Private-range IMAP/SMTP hosts are deliberately allowed** — self-hosted mail servers on private networks are a primary use case; trade-off accepted (PRD §3.4 Known Limitations #6). |
| Attachment delivery  | `Content-Disposition: attachment` with RFC 5987 filename; Content-Type allowlist with `application/octet-stream` fallback; size cap → 413.                                                                                                                                              |
| Send abuse           | Per-workspace in-memory fixed-window rate limit (pattern of `src/lib/webhooks/ratelimit.ts`, ADR-006 single-process caveat applies), ≤50 recipients, ≤500 KB body.                                                                                                                      |

### 7A.7 Known limitations (mirror of PRD §3.4)

Local-only `isAnswered` on reply (overwritten by the next flag down-sync); possible transient duplicate after move/trash until a `Message-ID`-based match is implemented (moved rows carry `uid: null` and are skipped by deletion detection); in-memory per-process send rate limit; plain-text compose without attachment forwarding; no OAuth; webhook-mailbox compose falls back to the first IMAP account.

## 7B. Workspace backup and restore — CURRENT (2026-07-20)

Per-workspace manual export/import: an owner seals selected sections of the active workspace into one encrypted `.inspot-backup` file and later restores it into any workspace on any deployment. Surface: `/settings/backup` (owner-only forms, member notice), `POST /api/backup/export` (JSON `{passphrase, sections}` → binary download `inspot-backup-<slug>-<timestamp>.inspot-backup`), `POST /api/backup/import` (multipart `{file, passphrase, mode: replace|merge}` → JSON summary `{mode, imported, skipped}`). Both routes use `requireAuthWithWorkspaceHeader` plus `requireWorkspaceOwner` (403), and 503 when `CREDENTIAL_ENCRYPTION_KEY` is not configured. New modules: `src/lib/backup/{format,serialization}.ts`, `src/lib/services/backup.ts`, `src/lib/validation/backup.ts`, `src/app/api/backup/{errors.ts,export,import}`, `src/components/backup/{api.ts,export-form.tsx,import-form.tsx}`.

### 7B.1 Archive binary container (format v1)

`src/lib/backup/format.ts` — fixed 53-byte header followed by ciphertext:

| Offset | Length | Field                                                                    |
| ------ | ------ | ------------------------------------------------------------------------ |
| 0–7    | 8      | Magic `INSPOTBK` (ASCII)                                                 |
| 8      | 1      | Format version byte (`1`)                                                |
| 9–24   | 16     | scrypt salt (random per archive)                                         |
| 25–36  | 12     | AES-GCM IV                                                               |
| 37–52  | 16     | AES-GCM auth tag                                                         |
| 53–…   | n      | Ciphertext = AES-256-GCM(key = scrypt(passphrase, salt, 32), gzip(JSON)) |

Open-side errors: bad magic or a file shorter than the header → `BackupInvalidFileError` (`BACKUP_INVALID_FILE`); version ≠ 1 → `BackupUnsupportedVersionError` (`BACKUP_UNSUPPORTED_VERSION`); any decipher/auth failure → `BackupPassphraseInvalidError` (`BACKUP_PASSPHRASE_INVALID_OR_CORRUPT`). A wrong passphrase and a tampered/truncated ciphertext are deliberately indistinguishable — AES-GCM authentication fails identically for both.

### 7B.2 Payload schema and serialization rules

`src/lib/backup/serialization.ts` — the sealed JSON is `{ manifest, data }`, validated with Zod (`backupPayloadSchema`, `schemaVersion` literal 1):

- **manifest:** `schemaVersion`, `exportedAt`, `appVersion` (from `package.json`), `workspace {id, name, slug, hiddenSections}`, `sections` (the exported subset), `counts` (per-model row counts).
- **data:** one optional record array per model; only the models of the selected sections are present. Per-model schemas mirror `prisma/schema.prisma` minus `workspaceId`/composite `*WorkspaceId` shadow columns (recomputed at import) and minus at-rest secret ciphertext.
- **Serialization:** `Date` → ISO-8601 string, `BigInt` (`uid`, `uidValidity`, `lastSeenUid`) → decimal string, `Bytes` (attachment content) → base64, `Json` columns pass through.

### 7B.3 Section → model mapping

| Section             | Models exported                                           |
| ------------------- | --------------------------------------------------------- |
| `bookmarks`         | `Category`, `Bookmark`                                    |
| `dashboards`        | `Dashboard`, `DashboardWidget`                            |
| `messages`          | `MessageCategory`, `Channel`, `Message`                   |
| `mail`              | `MailAccount`, `MailFolder`, `MailItem`, `MailAttachment` |
| `logs`              | `LogEntry`                                                |
| `alerts`            | `AlertCategory`, `Alert`                                  |
| `services`          | `Service`, `ServiceCheck`                                 |
| `webhooks`          | `WebhookToken`, `OutgoingWebhook`                         |
| `providers`         | `ProviderResourceBinding`, `ProviderCredential`           |
| `workspaceSettings` | none — lives in `manifest.workspace`, not `data`          |

### 7B.4 Inclusion/exclusion rationale

- **Excluded:** `Operator`, `WorkspaceMember`, `Session`, `ExternalIdentity` (identity/auth is deployment-local, never portable), `WebhookDelivery` (transient delivery attempts), `IdempotencyKey` (replay-protection state is meaningless after token ids change), and the `Workspace` row itself — import targets an existing workspace; only `hiddenSections` from the manifest is applied, and only in replace mode.
- **Secrets travel decrypted inside the sealed archive:** `MailAccount` passwords, `OutgoingWebhook` signing secrets, and `ProviderCredential` payloads are decrypted at export into `secretData` and re-encrypted with the **local** `CREDENTIAL_ENCRYPTION_KEY` at import. The archive passphrase is the sole in-transit protection, which is exactly what makes an archive portable across deployments with different encryption keys. A secret that fails to decrypt at export raises `BACKUP_SECRET_DECRYPT_FAILED` (500).

### 7B.5 Import semantics: id regeneration, deletion order, collision skips

`src/lib/services/backup.ts` runs the whole import in **one interactive transaction** (`db.$transaction(..., { timeout: BACKUP_IMPORT_TX_TIMEOUT_MS, maxWait: 10 s })`; export snapshots reads in a transaction with the same timeout):

- **Both modes regenerate every id** (`crypto.randomUUID()`) with in-memory FK remap maps, inserting in dependency tiers: self-referential `Category` (topological) → independent parents → children → `MailItem`/`Message` → `MailAttachment`. `createMany` is chunked by 500.
- **Replace deletes only the sections present in the archive**, children first (`MailAttachment`/`WebhookDelivery`/`IdempotencyKey` → `Message`/`MailItem`/`ServiceCheck`/`Bookmark`/`WebhookToken`/`Alert` → `Channel`/`MailFolder`/`Category` → category/account/service/webhook/provider parents), then applies `manifest.workspace.hiddenSections` to the target workspace.
- **Transient state is reset:** mail `syncStatus` → `IDLE`, `syncError`/`syncLeaseExpiresAt` → null, `nextSyncAt` → now; `Service.nextCheckAt` → now; `ProviderResourceBinding.operationState` → `IDLE` with all operation-lease fields nulled and `version` reset to 1.
- **`MailAccount.isDefault` is portable without merge conflicts:** archived rows carry the flag; inserts start unflagged, and the mapped archived default is promoted after the batch only when the target workspace has no existing default. A merge therefore preserves the target's explicit preference while a replace restores the archive's preference.
- **`Dashboard.isDefault` is dropped on import** (always inserted as `false`): the partial unique index allows one flagged board per workspace, so a merge into a workspace that already has a start dashboard would collide. The section still resolves a landing board by position; the operator re-pins their preference.
- **Collision rules:** `WebhookToken.tokenHash` is globally unique → colliding rows are skipped and counted in `skipped.webhookTokens`; `ProviderResourceBinding` global natural key `(provider, accountKey, resourceType, mode, remoteId)` → skip + `skipped.providerResourceBindings`; a same-name `AlertCategory` is reused in merge; a WEBHOOK-kind `MailAccount` in merge is remapped onto the workspace's existing system account (partial unique index allows only one) with folders reused by `path`. **The token/binding guards are global to the instance:** importing an archive while its source workspace still exists on the same instance skips those rows. This is intended — the disaster-recovery path (source workspace gone) imports them fully.
- A webhooks-only archive imported without the `messages` section nulls `WebhookToken.channelId` (the channel cannot be remapped), preserving the token as a legacy workspace-wide credential.

### 7B.6 Bounds, environment variables, error codes

v1 is **memory-bound**: the whole archive (and its parsed payload) is held in memory on both export and import. Validated in `src/lib/config/env.ts`, documented in `.env.example` and the README:

| Variable                      | Default             | Meaning                                           |
| ----------------------------- | ------------------- | ------------------------------------------------- |
| `BACKUP_MAX_IMPORT_BYTES`     | 536870912 (512 MiB) | max accepted import archive size → 413            |
| `BACKUP_IMPORT_TX_TIMEOUT_MS` | 300000 (5 min)      | interactive-transaction timeout for export/import |

Error mapping (`src/app/api/backup/errors.ts`): `BACKUP_INVALID_FILE` / `BACKUP_UNSUPPORTED_VERSION` / `BACKUP_PASSPHRASE_INVALID_OR_CORRUPT` → 400, `BACKUP_TOO_LARGE` → 413, `BACKUP_SECRET_DECRYPT_FAILED` → 500, `WorkspaceOwnerRequiredError` → 403, `EncryptionNotConfiguredError` → 503. The export response is `application/octet-stream` with RFC 6266/5987 `Content-Disposition` and `Cache-Control: private, no-store`.

**Future work (out of v1):** a streaming NDJSON payload (record-per-line inside the same sealed container) to lift the whole-archive-in-memory bound for very large workspaces; no scheduled/automatic backups — export is a manual owner action.

Tests: `tests/unit/backup/format.test.ts` (10 — container round-trip, tamper/truncation/magic/version rejects, payload schema) and `tests/unit/services/backup.test.ts` (29 on a real test database — AC-BCK-001..008).

## 7C. VPS Metrics Agent architecture — CURRENT (2026-07-24)

The VPS Metrics Agent system adds OS-level metrics collection to servers managed through the dashboard. A Dockerized Python agent runs on each monitored host and pushes metrics to a public dashboard endpoint every 60 seconds.

### 7C.1 Universal API tokens and per-ingest identity resolution (`src/lib/services/serverMetrics.ts`)

**CURRENT (2026-07-24):** The per-server `ServerAgentToken` state machine (UNBOUND→BOUND→REVOKED, one-active-bound-per-server) was removed by migration `20260724100000_universal_api_tokens`. Agents authenticate with **universal API tokens**: the existing workspace-level `WebhookToken` rows with `channelId: null` now authenticate both webhook ingestion (§6) and `POST /api/server-metrics`. A token is never bound to a server; server identity is resolved on every ingest from the reported IP addresses.

| Stage                    | Behavior                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Token lifecycle          | `src/lib/services/webhookTokens.ts`: list/create/revoke plus `rotate()` — transactionally revokes the old token and creates a new one with the same name; the new raw secret is shown once. Managed in Settings by any workspace member; there is no owner-only gate. Only the SHA-256 hash is stored.                                                   |
| Authentication           | `authenticateMetricsToken()` hashes the bearer secret and loads the `WebhookToken`. Missing/revoked/channel-scoped tokens → null (channel webhooks are a distinct, non-universal token kind). `lastUsedAt` refreshes best-effort.                                                                                                                        |
| Cheap path (claim match) | `processMetricsIngestion()` first matches reported global IPv4s against current `LocalServerAddress` enrollment claims in the token's workspace. Exactly one claimed server → steady-state ingestion: refresh address observations/claims and upsert `ServerMetricSnapshot` (latest-only, out-of-order `capturedAt` ignored) without provider discovery. |
| Provider match           | No claim match → discover provider servers (45s `AbortSignal` deadline) and match reported IPv4s against provider inventory. One match → create/link the PROVIDER-origin `LocalServer`, write address claims, upsert the snapshot — all in one Prisma `$transaction`.                                                                                    |
| Agent-only create        | No provider match → auto-create an AGENT-origin `LocalServer` with address claims. A NAT-only host reporting no global IPv4 reuses a prior AGENT-origin enrollment with the same hostname instead of creating a duplicate.                                                                                                                               |

Candidate selection is IPv4-only in v1. Multiple matching servers → `SERVER_MATCH_AMBIGUOUS` (409). A reported IPv4 already claimed by another server — including a concurrent enrollment losing the `local_server_address_one_current_ipv4_claim` race — → `ADDRESS_CONFLICT` (409). Provider outage → `PROVIDER_INVENTORY_UNAVAILABLE` (503). All failures before atomic commit produce zero database writes.

### 7C.2 Public ingestion endpoint (`src/app/api/server-metrics/route.ts`)

`POST /api/server-metrics` — public, no session auth. Pipeline:

1. Body size check (16 KiB) → 413
2. Bearer token authentication (universal API token) → 401
3. Rate limit keyed by `${tokenId}:${clientIp}` (fixed-window, 12 req/60s, configurable via `SERVER_METRICS_RATE_LIMIT` / `SERVER_METRICS_RATE_WINDOW_MS`; a shared universal token is throttled per source IP, not globally) → 429 + `Retry-After`
4. Payload validation (Zod + ipaddr.js for IP classification) → 400/422
5. Ingestion processing → 200 (existing) / 201 (first enrollment) / 409 (`SERVER_MATCH_AMBIGUOUS` / `ADDRESS_CONFLICT`) / 503 (provider unavailable)

The success body is `{ code, localServerId }` — there is no `tokenState` field. The Python agent switches to its steady-state loop on any 2xx response carrying `localServerId`. Proxy exemption in `src/proxy.ts`: exact pathname match `"/api/server-metrics"` only. Token management lives on the session-protected `/api/webhook-tokens/**` routes; the former `/api/server-metrics/tokens/**` routes no longer exist.

The payload may carry an optional `temperature: { cpuCelsius }` (agent v0.2.0+; absent when the host has no readable sensor). It is stored as nullable `cpuTemperatureCelsius` on `ServerMetricSnapshot` and `ServerMetricSample` (migration `20261212120000_server_metric_cpu_temperature`); a push without it overwrites the snapshot value with NULL, and the UI shows the temperature only when it is present.

### 7C.3 Provider reconciliation (`src/lib/services/servers.ts`)

`listServers()` now reconciles provider inventory with persistent `LocalServer` rows:

1. Query all providers for the workspace (paginated, Hetzner `per_page=50` with `next_page` following).
2. For each provider server: upsert `LocalServer` by `(workspaceId, providerCredentialId, providerRemoteId)`.
3. Mark servers absent from a successful complete listing as missing (`providerMissingAt`).
4. Compose discriminated union DTOs: `ProviderServerDto | AgentOnlyServerDto` with computed `MetricsState` — `not_configured` (no snapshot) | `live` (snapshot younger than 180 s) | `stale` (older). The former token-derived `waiting`/`revoked` states were removed with `ServerAgentToken`.
5. Per-provider error isolation: one failing provider does not remove servers from working providers.

BigInt fields (`memoryTotalBytes`, `uptimeSeconds`, etc.) are serialized as decimal strings in JSON responses.

**Capacity fields come from the provider, not from the agent** (`src/lib/providers/servers/hetzner.ts`). CPU, RAM, OS and disk on a server card describe the account's inventory; the metrics block underneath describes the machine. The disk field reads `primary_disk_size` — the disk the VM actually has — and falls back to `server_type.disk` only when the API omits it. The two are not interchangeable: a keep-disk rescale (CPU/RAM upgraded, disk left untouched so the type can still be downgraded) moves `server_type.disk` to the new plan while the VM keeps its original disk, and reading the plan's value then advertises capacity that does not exist. Observed 2026-07-25 on `inspot-store-core`: card 160 GB, host `sda 76.3G`, agent `df /` 66.3 / 74.8 GB.

### 7C.4 Metrics agent (`metrics-agent/`)

Python 3.12-slim Docker container, stdlib only (no pip). Collects from `/host/proc/stat` (CPU delta), `/host/proc/meminfo`, `/host/proc/loadavg`, `/host/proc/uptime`, `os.statvfs("/host/rootfs-probe")`, and hostname. Pushes via `urllib.request` with Bearer token every 60 seconds. Non-root, read-only filesystem, `cap_drop: ALL`.

Every push carries `User-Agent: inspoter-metrics-agent/<version>`. This is load-bearing, not cosmetic: urllib's default `Python-urllib/x.y` is a known bot signature, and a dashboard behind Cloudflare with Browser Integrity Check enabled answers it with **403, `error code: 1010`** before the request reaches the app. Because the agent logs only the status class (`4xx`), the failure is indistinguishable from an invalid token in its own logs — diagnose by replaying the payload with `curl` from the same host, where a `400 INVALID_PAYLOAD` proves the request arrived. Verified 2026-07-25 from a host pushing to a Cloudflare-fronted dashboard, over both IPv4 and IPv6.

Because the agent version is compiled into the published image, a fix like the one above only reaches hosts through a **published GitHub release** — `release-metrics-agent.yml` has no `workflow_dispatch` trigger, so re-running a deployment against the old `latest` changes nothing.

### 7C.5 Ordered deletion (`src/lib/services/credentials.ts`, `src/lib/services/workspaces.ts`)

Credential and workspace deletion now use ordered transactions to respect LocalServer FK constraints. Credential deletion detaches servers with an active agent (existing metric snapshot) — switching origin to AGENT and clearing the provider tuple — or deletes agent-less LocalServer rows. Workspace deletion removes LocalServer rows first, then the workspace.

### 7C.6 IP validation (`src/lib/validation/server-metrics.ts`)

Uses `ipaddr.js` (not regex) for IP parsing and classification. Exported `parseAndClassifyAddress()` returns family, scope, and `matchKey` (non-null only for global IPv4 — enrollment-eligible). Payload validation via Zod enforces strict invariants: `schemaVersion === 1`, max 16 unique IPs, `0 ≤ cpuUsagePercent ≤ 100`, `availableBytes ≤ totalBytes`, non-negative load/uptime, UTC `capturedAt` within 5 minutes of server time.

### 7C.7 Metric history and the server detail page (2026-07-31)

`GET /servers/[id]` renders one machine: everything its card states, plus charts of CPU (average and peak), load average, memory and swap, and disk over a chosen range. The page is an auth gate only — the view fetches through the API with the tab's active-workspace header, like the grid, so a stale tab never renders another workspace's machine from the session.

| Concern     | Decision                                                                                                                                                                                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write path  | `insertSample()` in `serverMetrics.ts`, inside the existing ingestion transaction, only where `applySnapshot()` accepted the payload. Out-of-order pushes change neither the snapshot nor the series.                                                                                                                                   |
| Aggregation | `src/lib/services/serverMetricsHistory.ts` buckets in PostgreSQL (`to_timestamp(floor(epoch/bucket)*bucket)`), casting every aggregate to `float8`. Five ranges — 24 h/48 h/5 d/7 d/30 d — each sized to 120–180 points, so a 30-day chart costs the browser no more than a 24-hour one. The window is closed at both ends.             |
| Reboots     | A bucket whose minimum uptime is below the previous bucket's: uptime only counts up, so a drop means the machine restarted. Rendered as vertical markers on the CPU chart.                                                                                                                                                              |
| Read routes | `GET /api/servers/local/[id]` and `GET /api/servers/local/[id]/metrics?range=…`, both workspace-scoped. Keyed by LocalServer id, since an agent-only server has no provider/remote id pair; the static `local` segment avoids a second dynamic sibling next to `[providerId]`. The metrics route 404s before querying a foreign server. |
| Retention   | `server-metrics-retention-scheduler.ts` — the fourth in-process scheduler, same guard/reentrancy pattern as the others, registered in `src/instrumentation.ts`. Deletes by `capturedAt` in batches (`SERVER_METRICS_RETENTION_BATCH`, at most 20 batches per tick) because one agent writes ~1440 rows a day.                           |
| Chart       | `src/components/ui/time-series-chart.tsx` — inline SVG, no charting dependency. Fixed viewBox stretched with `preserveAspectRatio="none"` plus `vector-effect="non-scaling-stroke"`; series colours are existing palette tokens, so dark mode needs no chart-specific work. Every series states min/avg/max/now as text.                |

| Env variable                       | Default | Purpose                    |
| ---------------------------------- | ------- | -------------------------- |
| `SERVER_METRICS_RETENTION_DAYS`    | 30      | history depth (0 disables) |
| `SERVER_METRICS_RETENTION_BATCH`   | 5000    | rows deleted per batch     |
| `SERVER_METRICS_RETENTION_TICK_MS` | 3600000 | retention sweep interval   |

### 7C.8 Deleting agent-only servers (2026-12-12)

`DELETE /api/servers/local/[id]` calls `deleteAgentServer(workspaceId, localServerId)` and answers `204`; an unknown id, or one from another workspace, is the same `404` (no existence leak); a provider-origin server is `409 SERVER_NOT_AGENT_ONLY`, because it is reconciled from the provider inventory and would only reappear. The delete is a single `deleteMany` filtered by id, workspace and `origin: "AGENT"`, so a concurrent origin change cannot slip through. `LocalServerAddress`, `ServerMetricSnapshot` and `ServerMetricSample` go with the row (`onDelete: Cascade`). The operation is recorded in the activity log with the server name as label (the row is gone by the time a label lookup would run). There is no tombstone: an agent that keeps pushing enrolls again as a new server on its next push (a NAT-only host by hostname, any other by its global IPv4), so the operator should stop the agent first. Soft references without a foreign key (dashboard widget `localServerIds`, kanban and calendar links) are not cleaned up; a widget whose selected servers were all deleted shows nothing rather than every server.

## 7D. Mail labels and filtering — CURRENT (Q-15, Phases 2–5)

### 7D.1 Persistence and workspace trust boundary

Labels are local Inspoter data. They never mutate Gmail labels, IMAP keywords,
or any remote mailbox state. `MailLabel` belongs directly to one workspace;
`MailFilterRule` belongs to one workspace and references exactly one account and
one target label in that workspace. `MailItemLabel` persists the many-to-many
message assignment instead of deriving it at list time or storing label ids in
JSON. This preserves manual assignments and historical rule results, supports
indexed label filtering, and keeps pagination deterministic after a rule is
edited, disabled, or deleted.

Every relation that crosses these models uses compound workspace-safe foreign
keys. `MailItemLabel` carries direct `workspaceId` plus message/label workspace
shadows; database checks require all three workspace values to agree. Foreign
label, rule, account, and message ids resolve through active-workspace queries
and return the existing non-disclosing 404 response without writes. List DTOs
contain bounded `{ id, name, color }` label metadata only; message bodies and
attachment bytes remain excluded.

Owners may create, rename, recolor, reorder, and delete label definitions and
may create or mutate filter rules. Owners and members may assign/remove existing
labels on messages and filter Mail by label. Limits are 100 labels per workspace
and 100 active rules per account; count-and-write operations execute under the
scoped transactional lock so concurrent requests cannot exceed either limit.

### 7D.2 Canonical matching and eligible messages

One pure TypeScript matcher serves webhook ingestion, IMAP import, and historical
application. Matching applies Unicode NFKC, surrounding-whitespace trim, and
locale-stable lowercase conversion. Sender uses exact comparison; subject uses
substring comparison; populated predicates combine with AND; at least one
predicate is required. PostgreSQL `ILIKE` is not a matcher substitute because
database and JavaScript collation behavior can diverge.

Rules target one account, one label, and incoming/imported messages whose folder
has `specialUse = INBOX`. Archive, Junk/Spam, Trash, Drafts, and Sent are
ineligible. Moving an existing message into INBOX does not trigger evaluation.
SMTP Sent-copy persistence stays outside this boundary.

### 7D.3 Shared persistence seam and advisory-lock protocol

Webhook creation and IMAP import call one shared message-persistence seam. Each
eligible persistence transaction and every mutation of a rule for the account
acquires the same PostgreSQL transaction-scoped advisory lock derived from the
account id. No remote IMAP I/O occurs while this lock is held.

After acquiring the lock, the transaction loads active rules in `(position, id)`
order, persists the message and attachment metadata, evaluates the snapshot, and
inserts assignments with conflict-safe writes against unique
`(mailItemId, labelId)`. Message state and all assignments commit atomically.
Webhook events emit only after commit. A mutation committed before the post-lock
snapshot affects the message; one committed after it does not.

### 7D.4 Historical-run and scheduler ownership

Phase 5 uses durable `MailFilterRun` rows with immutable rule/account/label and
criteria snapshots, inclusive cutoff and exclusive cursor tuples, processed and
matched counts, lease/attempt state, and one pending/running run per rule. Work
uses ascending `(createdAt, id)` keyset batches of at most 200 rows and commits
assignments, counts, and cursor atomically. `processed` counts eligible rows
inspected; `matched` counts predicate matches even when assignment already
exists. Five-minute leases may be renewed or taken over after expiry; three
consecutive worker failures produce `FAILED`; manual retry preserves committed
snapshot/progress and resets consecutive attempts.

`src/lib/services/mail-scheduler.ts` owns this bounded work alongside account
sync. One tick owns at most three runs, renews retained claim leases, and
processes one 200-row batch per run. Nonterminal claims remain in process for
the next tick; completed, failed, or lease-lost claims are removed. IMAP work
and run work share the existing reentrancy guard.
`src/instrumentation.ts` keeps its existing Mail scheduler registration; the
feature adds neither a third scheduler nor another interval. Label/rule
evaluation and pending-run claims are always active. Expired durable leases
recover on a later tick after restart. Live-message evaluation remains the only
path for messages created after the captured cutoff.

### 7D.5 UIDVALIDITY limitation

A UIDVALIDITY change currently deletes and recreates folder messages. Automatic
labels reapply when eligible INBOX messages are re-imported. Manual assignments
may be lost because the recreated row has a new local identity. Nullable or
non-unique `Message-ID` values must not be used to guess correspondence; this
remains an explicit limitation until a reliable reconciliation identity exists.

## 7E. Dashboards — CURRENT (2026-07-30)

Named widget boards inside a workspace, in the shape Homarr popularised: a
12-column grid of tiles that the operator drags and resizes. Boards are
workspace-shared like every other content entity — there is no per-operator
visibility flag — and one of them can be pinned as the workspace's start page.

### 7E.1 Grid engine — one definition of a legal layout

`src/lib/dashboards/grid.ts` is a dependency-free module of pure functions over
rectangles: `clampRect`, `rectsOverlap`, `hasOverlaps`, `findFreeSlot`,
`resolveCollisions` (push-down), `compactVertically`, and the two compositions
`moveWidget` / `resizeWidget`. It holds no React and no DOM.

Both sides of the wire depend on it. The client turns a pointer drag into a
proposed layout here and sends the result to `PATCH /api/dashboards/:id/layout`;
the service re-checks that payload with the same `hasOverlaps` before writing.
A move therefore cannot mean one thing in the browser and another in the
database, and the invariant is unit-testable without a renderer
(`tests/unit/dashboards/grid.test.ts`).

`resizeWidget`/`moveWidget` also clamp against the per-kind size envelope in
`src/lib/dashboards/widget-kinds.ts`, which the server re-applies in
`saveLayout` — a hand-crafted request cannot persist a tile at a size the UI
refuses to render.

The layout endpoint takes the dashboard's **whole** post-move layout, not just
the tile that was touched: one legal move can push several tiles, and non-overlap
can only be judged on the complete set.

**Own implementation, not `react-grid-layout`:** `@dnd-kit/*` was already a
dependency and supplies the drag; vertical packing is ~120 lines of pure
functions that are cheaper to test than a library whose RSC/React-19 posture
would have to be vetted.

### 7E.2 Widget data resolution and the client-safe payload boundary

`src/lib/services/dashboard-widget-data.ts` resolves the payload of every widget
on a board, reusing the existing section services (`services.list`, `alerts.list`,
`logs.list`, `mail.list`, `bookmarks.list`, `messages.listCategories`) plus three
narrow additions: `servers.listLocalServerMetrics()` (agent snapshots only — the
full `listServers()` composes provider inventory and may trigger a provider
fetch, far too much work for a tile that re-reads every minute),
`messages.listRecentMessages()` (newest messages across a set of channels, where
`listMessages()` is a single channel's keyset-paged timeline), and
`src/lib/services/dashboard-calendar.ts`.

A widget pointed at a target that has since been deleted resolves to an **empty**
tile, never to a wider one: the messages widget whose channel or category is gone
returns no rows rather than falling back to every channel of the workspace.

Failures are **per widget**: each resolution runs in its own `try/catch` and a
failed one becomes `{ error }`, rendered as an error card while the rest of the
board renders. Same isolation rule the provider sections already follow (§7.1,
`src/lib/services/domains.ts`).

**The payload shapes live in `src/lib/dashboards/widget-payloads.ts`, a module
with no imports.** This is a hard boundary, not a preference: the resolver
imports Prisma through those services, so a client widget that imported both a
payload _type_ and the `isWidgetError` _value_ from the resolver dragged the
database client into the browser graph and the production build failed with
`the chunking context (unknown) does not support external modules (request:
node:module)`. Every timestamp in those shapes is an ISO string, so a tile
receives an identical payload whether it arrived in the RSC payload or as JSON
from the polling endpoint.

`GET /api/dashboards/[id]/data` returns every widget's payload in one response,
keyed by widget id. The client polls it every 60 s and pauses while the tab is
hidden. One endpoint per board rather than per widget: a ten-tile board would
otherwise cost ten requests a minute for data that all comes from one workspace.
The route records no activity — journalling a timer-driven read would bury the
Activity page.

### 7E.3 Dashboard calendar aggregation

The dashboard Calendar widget predates and remains separate from the workspace
calendar described in §14. `dashboard-calendar.ts` buckets the days on which
selected operational records happened: alerts raised, service checks that
returned DOWN, mail received and operator actions. It does not query or mutate
`CalendarEvent` or `Reminder`; the dedicated `/calendar` surface owns those
entities.

Buckets could be computed in SQL with `date_trunc`, but no application code in
this repository uses raw SQL and a month of timestamps is small enough that the
trade is not worth a new pattern. A `take` cap of 2000 rows per source keeps a
pathological month (a flapping monitor writing a check a minute) out of memory;
when it trips, the payload's `truncated` list says so and the tile shows a note
instead of presenting partial counts as complete.

Domains are deliberately absent: a DNS zone
(`src/lib/providers/dns/types.ts`) carries no expiry date, so there is nothing
dated to plot.

### 7E.4 Outbound calls: the weather, RSS, and YouTube widgets

`src/lib/dashboards/weather.ts` is the outbound call of the weather widget: a
server-side `fetch` to `https://api.open-meteo.com/v1/forecast` (no API key, no
account) with a 5 s `AbortSignal.timeout`, results cached in-process for 10
minutes keyed by rounded coordinates and unit.

The endpoint is a constant and the only caller-controlled parts are two numbers
already range-checked by `weatherConfigSchema` (-90..90 / -180..180), so no
operator input reaches the URL as text — there is no SSRF surface. An operator
who wants zero third-party traffic simply does not add the widget. The e2e
suites exclude this widget for the same reason (`fixtures/test.ts` blocks
cross-origin browser requests, but a server-side fetch would still leave the
machine).

The `RSS` and `YOUTUBE` widgets are the other two widgets that leave the
machine, and unlike the weather widget they fetch an operator-supplied URL:

- **RSS** fetches the feed address the operator typed. Only `http` and `https`
  are accepted; each request has an 8 s timeout, a 2 MB body cap, and at most 3
  redirects, each re-checked. Link-local and cloud-metadata addresses are always
  blocked; private (LAN) addresses are allowed — a self-hosted n8n is a
  legitimate feed source — and are blocked only when
  `DASHBOARD_FEEDS_BLOCK_PRIVATE=1`. Only the parsed fields are returned to the
  browser (title, link, date, plain-text summary), never the raw response, and
  results are cached in-process for 15 minutes.
- **YOUTUBE** fetches the channel page on `www.youtube.com` to resolve a
  `@handle` or channel URL, then the channel's `feeds/videos.xml`, under the
  same limits and cache. Thumbnails are not proxied: the browser loads them
  directly from `i.ytimg.com`, which is why the widget has a `showThumbnails`
  switch.

### 7E.5 Landing page and section visibility

Dashboards is the first entry in `SECTION_NAV_ITEMS`
(`src/components/shell/nav-items.ts`), so it inherits the existing per-workspace
visibility toggle, the topbar breadcrumb, and the Help article wiring without
new plumbing. `/dashboards` itself is a router, not a screen: it forwards to the
start dashboard (or the first by position) and renders the create prompt only
when the workspace has none.

The post-login landing moved from `/bookmarks` to `/dashboards` in one place —
`POST_LOGIN_PATH` in `src/lib/auth/redirect.ts` (§3.4).

### 7E.6 Accessibility and interaction posture

- Drag and resize are available **only** in an explicit edit mode. In view mode
  tiles stay interactive (links, scrolling) and cannot be nudged by a stray
  press. `PointerSensor` uses the same 4 px activation distance as the Bookmarks
  board so an ordinary click on a tile menu never arms a drag.
- The resize grip is a real `<button>` (`src/components/ui/resize-handle.tsx`),
  so arrow keys resize a tile one cell at a time through the same
  `resizeWidget()` the pointer path uses. It lives under `src/components/ui/`
  because that is the only folder `scripts/check-native-controls.mjs` exempts,
  and a pointer-drag grip genuinely needs low-level pointer events.
- Below `sm` the grid collapses to one column in reading order and edit mode is
  unavailable. Placement is expressed as CSS custom properties consumed by an
  `sm:`-only rule: inline `grid-column`/`grid-row` would outrank any media query
  and keep desktop columns on a phone.
- The calendar grid is intentionally non-interactive — 31 clickable cells per
  tile would flood keyboard navigation, and a click-only cell would hide the
  counts from anyone without a pointer. The list below the grid carries the same
  information for everyone.

### 7E.7 Tests

`tests/unit/dashboards/{grid,weather,calendar}.test.ts` (engine, cache and
failure mapping, day bucketing), `tests/unit/validation/dashboards.test.ts`
(per-kind config schemas), `tests/unit/ui/dashboard-widgets.test.tsx` (all thirteen
tiles plus empty and error states), `tests/unit/ui/dashboard-widget-config.test.tsx`
(the selection-style settings forms), `tests/integration/services/dashboards.test.ts`
and `tests/integration/api/dashboards.test.ts` (CRUD, layout rejection, workspace
isolation), `e2e/dashboards.spec.ts` (create → add → configure → drag → resize →
reload → delete) and `e2e/dashboards-visual.spec.ts` (light/dark/phone with
attached screenshots).

## 7F. LLM provider and the mail AI features — CURRENT (2026-08-25)

`src/lib/llm/` is the transport layer: two drivers, a deterministic mock, and a
single audited entry point in `src/lib/services/llm.ts`. The first features
calling it are the three mail scenarios in §7F.6. Everything a future feature
needs is here; nothing about the boundary below changes when one is added.

### 7F.1 Contract and drivers (`src/lib/llm/`)

`contract.ts` mirrors `src/lib/providers/result.ts`: a driver never throws to
its caller, and every outcome is one of `{ ok: true, data }`,
`{ ok: false, kind: "error", category, message }`, or
`{ ok: false, kind: "unsupported", operation }`. The one addition over
`ProviderResult` is `category` — `auth`, `rate_limit`, `timeout`, `upstream`,
`invalid_response` — so a caller can tell a retryable failure from a permanent
one without matching on message text. `LlmProvider` has exactly two operations,
`complete()` and `embed()`.

`mock.ts` is the deterministic driver: no network, no mutable state, same input
→ same output (FNV-1a fingerprint over system + prompt, fixed 8-dimensional
embeddings). It is a hard requirement, not a convenience: a real model is
non-deterministic by construction, so the Playwright suite must never reach one.

`openai.ts` is the REAL driver for any OpenAI-compatible endpoint (Ollama,
vLLM, LM Studio, OpenRouter, DeepSeek, OpenAI) — `POST <baseUrl>/chat/completions` and
`POST <baseUrl>/embeddings`. It deliberately does **not** reuse
`src/lib/providers/http.ts`: that client retries three times, which is right for
a listing call and wrong for a model call, where every attempt costs tokens or a
GPU-minute and a timeout usually means the model is still generating. One
attempt, `AbortSignal.timeout(env.LLM_REQUEST_TIMEOUT_MS)` for the deadline,
`AbortSignal.any` when the caller supplies its own signal. Per §7.6: request
headers and bodies are never logged or returned, upstream bodies are truncated
to 200 characters, and the API key is scrubbed from every message that can reach
a `LogEntry` or the UI.

`anthropic.ts` is the REAL driver for any Anthropic-compatible endpoint —
z.ai/GLM (`https://api.z.ai/api/anthropic`) or Anthropic itself —
`POST <baseUrl>/v1/messages`. Three things differ from the OpenAI shape and
account for the whole file: `system` is a top-level field rather than a
message, the answer is a list of content blocks rather than one string, and
`max_tokens` is mandatory on every request (the driver defaults it to 1024).
Its error mapping is also not status-only: Anthropic reports authentication,
permission, rate-limit and overload conditions as HTTP 400 with a typed body, so
the body is read once and used both for the category and for the truncated
snippet. HTTP 529 (overloaded) maps to `rate_limit` rather than `upstream`,
because the only distinction a caller acts on is whether retrying later is worth
it. The Messages API has no embeddings endpoint, so `embed()` reports
`unsupported` without touching the network.

**Structured output.** `LlmCompletionRequest` carries two optional fields
beyond the prompt. `responseFormat: "json"` is a hint to the transport —
`openai.ts` sends `response_format: { type: "json_object" }`, `anthropic.ts`
prefills the assistant turn with an opening brace — and never a guarantee, since
OpenAI-compatible endpoints support it unevenly and the Messages API lacks it
entirely. Every JSON answer therefore passes through four defences, none of
which is trusted alone: the transport hint, a format contract repeated in the
system prompt, defensive extraction in `json.ts` (fenced block, then successive
opening braces against the last closing one, so a stray prefill brace or a short
preamble is skipped rather than swallowed), and a zod schema owned by the
feature. `json.ts` differs from the drivers on one point deliberately: its
failure message names the schema paths that did not match and **nothing** of
what the model wrote, because for a model the "upstream body" is a restatement
of the operator's own mail.

`mockAnswer` is a deterministic answer the MOCK driver returns verbatim and
every REAL driver ignores. It exists so e2e can assert feature-shaped output
without teaching `src/lib/llm` any domain types: the caller builds the answer
from the same message it builds the prompt from (see §7F.6), and a unit test
parses every mock answer with the schema the real answer is parsed with, so the
two cannot drift apart.

`registry.ts` resolves the driver from the workspace's LLM credential —
`OPENAI_COMPATIBLE` or `ANTHROPIC_COMPATIBLE`, listed in `LLM_PROVIDER_TYPES` —
exactly as `src/lib/providers/dns/index.ts` does, with no env fallback and no
default endpoint. Without such a credential it returns `null` and the whole
layer is off, the same "no provider → empty state, no error" behavior Domains
and Hosting already have. A workspace has one active model: the credential
flagged `isDefault` wins, and with no flag anywhere the oldest one does, which
is what the layer did before the flag existed. `MOCK` is checked before the
transport, so the deterministic driver is selected regardless of which endpoint
the credential names.

### 7F.2 Credential storage

Reuses the existing encrypted `ProviderCredential` model. The migration
`20260802120000_llm_provider` added `OPENAI_COMPATIBLE` and
`20260825120000_llm_anthropic_default_credential` added
`ANTHROPIC_COMPATIBLE` plus the one column below; no new table. Base URL, model name, API
key and the driver `mode` live inside the AES-256-GCM payload
(`CREDENTIAL_ENCRYPTION_KEY`), the key never leaves the database in plaintext,
and the only thing exposed outward is `maskedHint` (last four characters).
`mode` is `MOCK`/`REAL` in the credential payload for the same reason
`MailAccount.mode` exists: the settings dialog never sends it (a UI-created
credential is always REAL), while tests and e2e post `MOCK` explicitly.
Management is the ordinary `/settings/providers` path — `PROVIDER_REGISTRY`
gains an `LLM` category, `credentials.ts` computes the hint from `apiKey`, and
`upsertCredentialSchema` gains one discriminated-union member per transport.
The two LLM entries take the same three fields, so choosing a vendor is
choosing a transport and a base URL: DeepSeek and a local Ollama are
OpenAI-compatible, z.ai/GLM is Anthropic-compatible. The dialog needs no new
JSX for either — it renders from `PROVIDER_REGISTRY[provider].fields`.

`ProviderCredential.isDefault` marks the workspace's active credential for its
category; only `src/lib/llm` reads it today. Exclusivity is held by
`credentialsService.setDefaultCredential()` inside a transaction rather than by
a unique index, because the category (DNS/HOSTING/LLM) lives in
`PROVIDER_REGISTRY` and a column duplicating it would be a second source of
truth. Clearing the flag is a legal state — the registry falls back to
oldest-wins — and deleting the credential needs no cleanup, since the flag goes
with the row. The toggle is its own route, `PATCH /api/credentials/[id]/default`,
for the same reason `../auto-refresh` is: choosing which model answers must not
mean re-entering the API key.

### 7F.3 Audit and limits (`src/lib/services/llm.ts`)

The service is the only sanctioned entry point; feature code never calls a
driver directly, so neither the audit entry nor the limit can be bypassed by a
new caller. Every call that reached a model — successful or not — writes an
`Activity` row (`llm_complete` / `llm_embed`, `entityType: "llm_provider"`,
entity id = credential id) whose details carry the driver mode, the model that
actually answered, the total token count, and the failure category when there
was one. The token count is what explains a bill; the category is what explains
a gap. A workspace fixed-window limiter (`LLM_CALL_RATE_LIMIT`,
`LLM_CALL_RATE_WINDOW_MS`, default 60 calls per hour) is copied from
`checkSendRateLimit` in `mail-actions.ts` and shares its single-process
assumption; a refused call never reaches a model, so it is not journaled.

No queue, no Redis, no worker: §1 still holds. If an AI feature later needs
asynchronous work it follows the `MailFilterActionJob` + in-process scheduler
pattern, like every other background task here.

### 7F.4 Outbound calls

This is the **second** outbound destination in the application, after the
dashboard widgets' calls (§7E.4: Open-Meteo, feeds, YouTube) — and the first
one that leaves with workspace content in the request body. It is operator-configured: nothing
leaves the machine until someone adds the credential, and the recommended
deployment is a local model (`http://127.0.0.1:11434/v1` for Ollama), which
keeps that content on the host. A cloud endpoint is equally supported and equally
explicit — DeepSeek (`https://api.deepseek.com/v1`) and OpenAI over the
OpenAI-compatible transport, z.ai/GLM (`https://api.z.ai/api/anthropic`) and
Anthropic over the Anthropic-compatible one. The base URL is whatever the
operator typed, so the choice of who sees the data is theirs, made once, in the
UI.

With §7F.6 that choice stops being hypothetical: summarizing a message sends its
body — normalized, quoted history stripped, capped at
`MAX_PROMPT_BODY_CHARS` = 8000 characters — to whichever endpoint the credential
names. The cap is both a cost and a privacy bound, and the README states the
price plainly at the point of connecting a provider.

Unlike the weather widget the base URL is operator-supplied text, so it is an
SSRF surface by construction — a self-hosted operator can point the application
at any address reachable from the container. That is the intended capability
(the whole point is reaching a model on the LAN or on localhost), and it is the
same trade-off already accepted for mail servers in §7A.6.

### 7F.5 Tests

Unit: `tests/unit/llm/mock.test.ts` (determinism as a property, plus the
`mockAnswer` passthrough), `openai.test.ts` and `anthropic.test.ts` (status →
category mapping — including the typed HTTP 400 bodies and 529 — response
parsing, transport failure, deadline, the one-attempt rule, key redaction, the
JSON prefill, and `embed()` reporting `unsupported` without a request),
`json.test.ts` (extraction from fenced blocks and from prose, a stray prefill
brace, and the promise that a failure message never carries model output),
`registry.test.ts` (no credential → `null`, both transports, MOCK before
transport, `isDefault` beating oldest-wins and the oldest-wins fallback),
`tests/unit/services/llm.test.ts` (disabled layer, audit details, rate-limit
window and its per-workspace isolation), `tests/unit/mail/ai-prompts.test.ts`
(body hygiene, `bodyHtml` never read, and every mock answer parsed by the
schema its real counterpart uses), `tests/unit/validation/mail-ai.test.ts` (the
condition sanitizer), `tests/unit/ui/message-pane-ai.test.tsx`, and the two
credential-dialog cases in `tests/unit/ui/forms.test.tsx`.

Integration: `tests/integration/services/credentials.test.ts` (encrypted
round-trip for both LLM types, `setDefaultCredential` exclusivity per category),
`tests/integration/api/credentials-default.test.ts`,
`tests/integration/api/mail-ai.test.ts` (the three routes against a MOCK
credential: response shapes, 400/404, 501 with no credential, 429 at the window,
one audit row per call) and `tests/integration/services/mail-ai.test.ts`.

E2E: `e2e/mail-ai.spec.ts` seeds a `mode: "MOCK"` LLM credential through the
real API and drives all three features, plus an axe scan of the summary panel.
Its `baseUrl` points at the discard port, so a regression in driver selection
fails the suite instead of calling out.

### 7F.6 Mail AI features (`src/lib/services/mail-ai.ts`)

Three features, all request-scoped, all obeying the rule from
`specs/ai-integration.md`: **the model proposes, deterministic code executes.**

| #   | Feature                     | What the model produces                | What persists it                                         |
| --- | --------------------------- | -------------------------------------- | -------------------------------------------------------- |
| 1   | Summary in the reading pane | Summary, bullets, action items         | Nothing — the panel is view state                        |
| 2   | Reply draft                 | Body text for the composer             | The existing draft autosave, after the operator edits it |
| 3   | Filter-rule proposal        | A rule name, match mode and conditions | The operator submitting the ordinary rule form           |

`src/lib/mail/ai-prompts.ts` is a pure module holding the prompts, the body
hygiene and each feature's mock answer. It sits beside `src/lib/mail/mock.ts`
rather than under `src/lib/llm` because a prompt is domain knowledge about a
message while `src/lib/llm` is transport; putting it there would make the
transport layer depend on `MailDetailDto`. Only `bodyText` is ever read —
`bodyHtml` is a token tax, noise for the model, and one more injection surface.
Quoted history is cut, blank runs collapse, and the result is capped. Every
system prompt frames the body as untrusted data between explicit delimiters;
that is a mitigation, not a guarantee, and it holds because the only outputs a
model has here are text in a composer and conditions that still pass
`mailFilterConditionSchema` and a human.

The service writes nothing, and imports neither `mail-drafts.ts` nor
`mail-filter-rules.ts`. Scenario 2 fills the composer instead of creating a
draft for three reasons: `saveMailDraft` needs a `DRAFTS` folder that webhook
accounts do not have, an editable text the operator can close without a trace
matches "propose, then confirm" better than a row in IMAP someone has to go
delete, and it needs no new persistence code. Scenario 3 never proposes a label,
a folder or any identifier — the operator has to pick a label or the form will
not submit, which makes confirmation structural rather than a courtesy. Proposed
conditions are re-validated one at a time with the same schema that checks
hand-typed input; a rejected field/operator pair costs that one condition and
the count is shown, because dropping it silently would be exactly the hidden
model decision the spec rules out.

Routes are `POST /api/mail/[id]/ai/{summary,reply-draft,filter-rule}`. POST
rather than GET even though nothing is mutated: the call is not idempotent, it
costs tokens and it counts against the rate limit, while a GET is something the
browser and Next are entitled to prefetch. `src/lib/api/llm-result.ts` maps the
result to a stable code (`AI_UNAVAILABLE` 501, `AI_RATE_LIMIT` 429,
`AI_TIMEOUT` 504, `AI_AUTH` / `AI_UPSTREAM` / `AI_INVALID_RESPONSE` 502) rather
than to the driver message, which goes to the Logs page instead.

There are deliberately **no `/api/v1/**` twins and no MCP tools** for these.
Those surfaces exist so an external assistant can drive the product; handing an
LLM assistant a "call an LLM" tool is a loop with no operator in it, and the
whole contract here rests on the human being there. `llmService.complete` also
wants an `operatorId`, while token routes pass `null` — the audit row would come
out nameless.

Nothing here needs the `MailFilterActionJob` pattern: one model call for one
message, bounded by `LLM_REQUEST_TIMEOUT_MS`, with an operator watching a
spinner. A job would add a table and polling in exchange for a worse experience.
The client carries an `AbortController` instead, cancelled on unmount and when
another message is selected. The point where the job pattern does become
mandatory is a whole-folder summary, or a proposal built from many messages at
once.

### 7F.7 Authoring assistant for agents and skills (`src/lib/services/agents-ai.ts`)

The New/Edit agent and skill dialogs draft their own **Description** and
**Instructions**. A sparkle button sits beside each of those two labels; the
description button sends the name and the current description, the instructions
button sends those plus the current instructions. Nothing else is drafted:
access scopes, `Limit to tools` and the step/token/time ceilings stay the
operator's, because they are the safety envelope of §7I.6 and a model has no
business proposing its own permissions.

Structurally this is §7F.6 again — one `complete()` call, a pure prompt module,
a zod-checked answer — with one thing that is genuinely new and is the reason
this section exists. Mail's model output was **inert**: text in a composer,
conditions re-checked by `mailFilterConditionSchema`. Here the output lands in
`Agent.instructions`, which `src/lib/agents/prompt.ts` injects as **trusted**
system text and which drives real tool calls at run time. The boundary is the
operator reading the draft before pressing Create — the draft is form state
until then, nothing is saved, and the toast says "Check it before saving"
rather than "Done" for exactly that reason. In edit mode the button overwrites
a populated field with no undo; the brief carries the current text, so the
model rewrites rather than invents, and Cancel is the escape hatch.

`src/lib/agents/authoring-prompts.ts` is the pure module holding the prompts,
the brief hygiene and each combination's mock answer. It is named for authoring
rather than called `ai-prompts.ts` because `src/lib/agents/prompt.ts` next door
builds what a **run** says to the model, while this builds what the **dialog**
says while an agent is still being written. `buildDraftContext()` is the only
place the brief rule lives: drafting a description drops the instructions, so an
over-sending client gains nothing. The system prompt states the character budget
of the target field, not only `maxTokens`, because the two fail differently — a
model that runs into `max_tokens` returns truncated JSON, which
`parseJsonAnswer` turns into an `invalid_response` 502 rather than a shorter
draft. An answer inside 1.5× the field's cap is trimmed on a word boundary and
reported as `trimmed`; beyond that it is rejected. The trim is load-bearing, not
cosmetic: `agent-dialog.tsx` has no error slot for `description`, so an
over-long draft reaching the save call would fail with nothing visible.

The service imports no Prisma client at all — a stronger statement than
`mail-ai.ts`, which at least loads the message it summarizes. Nothing is read
and nothing is written.

One route, `POST /api/agents/ai/draft`, carries `kind` and `field` as body
enums. Mail has three routes because it has three DTOs with three consumers; all
four combinations here answer `{ text, model, trimmed }` and differ only in two
values the request already sends, so four files would be four copies of one
handler. POST, no `/api/v1` twin and no MCP tool, all for the reasons §7F.6
gives. `complete()` keys the rate limit on the bare workspace id, so drafting
shares the 60/hour `LLM_CALL_RATE_LIMIT` window with the Mail AI features —
correct, since both are operator-initiated rather than a run, but heavy drafting
will take Mail's AI offline for the hour.

## 7G. Contacts — CURRENT (2026-08-12)

A workspace address book (PRD §3.5a, FR-CNT-001..006) at `/contacts`, `/contacts/[id]` and `/contacts/duplicates`, plus the agent-facing `/api/v1/contacts/**` and seventeen MCP tools. Migrations `20260812120000_contacts` and `20260830150000_contact_bulk_create`.

### 7G.1 Data model

Six additive models; the five contact-content models follow the composite `[id, workspaceId]` foreign-key convention with a `workspace_consistency_check` constraint:

| Model                    | Role                                                                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Contact`                | Single-valued identity: structured and phonetic name, organization block, text `birthday` (year-less `--MM-DD` is legal), notes, `starred`, `photo`/`photoContentType` |
| `ContactField`           | One polymorphic table for every repeatable detail: `ContactFieldKind` ∈ EMAIL, PHONE, URL, IM, EVENT, RELATION, CUSTOM, plus `label`, `value`, `normalizedValue`       |
| `ContactAddress`         | Postal addresses — seven structural components plus the source's own `formatted` rendering                                                                             |
| `ContactLabel`           | Mirrors `MailLabel` (name, `normalizedName` unique per workspace, color, position)                                                                                     |
| `ContactLabelAssignment` | Mirrors `MailItemLabel`                                                                                                                                                |
| `ContactCreateRequest`   | Replay ledger for structured token/MCP creation: caller id, idempotency key, normalized request hash and ordered JSON result                                          |

**ADR-027 — one polymorphic detail table, one address table.** No two detail kinds need a column of their own, so six narrow tables would buy nothing and adding a kind would cost a migration. Addresses are the exception: seven components that must stay individually addressable for CSV export and for the detail view.

**Derived columns.** `displayName`, `sortKey` and `searchText` are computed on every write by `buildDisplayName`/`buildSortKey`/`buildSearchText` and never set by a caller. `sortKey` exists because PostgreSQL orders by the database collation; `searchText` is a lowercase token bag over names, organization, labels, notes and every field value plus its normalized form, so one `ILIKE` answers the search box — including a phone number typed without its formatting. Backup restores the parts and recomputes the derivations rather than trusting the archive.

### 7G.2 Format engine (`src/lib/contacts/**`)

Dependency-free by rule: no Prisma import, so every parser and serializer is unit-testable without a database and can never pull the client into a browser bundle. `ContactRecord` (`model.ts`) is the format-neutral shape every reader produces and every writer consumes; `src/lib/services/contacts.ts` is the only module that knows both it and the Prisma rows.

| Module               | Responsibility                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `text.ts`            | BOM detection, `TextDecoder` fallback chain (UTF-8 → windows-1251 → windows-1252), RFC 2425 unfolding, octet-aware folding, quoted-printable |
| `vcard/tokenizer.ts` | Lexer: folded and quoted-printable-continued lines, quoted parameter values, vCard 2.1 bare TYPE parameters, `group.NAME` prefixes           |
| `vcard/parse.ts`     | 2.1/3.0/4.0 from one code path; Apple/Google `itemN.X-ABLabel` groups; photos from `ENCODING=b` and from 4.0 data URIs                       |
| `vcard/serialize.ts` | 3.0 and 4.0; a label outside the shared vocabulary travels as an `X-ABLabel` group so its exact text survives a round-trip                   |
| `csv/rfc4180.ts`     | Minimal CSV reader/writer: quotes, embedded newlines, CRLF, UTF-8 BOM                                                                        |
| `csv/google.ts`      | Current Google layout plus the pre-2021 one (`Given Name`, `- Type`, `Group Membership`); the `:::` multi-value separator                    |
| `csv/outlook.ts`     | Outlook's fixed column set, both directions                                                                                                  |
| `ldif.ts`            | Thunderbird `mozillaAbPersonAlpha` and plain inetOrgPerson; `attr:: base64` values                                                           |
| `labels.ts`          | The label vocabulary shared by all four formats                                                                                              |
| `normalize.ts`       | Email/phone normalization, the derived columns, duplicate keys                                                                               |
| `merge.ts`           | Pure union of N records: the leading record's scalars win, everything else is appended                                                       |
| `formats.ts`         | Content sniffing (extension is never trusted) and the single parse/serialize entry point                                                     |

Duplicate keys are a normalized email, the last eight digits of a phone number, and the sort key of the display name. The phone rule is loose on purpose — the same number is written with and without its country code depending on the exporting device — and only ever feeds the merge screen, which asks before it acts.

### 7G.3 Surfaces

Session routes: `/api/contacts` (GET, POST), `/api/contacts/[id]` (GET, PATCH, DELETE), `/api/contacts/[id]/photo` (GET, POST, DELETE — ETag on the contact's `updatedAt`; only JPEG/PNG/GIF/WebP), `/api/contacts/bulk` (PATCH), `/api/contacts/import` (POST multipart), `/api/contacts/export` (GET attachment), `/api/contacts/duplicates`, `/api/contacts/merge`, `/api/contacts/suggest`, and `/api/contact-labels[/id]`. Error mapping lives in `src/app/api/contacts/errors.ts`.

Token routes: `/api/v1/contacts` (GET, POST), `/api/v1/contacts/bulk` (POST idempotent create, PATCH actions), `/api/v1/contacts/{contactId}` (GET, PATCH, DELETE), `/api/v1/contacts/{contactId}/photo` (GET, POST multipart, DELETE), and `/api/v1/contacts/labels` (GET, POST), under `contacts:read`/`contacts:write`. `src/lib/mcp/tools/contacts.ts` also publishes `contacts_create_many`, which accepts up to 500 JSON contacts, and `contact_photo_set`, which accepts base64 JPEG, PNG, GIF or WebP data.

**Write gate.** The service takes `operatorId: string | null`: a session caller passes the operator id and must be a workspace member; a token caller passes `null`, because the token itself is the workspace-scoped authority resolved by `src/lib/api/token-auth.ts` and there is no operator behind it.

**Import.** Chunked at 50 records per transaction so one large address book cannot hold a single transaction's locks for the whole run. The duplicate strategy (`skip` | `update` | `create`) is the operator's choice; `update` merges with the incoming record leading. Bounded by `CONTACTS_MAX_IMPORT_BYTES`, `CONTACTS_MAX_IMPORT_ROWS` and `CONTACTS_MAX_PHOTO_BYTES`.

**JSON bulk create.** `POST /api/v1/contacts/bulk` requires an `Idempotency-Key` and creates up to 500 contacts in one transaction. The transaction validates every label before writing and records the ordered result under `(workspaceId, callerId, key)`. A replay returns the original ids; the same key with different normalized input returns `409`. This path never performs duplicate matching, so contacts that share an email or phone remain separate records. `contacts_create` and `POST /api/v1/contacts` accept the same key optionally for backward-compatible single creates.

### 7G.4 UI

`/contacts` is server-rendered from the query string — filters and the page number live in the URL, so a filtered view is shareable and the back button behaves — and the client view holds only form state, ending every mutation in `router.refresh()`. Dialog bodies mount only while open, so their state resets without an effect copying props into state. Mail integration is two components living in `src/components/contacts/`: `recipient-autocomplete.tsx` (used by the composer's To/Cc/Bcc fields) and `add-to-contacts-button.tsx` (used by the reading pane).

Tests: `tests/unit/contacts/` — 95 across the four formats, their round-trips, the fixtures (Google vCard 3.0 and CSV, a Nokia 2.1 card with quoted-printable Cyrillic, an Outlook CSV, a Thunderbird LDIF) and the normalization/merge rules.

**Out of scope (v1):** a trash with delayed purge, auto-collected "other contacts", a contact-frequency signal, CardDAV synchronization, and photos in the CSV/LDIF exports.

## 7H. Browser-native WebMCP tools — CURRENT (2026-08-24)

**CURRENT:** WebMCP lets a page register tools directly with an AI agent running in the same browser tab (for example Claude in Chrome), with no server round trip of its own. This is distinct from both of the other agent-facing surfaces already in the codebase: §6.6's Agent API is called by an *external* client (Claude Code/Desktop, Cursor) that authenticates over the network with a bearer token against `POST /api/mcp` and `/api/v1/**`; `specs/ai-integration.md` covers the product calling *out* to an LLM provider through `src/lib/llm/`. WebMCP is neither — it is an in-browser agent calling tools *inside* the user's own already-authenticated tab, reusing the session's existing `fetch` calls and never touching `src/lib/mcp/`.

**Two API surfaces.** The W3C draft exposes the entry point as `document.modelContext` and marks `navigator.modelContext` deprecated, but the Chrome builds that implement the API today ship only the latter, and their `registerTool()` returns a registration handle carrying `unregister()` rather than the draft's Promise-plus-`AbortSignal`. Registering against one surface alone therefore fails silently in the field. `src/lib/web-mcp/support.ts` exports `getModelContexts()`, which collects every surface the browser exposes — `document` first, then `navigator`, deduplicated by object identity so a browser aliasing the two does not draw an `InvalidStateError` for a duplicate name — with `isWebMcpSupported()` as the boolean over it. `src/types/web-mcp.d.ts` declares both globals, the registration-handle union, and the `getTools`/`executeTool` members an agent uses to discover and invoke what the page registered.

**Registration.** `src/hooks/use-web-mcp-tool.ts` exports `useWebMcpTools(tools, enabled)`, which registers a whole array on every context and cleans up through both idioms: it aborts its `AbortController` and calls any returned `unregister()`. The array is the primary form because the rules of hooks forbid one hook call per tool once the count varies; `useWebMcpTool(tool, enabled)` remains as a thin single-tool wrapper over it. The effect is keyed on the joined tool *names*, not the objects, so a parent re-render producing fresh `execute` closures never re-registers while adding or removing a tool does; each registered `execute` re-reads its tool by name from a ref at call time, so it always dispatches to the latest closure and answers `isError` rather than throwing if the tool has gone away. A synchronous throw or a rejected registration on one surface never prevents the others.

**Tool definition.** `src/lib/web-mcp/define-tool.ts` (`defineWebMcpTool()`) turns a zod schema, a required human-readable `title` and a handler into a tool object, converting the schema to JSON Schema with `z.toJSONSchema()` under `io: "input"` — the schema describes what a caller sends, so a field carrying `.default()` is advertised as optional with its default as a hint, where the "output" default would list it as required and oblige a strict client to send a value the schema itself supplies. Because the advertised schema is advisory only — nothing in the browser enforces it — the wrapper re-validates input with `safeParse` before the handler runs. `execute` never throws or rejects: it resolves to the MCP result shape `{ content: [{ type: "text", text }], isError? }`, so a handler returns plain data on success and signals failure by throwing, which the wrapper reports in-band as `isError: true` for the agent to read and self-correct against. `readOnly`/`untrustedOutput` become the `readOnlyHint`/`untrustedContentHint` annotations, and a development-only budget check warns about a name over 30 characters, a description over 500, or a parameter whose description is missing or over 150.

**One catalog, twelve domains, 98 tools — all page-independent.** Each domain keeps a `create<Domain>Tools(deps): WebMcpTool[]` factory in `src/components/<domain>/web-mcp-tools.ts`, beside that feature's `api.ts` and following the same one-file-per-feature convention. The `deps` interface is the domain's injected client-api callables, so a factory builds and unit-tests without React or `fetch`. `src/components/shell/web-mcp-global-tools.tsx` — a `"use client"` component rendering `null` — composes all twelve and hands them to a single `useWebMcpTools()` call; it is mounted from `(dashboard)/layout.tsx` inside `RouteProgressProvider` but *outside* the `{children}` slot, the only part of that layout that swaps on navigation, so the whole catalog survives client-side route changes and is callable from any dashboard route.

| Domain    | Tools | Entry point (ids come from here)               | Factory                                     |
| --------- | ----- | ---------------------------------------------- | ------------------------------------------- |
| Notes    | 6     | `note_search`, `note_folders_list`             | `src/components/notes/web-mcp-tools.ts`        |
| Mail     | 14    | `mail_search`, `mail_accounts_list`            | `src/components/mail/web-mcp-tools.ts`         |
| Contacts | 13    | `contacts_list`                                | `src/components/contacts/web-mcp-tools.ts`     |
| Messages | 12    | `message_categories_list`                      | `src/components/messages/web-mcp-tools.ts`     |
| Logs     | 1     | `logs_search`                                  | `src/components/logs/web-mcp-tools.ts`         |
| Activity | 1     | `activity_search`                              | `src/components/activity/web-mcp-tools.ts`     |
| Services | 13    | `services_list`                                | `src/components/services/web-mcp-tools.ts`     |
| Servers  | 4     | `servers_list`                                 | `src/components/servers/web-mcp-tools.ts`      |
| Bookmarks | 9     | `bookmarks_search`, `bookmark_categories_list` | `src/components/bookmarks/web-mcp-tools.ts` |
| Domains  | 5     | `domains_list`                                 | `src/components/domains/web-mcp-tools.ts`      |
| Kanban   | 16    | `kanban_boards_list`, `kanban_cards_search`    | `src/components/kanban/web-mcp-tools.ts`       |
| Alerts   | 4     | `alerts_search`                                | `src/components/alerts/web-mcp-tools.ts`       |

**Shared design rules, borrowed from the server-side catalog.** The tool names deliberately match `src/lib/mcp/tools/*.ts` where the same capability exists on both sides; the two registries stay entirely separate, and matching names keep them legible read together. Four rules hold across all twelve domains:

1. **No free text where an id is required.** A mutation takes ids, and every id parameter's `.describe()` names the tool the id comes from. Nothing is inferred from "the only provider" or from what happens to be on screen.
2. **One search/list entry point per domain, returning flat rows.** Each row pairs an id with the human-readable name beside it — `message_categories_list` emits one row per channel carrying `categoryId`, `categoryName`, `channelId` and `channelName` — so a search result chains straight into a mutation with no second lookup. The dashboard keeps its tree; the agent gets the flattening.
3. **Bounded, projected output.** A result aims to stay near ~1500 characters, so lists are capped and long text trimmed (alerts return at most 25 rows with messages cut at 160 characters; `note_search` returns id, title, excerpt and folder rather than note bodies).
4. **Read-then-merge where the underlying call replaces.** `note_update`, `service_update` and `contacts_update` read the current record and merge the supplied fields over it, because the client calls behind them are full-replace; notes additionally needs the row's `version` for optimistic concurrency, which an agent never supplies.

**Two routes were added to make a domain reachable.** Bookmarks are rendered by a server component and had no client read method, so `src/app/api/bookmarks/route.ts` and `src/app/api/categories/route.ts` — both previously POST-only — gained `GET` handlers over `bookmarksService.search()` and `bookmarksService.list()`, the same service functions `/api/v1/bookmarks` and the server-side `bookmarks_search` tool call, and `src/components/bookmarks/api.ts` gained `bookmarksApi.search` and `categoriesApi.list`. No other route changed.

**Deliberately off the tool surface.** These are a security posture, not an oversight:

- **Anything carrying a plaintext password or raw credential.** Mail-account create/update/test, workspace `addMember`, and the provider credential writes `credentialsApi.create`/`update` would all put a secret through an assistant's context.
- **Webhook token issue/rotate and channel-webhook creation.** The create response carries the full ingest URL with the secret inside it, shown once, so an agent that called it would carry the secret in its transcript. `channel_webhooks_list`, which returns only a token prefix, *is* exposed.
- **Backup export/import.** It takes a passphrase, and `mode: "replace"` wipes every section.
- **`workspacesApi.switchTo`.** It silently re-targets the workspace header every other tool depends on. (CURRENT: since plan Slice 3 the UI no longer calls it and `POST /api/workspaces/switch` only sets the last-used workspace.)
- **Anything taking a `File`/`Blob`** — contact import/export, browser photo upload and mail attachment download — since a WebMCP tool cannot supply one. The server-side MCP surface separately supports contact photos as base64 through `contact_photo_set`.
- **The three mail AI endpoints** (§7F.6), which spend model tokens.

**Known limitations.**

- There is no `alerts_get`: `/api/alerts/[id]` exposes only `PATCH` and `DELETE`, so a read by id would have to be faked from a list call. `alerts_search` returns the whole alert row instead.
- `bookmarks_get` resolves its id over one wide page of the flat list (`limit: 500`), because there is no by-id bookmark read route.
- `message_category_create` and `message_channel_create` are *not* get-or-create, unlike their server-side namesakes: the client routes call `db.create` directly, so a repeat produces a duplicate. Both tool descriptions say so and point at `message_categories_list`.
- DNS record mutations write straight through to the live provider API — the `ProviderSnapshot` cache is display-only and never the target of a mutation — and the application has no undo.

**Page-scoped tools were retired.** v1.21's four tools read live page state and existed only while their page was mounted. All four are gone, together with their registrations in `kanban-board-view.tsx`, `alerts-view.tsx` and `server-detail-view.tsx`; `kanban_card_move`, `kanban_card_create`, `alerts_set_category` and `server_power_action` cover the same capability from the global catalog, taking explicit ids instead of reading the board's optimistic column order, the alerts table's reload token or the open server's identity. The purely additive `data-alert-id={alert.id}` attribute on each alerts `<TableRow>` is kept, so a page-reading agent can still correlate a visible row with the id `alerts_set_category` wants.

**Out of scope (not implemented):** the declarative `toolname`/`tooldescription` HTML form attributes; `exposedTo` cross-origin tool sharing; the `toolchange` event; and `getTools()`/`executeTool()` as *callers* — the page registers tools and never consumes another document's, so those members are declared in the ambient types for the agent's use but never invoked here. Also absent: any per-tool enablement or consent gate beyond the browser's own, cascading deletes of a kanban board or column, and the settings sections as a whole (workspaces, members, providers, backups, webhook tokens).

**Verification.** `tests/unit/web-mcp/global-tools.test.ts` builds the whole catalog from the twelve factories with stub deps and pins the contract that a single registry has to satisfy: the tool count (98, bumped deliberately so gaining or losing a tool is a reviewed change), no duplicate name across domains — `registerTool()` throws `InvalidStateError` for the second registration of a name, which would silently cost an agent a whole tool — a non-empty title on every tool, names within 30 characters, descriptions within 1–500, and a description of at most 150 characters on every advertised parameter. Beside it sit the surface and definition tests (`tests/unit/web-mcp/{support,define-tool}.test.ts`), the hook test (`tests/unit/hooks/use-web-mcp-tool.test.tsx`), a per-domain factory suite (`tests/unit/<domain>/web-mcp-tools.test.ts`, twelve of them), route tests for the two new `GET` handlers (`tests/unit/api/bookmarks-categories-get.test.ts`), and `e2e/web-mcp.spec.ts`, which fakes each surface through `page.addInitScript` rather than depending on a flag-gated browser build. Because no CI browser implements WebMCP natively, registration against a real agent remains a manual check.

No Prisma migration, no new environment variable, no new authentication path, and no change to `src/lib/mcp/` or `POST /api/mcp`.

## 7I. AI Assistant — agents, skills, scheduled runs — CURRENT (2026-08-25)

The fourth AI layer, and the first one that acts on its own. §7F is the app
calling a model, §6.6 is an external client calling the app, §7H is a browser
agent calling the page. This is the app calling a model *and* its own tools, on
a schedule, with the result stored as an ordinary reviewable row.

### 7I.1 What an agent and a skill are

An **Agent** is an operator-authored system prompt plus a subset of the MCP
scopes of §6.6, plus three ceilings (steps, tokens, seconds). Nothing else: it
holds no credential, no endpoint and no model name — the workspace's default
`ProviderCredential` decides which model answers, exactly as it does for the
Mail AI features.

**(planned, FR-AGT-004..006)** An agent may also carry the agent-only scopes
`apps:read` and `apps:write` — they are not members of `MCP_SCOPES` — and two
lists of target ids, `appConnectionIds` and `mcpServerIds`. No scope and an empty
list are the defaults, and an empty list selects nothing. The agent still holds
no credential: the secret of a connection stays with the connection (§7I.11).

**CURRENT (FR-AGT-007):** An agent can never hold `agents:read` or `agents:write`: they are not members of `MCP_SCOPES` or `AGENT_SCOPES`, so the scope schema rejects them (400) and a run's snapshot drops them. The configuration tools are therefore absent from the agent's toolset (§6.6).

A **Skill** is a named, reusable prompt fragment with an optional narrowing of
the toolset. It **never grants privilege**. The effective toolset is
`selectTools(agent.scopes)` and then, only when at least one attached skill
declares `toolNames`, the intersection with the union of those names. A skill
that could widen the toolset would make the agent's Access tab a lie. Skills are
many-to-many with agents through `AgentSkill`, whose `position` is the order the
bodies enter the prompt.

The name borrows the vocabulary of the repo-root `skills/inspoter/SKILL.md` and
nothing else: that file is an external Claude skill describing Inspoter's API,
this is a database row with no filesystem counterpart.

Both dialogs can draft their Description and Instructions with the connected
model (§7F.7). That is authoring help only — it never touches the scopes, the
tool narrowing or the ceilings, and what it writes is trusted system text only
once the operator has read it and pressed Create.

### 7I.2 Tool calling in the LLM contract (`src/lib/llm/`)

`LlmProvider` gains a required third method beside `complete()` and `embed()`:

```ts
chat(request: LlmChatRequest): Promise<LlmResult<LlmChatCompletion>>
```

with `messages: LlmMessage[]` (`user` | `assistant` + `toolCalls` | `tool`),
`tools: LlmToolDefinition[]` (name, description, JSON Schema), and a
`stopReason` of `stop | tool_calls | max_tokens | other`. `LlmToolCall.arguments`
is deliberately the **raw JSON text**: a model can emit invalid JSON, and the
runtime has to be able to hand that back as a tool error rather than have the
driver throw mid-conversation.

- `openai.ts` maps 1:1 onto the wire (`tool_calls`, `role: "tool"`,
  `tool_choice: "auto"`). `finish_reason` decides the stop reason, except that
  any tool call present wins — Ollama answers `stop` alongside `tool_calls`.
- `anthropic.ts` regroups: the Messages API has no `tool` role, so a tool answer
  is a `tool_result` block inside a **user** turn, and a run of them must arrive
  as one turn. That regrouping is the only place the two wire formats genuinely
  diverge. No JSON prefill in chat mode — prefill and tool use conflict.
- `mock.ts` replays a script the domain supplies (`mockTurns`), choosing the turn
  by counting the assistant turns already in the transcript. That makes it a
  pure function of the input: no instance state, identical across processes and
  reruns, which is what lets `e2e/agents.spec.ts` assert a real step timeline.
  Past the end of the script it repeats the last turn without tool calls, so a
  mock run always terminates.

`src/lib/services/llm.ts` gains `chat()` with the `llm_chat` Activity action.
Its rate limiter is now keyed rather than fixed: interactive calls count against
`workspaceId` and `LLM_CALL_RATE_LIMIT` (60/hour), agent calls against
`agent:${workspaceId}` and `LLM_AGENT_CALL_RATE_LIMIT` (600/hour). One run is
one model call per step, so a shared counter would make a handful of scheduled
runs an outage of the Mail AI features.

### 7I.3 Exposing the tool catalogue (`src/lib/mcp/`, `src/lib/agents/tools.ts`)

`defineTool` used to capture `title`, `description`, `inputSchema` and the
handler inside the closure of `register`. They are now published on
`McpToolDefinition` alongside a hoisted `invoke(args, ctx)`, and `register`
passes exactly that callback with the same annotations — `/api/mcp` output is
unchanged, which `tests/unit/mcp/server.test.ts` proves by still passing
untouched. `server.ts` adds `findTool(name)`.

`src/lib/agents/tools.ts` adapts that catalogue for a model: `buildAgentToolset`
converts each zod schema with `z.toJSONSchema(schema, { io: "input" })` (memoised
per name; `io: "input"` for the same reason as §7H — a `.default()` field must
not be advertised as required) and returns the binding. The adapter lives in the
agent domain so `src/lib/mcp/` stays free of LLM types.

Permission is **structural**: a tool outside the agent's scopes is absent from
the array, not refused at call time. There is no runtime scope check to forget —
the same property `buildMcpServer` has.

`McpToolContext` for a run is `{ workspaceId, scopes, tokenId: 'agent:<runId>',
tokenName: <snapshot agent name> }`. The columns this reaches
(`KanbanComment.authorOperatorId`) are plain strings without a foreign key, so an
agent can sign its own work.

**(planned, FR-AGT-004..006)** Self-hosted app and external-MCP tools keep the
structural rule per tool: a tool of a connection that fails any of the three
gates of §7I.11 is absent from the array, not refused at call time. Four
additions:

- Every app tool takes a `connectionId`, constrained by a per-run enum of the
  connection ids the run may use, so the model cannot name any other.
- `buildAgentToolset` stays synchronous. An async integration resolver runs
  after it and appends the app and external-MCP bindings for the run.
- `AgentRun.snapshotIntegrations` records at run creation which connections the
  run could use and the access level of each. It is narrow-only: a live
  revocation removes tools from a run, and nothing can add one.
- Before every write the connection's access is re-checked live, so a grant
  revoked after the run started is refused.

### 7I.4 The run and its queue

`AgentRun` **is** the work queue; there is no separate job table. One occurrence
is one leased unit of work with no fan-out, which is the shape of
`MailFilterRun` — `MailFilterActionJob` exists only because a filter run explodes
into N per-message actions, and an agent run's tool calls happen inside its own
lease.

A run carries an immutable **snapshot** of the agent (name, instructions,
scopes, skills, ceilings) and executes that, so editing an agent never changes a
run already in flight and history stays readable after the agent is deleted —
which is why the live foreign keys are `ON DELETE SET NULL` while
`sourceAgentId` is a plain column.

Queue mechanics mirror `mail-filter-runs.ts`: optimistic `updateMany` guarded on
the row's current state, counted only when exactly one row changed; a lease
renewed at every step boundary; expiry returning the run to `PENDING` until its
attempts are spent. **Every timestamp comes from an injected `runtime.now()`**,
never from the database default — the claim query filters on Node's clock, and
mixing the two is what made a freshly enqueued job briefly invisible in
`fc111d5`.

`src/lib/agents/runtime.ts` is the loop: build prompt and toolset from the
snapshot → until stop → renew lease, check cancellation, check the ceilings,
`llmService.chat(...)`, persist a `MODEL_CALL` step; if the model asked for
tools, run each one, persist a `TOOL_CALL` step and append a `tool` message.
A malformed argument object or an unknown tool name comes back to the model as a
tool error rather than killing the run — it can correct itself on the next step,
and one bad call must not waste everything before it.

### 7I.5 Schedules

Three explicit kinds — `INTERVAL`, `DAILY`, `WEEKLY` — rather than a cron string.
A hand-rolled cron parser is deceptively subtle (DST, the OR-rule between
day-of-month and day-of-week) and nothing here needs that expressiveness. Time
zones are resolved with `Intl.DateTimeFormat`, so no dependency is added; the
offset is applied twice in `zonedWallTimeToUtc` because the offset itself depends
on the instant, which is what keeps a 09:00 local report at 09:00 local across a
DST boundary.

**No catch-up.** After downtime an hourly report goes out once, now, not six
times with stale contents — the same policy `Service.nextCheckAt` follows.

Materialisation is race-safe without a lock: the run's idempotency key is
`sched:<scheduleId>:<occurrenceMs>`, so two ticks reading the same `nextRunAt`
build the same key and only one INSERT survives; the advance is guarded on the
value that was read, so only the writer whose update changed a row moves the
schedule on. A workspace with no LLM credential advances but creates nothing —
otherwise it would accrue a failed run every tick forever.

`src/lib/services/agent-scheduler.ts` is the ninth in-process scheduler and
`agent-run-retention-scheduler.ts` the tenth, both registered in
`src/instrumentation.ts`. The run chunk size is **2**, not the webhook
scheduler's 10: a run holds its lease for minutes across N model round-trips.

### 7I.6 Safety envelope

| Control | Mechanism |
| --- | --- |
| Privilege | Per-agent scope subset; an out-of-scope tool is structurally absent |
| Steps | `min(agent.maxSteps, AGENT_RUN_MAX_STEPS_CEILING)`; exceeding it fails the run visibly |
| Tokens | Running total against `min(agent.maxTokens, AGENT_RUN_MAX_TOKENS_CEILING)` |
| Wall clock | `deadlineAt`; the composed `AbortSignal` cuts the in-flight model call |
| Concurrency | `AGENT_MAX_CONCURRENT_RUNS_PER_WORKSPACE`, enforced while claiming |
| Kill switch | No LLM credential ⇒ `chat()` is `unsupported` and schedules create nothing |
| Injection | Tool output is capped, delimited `<<<TOOL_RESULT … TOOL_RESULT>>>` and placed only in `tool`-role messages, never in the system prompt |
| Redaction | `sanitizeStepPayload()` truncates and strips credential-shaped matches before a step row is stored — step rows are rendered in the timeline |
| Cancellation | A `PENDING` run is cancelled outright; a `RUNNING` one is flagged and stops at its next step boundary, so no half-finished tool call is abandoned |

**(planned, FR-AGT-004..006)** Four further controls apply to app and external
tools:

| Control | Mechanism |
| --- | --- |
| Write cap | At most five writes execute in one run (a constant); the sixth is refused with a stable error code |
| Scheduled runs | A run triggered by `SCHEDULE` has no write tools |
| Idempotent write | The run's own step journal is consulted before a write executes, so a retry of the same run repeats no effect; the model is told the earlier outcome succeeded or is uncertain, never that it failed |
| Tool pinning | An external tool is pinned by a hash of its name, description and input schema; a changed hash disables it until the operator enables it again |

Unreachable by construction, because no such tool exists in `ALL_TOOLS`: mail
account credentials, provider credentials, outgoing-webhook secrets, backup
export/import, workspace membership, server power actions, and the cascading
deletes of §6.6. `tests/unit/mcp/catalog.test.ts` pins those absences by name.

**CURRENT (FR-AGT-007):** Three more are unreachable from a run: the configuration tools (`agents_list`, `agent_get`, `mcp_servers_list`, `mcp_server_get`, `app_connections_list`, `agent_create`, `agent_update`), because they are token-only and not in `ALL_TOOLS`; the same tools through a **direct loopback**, an external MCP server of this Inspoter whose secret is an Inspoter token (held back by refusing such a secret when a token currently holds `agents:*`, `400 MCP_TOKEN_IS_INSPOTER_TOKEN`, by the check of the stored secret when the run's snapshot is built, and by `x-inspoter-mcp-client` on outgoing requests, which gives a marked request an empty token-only list); and the unreviewed-edit flag, which a run cannot clear. `tests/unit/mcp/scopes.test.ts` pins the names of the token-only tools and the forbidden ones (`agent_delete`, `agent_run_start`, `mcp_server_*` writes, `app_connection_*` writes, `skill_create`, `agent_schedule_create`).

### 7I.7 Reports

One new `OutgoingWebhookEvent` member, `AGENT_RUN_COMPLETED`; a failure is a
completion with `status: "FAILED"`, because a second member would double the
subscription matrix for no extra information. Emitted through the existing
`emitWebhookEvent` seam when the agent has `reportOnCompletion`.

One new `OutgoingWebhookFormat` member, `TELEGRAM_BOT`. Telegram puts the bot
token in the **request path**, so it cannot live in the plaintext `url` column:
it rides in the AES-256-GCM payload as a `WEBHOOK_TELEGRAM_BOT` member, exactly
the precedent `WEBHOOK_ED25519_KEY` set, while the chat id gets its own plaintext
column (`targetChatId`) because addressing is not a secret and a subscription
nobody can see the target of cannot be audited. `url` holds the API base, so a
self-hosted Bot API server is a URL change rather than a schema one.

Three consequences worth stating:

1. `buildDeliveryRequest()` now returns an optional `url`, and `deliverClaimed`
   fetches `request.url ?? webhook.url`. Telegram is the only format that builds
   its own target.
2. Telegram answers some failures as **HTTP 200 with `{"ok": false}`**, so the
   body is parsed on every response; trusting the status would record a delivery
   that never arrived.
3. `redactTelegramToken()` runs over every error before it is stored — the token
   is in the path, proxies echo paths into error bodies, and
   `WebhookDelivery.lastError` is rendered on the deliveries screen.

Telegram retries on its own ladder (5 s → 1 h): a blocked or throttled bot stays
that way for a while, and retrying hard is the fastest route to a longer block.
`src/lib/telegram/message.ts` deliberately repeats the per-event switch of
`src/lib/discord/embeds.ts` rather than sharing it — Telegram clamps 4096
characters for the whole message where Discord clamps 256/4096/1024 per part, so
a shared spec would be trimmed twice and fight both.

### 7I.8 Catalogue coverage

The server-side tool catalogue grows from 109 tools over 9 domains to **118 over
12**, and `MCP_SCOPES` from 16 to 20: `notes:read`/`notes:write` (6 tools),
`activity:read` (1) and `domains:read` (2). Notes are read-write because "write
what you found into the vault" is what turns a run into something an operator
reads later; folder deletion stays absent for the same reason a board delete is.
Activity and domains are read-only, and the missing write scope is the guarantee
— a DNS change reaches the public internet through a provider credential, the
same class of blast radius as a server power action.

Adding a tool widens `POST /api/mcp` only. The `/api/v1/**` routes are written by
hand per path, so none is created implicitly.

**(planned, FR-AGT-004..006)** Adding an `apps:*` tool does not widen
`POST /api/mcp`. Those tools are agent-only bindings, not catalogue entries,
so the counts above do not change and no `/api/v1` route is created (AC-AGT-003
carve-out).

**CURRENT (FR-AGT-007):** Token-only tools do widen both token surfaces — `POST /api/mcp` by five tools in C1 and two in C2, `/api/v1` by five paths and, in C2, two operations — but not `ALL_TOOLS`, so the catalogue counts above (domains, `MCP_SCOPES`) do not change either: the totals are 126 tools and 21 scopes after C1 and 128 tools and 22 scopes after C2 (current).

### 7I.9 What an image update preserves

Nothing an operator authors lives in the image. `Agent`, `Skill`, `AgentSkill`,
`AgentSchedule`, `AgentRun` and `AgentRunStep` are Postgres tables on the
`db-data` volume, which `docker compose pull && up -d` never touches — that
command replaces the app container alone. The container's entrypoint then runs
`pnpm run db:migrate`, which is `prisma migrate deploy`: it applies pending
migrations and, unlike `migrate dev`, has no reset path. `prisma db seed` is not
part of the entrypoint, so no boot re-creates or overwrites a row.

The product performs exactly one deletion nobody asked for: the tenth
scheduler's `pruneOldRuns()`, which drops `AgentRun` rows in a terminal status
older than `AGENT_RUN_RETENTION_DAYS` and takes their steps through the cascade.
`PENDING` and `RUNNING` rows are never eligible at any age, and no agent, skill,
join row or schedule is in scope at all — there is no retention window for
authored configuration. `tests/integration/services/agent-runs.test.ts` pins
both halves: the terminal run disappears while the agent, its attached skill and
its schedule are still readable afterwards.

Two operator-side actions do lose data, and neither is an image update.
`docker compose down -v` removes the volume. Changing
`CREDENTIAL_ENCRYPTION_KEY` leaves every row in place but makes the encrypted
column unreadable, which costs the provider credentials and the Telegram bot
tokens — the agents and skills themselves survive it, since none of their
columns is encrypted.

One deployment trap sat in the way of all of this until 2026-08-25: Compose
renders an unset `${VAR:-}` as an empty string rather than omitting the
variable, and `z.coerce.number()` reads `""` as `0`, which fails `.positive()`.
Every optional numeric knob in `docker-compose.prod.yml` therefore stopped the
container at boot with `Invalid environment configuration`, as did the four
`AUTHENTIK_*` URLs. `src/lib/config/env.ts` now drops blank values before
parsing, so a blank means "not set" for the whole contract — the rule
`OPERATOR_PASSWORD_HASH` already applied to itself.

### 7I.10 Verification

`tests/unit/agents/` covers prompt assembly (skill order, the budget, the
framing), the toolset (scope filtering, the allowlist intersection, truncation),
the loop against a fake provider (tool calls, ceilings, bad JSON, unknown tool,
cancellation, lease loss), and recurrence including both DST boundaries.
`tests/unit/llm/chat-*.test.ts` covers the three drivers, including Anthropic's
tool-result batching and the mock's reproducibility.
`tests/integration/services/agent-{runs,schedules}.test.ts` covers the queue:
claim exclusivity between concurrent claimers, lease expiry and its attempt
budget, the concurrency cap, cancellation, retention, and that two sweeps of one
occurrence create exactly one run. `tests/unit/telegram/` covers escaping, the
4096 clamp, the `ok:false`-on-200 case and the token redaction.
`e2e/agents.spec.ts` drives the section end to end against a MOCK credential,
including a real run whose step timeline it asserts.

### 7I.11 Self-hosted apps and external MCP servers — PLANNED (2026-12-12)

Status: PLANNED, not implemented (FR-AGT-004..006, D-25). The design lives in
`docs/plans/agent-app-integrations-and-mcp-client.md`; this subsection only
fixes the shape the amendments above refer to. `AppConnection` itself is
specified in `docs/plans/widgets/foundation.md`.

An in-app agent reaches the operator's LAN applications by two routes that share
one permission model:

- **Route A — native tools over `AppConnection`.** Fixed, narrowed tools for
  named apps (Seerr, Radarr, Sonarr, qBittorrent), built as agent-only bindings
  in the style of the management tools. The model sees a connection id and a
  label and narrowed upstream answers, never a credential or a raw upstream
  payload.
- **Route B — external MCP client.** The operator registers an external server
  (Streamable HTTP only; no stdio), discovers its tools on demand and enables
  each tool as read or write. Each tool is exposed under the server's prefix.
  Nothing specific to one server is written in Inspoter.

Three operator gates apply to both, all closed by default:

1. The connection exists (an `AppConnection` or an external-server row).
2. The connection's **Assistant access** is Off, Read or Read and write. Read and
   write is offered only for an app that has write tools, and for an external
   server only per enabled tool.
3. The agent holds `apps:read` or `apps:write` and lists the connection among
   its targets.

Writes are possible only here, for an in-app run: never through a bearer token
(`POST /api/mcp`, `/api/v1/**`), never in a `SCHEDULE` run, and at most five per
run. A write is journalled in `Activity` under `agent:<runId>`.
`AgentRun.snapshotIntegrations` lets the run detail explain what the run could
reach.

## 8. Request sequences

### 8.1 Authenticated dashboard read and mutation — CURRENT

```mermaid
sequenceDiagram
    participant Browser
    participant Proxy as src/proxy.ts
    participant Layout as Dashboard layout
    participant DAL as Auth DAL
    participant Page as Server or Client view
    participant Route as Authenticated Route Handler
    participant Service
    participant Store as PostgreSQL or provider mock/stub
    Browser->>Proxy: navigation with cookie
    Proxy->>Layout: cookie exists; optimistic pass
    Layout->>DAL: requireAuth()
    DAL->>Store: validate session, operator, membership
    DAL-->>Layout: operator and active workspace
    Layout->>Page: render
    alt Server initial read
        Page->>Service: workspace id or provider inventory request
        Service->>Store: query
        Store-->>Page: serializable data
    else Client read or mutation
        Browser->>Route: fetch API
        Route->>DAL: requireAuth()
        Route->>Service: validated input and workspace id
        Service->>Store: read or mutation
        Route-->>Browser: JSON / no-content
        Browser->>Layout: router.refresh when server state must refresh
    end
```

**GAP:** Bookmark child mutations and workspace administration bypass target-workspace ownership or role predicates inside this sequence; §4.3 defines both corrections.

### 8.2 Real-provider read or mutation — TARGET (Phase 3)

```mermaid
sequenceDiagram
    participant Service
    participant Config as server-only provider config TARGET
    participant Factory as provider factory TARGET
    participant Mock as deterministic mock
    participant Adapter as real adapter TARGET
    participant HTTP as injected HTTP boundary TARGET
    participant Provider as upstream provider
    Service->>Config: resolve complete credential mode
    Config->>Factory: mock or real, never invalid-key fallback
    alt credential absent
        Factory->>Mock: operation
        Mock-->>Service: typed success/error, zero upstream calls
    else credential configured
        Factory->>Adapter: operation and credential reference
        Adapter->>HTTP: typed request, decoder, retry policy
        HTTP->>Provider: bounded request
        Provider-->>HTTP: response
        HTTP-->>Adapter: decoded success or sanitized typed failure
        Adapter-->>Service: ProviderResult
        opt successful mutation
            Service->>Adapter: reread/reconcile provider state
            Adapter-->>Service: confirmed state
        end
    end
```

## 9. Current-versus-target project tree

**CURRENT:** The complete page and Route Handler families are in §3. This focused tree shows architectural boundaries and every new path proposed by v1.3.

```text
src/
├── proxy.ts                                             [CURRENT]
├── instrumentation.ts                                  [CURRENT]
├── app/
│   ├── layout.tsx                                      [CURRENT]
│   ├── page.tsx                                        [CURRENT]
│   ├── login/{page.tsx,login-form.tsx,actions.ts}      [CURRENT]
│   ├── [locale]/(dashboard)/w/[workspace]/**           [CURRENT]
│   ├── [locale]/(dashboard)/w/not-found.tsx            [CURRENT]
│   ├── [locale]/(legacy)/<section>/[[...rest]]/page.tsx [CURRENT]
│   ├── [locale]/(legacy)/legacy-section-page.tsx       [CURRENT]
│   ├── (dashboard)/{layout,bookmarks,domains,servers,
│   │   mail,messages,logs,alerts,settings}/...          [CURRENT]
│   ├── api/channels/[id]/messages/route.ts             [CURRENT GET; TARGET Phase 2.7 POST]
│   ├── api/alerts/route.ts                              [CURRENT GET]
│   ├── api/alerts/[id]/route.ts                         [TARGET Phase 2.5; ABSENT]
│   └── api/webhooks/[type]/route.ts                     [CURRENT POST]
├── components/shell/workspace-provider.tsx              [CURRENT]
├── i18n/navigation-base.ts                              [CURRENT]
└── lib/
    ├── auth/{dal,password,session}.ts                   [CURRENT]
    ├── config/env.ts                                    [CURRENT base config + MAIL_* vars]
    ├── config/providers.ts                              [TARGET Phase 3; ABSENT]
    ├── db.ts                                            [CURRENT]
    ├── services/...                                     [CURRENT]
    ├── services/{mail-accounts,mail-sync,mail-scheduler,
    │   mail-actions,mail-attachments}.ts                [CURRENT Q-14 mail client]
    ├── services/{mail-labels,mail-filter-rules,
    │   mail-filter-runs}.ts                             [CURRENT Q-15 Phases 2–5]
    ├── validation/mail.ts                               [CURRENT Q-14 mail client]
    ├── mail/{types,imap-smtp,mock,index}.ts             [CURRENT Q-14 mail driver boundary]
    ├── webhooks/{pipeline,dispatch,idempotency,
    │   ratelimit}.ts                                    [CURRENT]
    └── providers/
        ├── result.ts                                    [CURRENT narrow result]
        ├── http.ts                                      [TARGET Phase 3; ABSENT]
        ├── dns/{index,types,mock,cloudflare,hetzner,
        │   godaddy}.ts                                  [CURRENT mocks + real stubs; TARGET Phase 3 adapters]
        └── servers/{index,types,mock,hetzner}.ts        [CURRENT mock + real stub; TARGET Phase 3 adapter]
```

## 10. Architecture decisions

| ADR     | Label                            | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADR-001 | CURRENT / TARGET                 | Use one Next.js modular monolith and PostgreSQL. Q-13 adds binding/lease metadata, not credentials or provider snapshots. No queue, microservices, Redis dependency, vault, general provider SDK, or separate service.                                                                                                                                                                                                                                                                                                                                                                                                     |
| ADR-002 | CURRENT                          | Use database-backed opaque sessions and scrypt password verification. Logout invalidates the database session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ADR-003 | CURRENT                          | `src/proxy.ts` performs optimistic cookie-presence redirects; `requireOperator()` and `requireWorkspaceBySlug()` are authoritative. Never authorize from proxy presence alone.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ADR-004 | CURRENT / GAP / TARGET R2.1e     | Domains, DNS records, and Servers are read-through DTOs. Q-13 adds exclusive local `ProviderResourceBinding` ownership; provider resources themselves remain upstream. Amended 2026-07-27: a listing may be persisted in `ProviderSnapshot` as a **non-authoritative read cache** so a page render costs a constant number of SQL queries instead of an N+1 provider fan-out. The provider stays the source of truth — every mutation goes straight to its API and never reads or writes the cache as data. The cache is droppable at any time and is therefore excluded from backup/restore, like `ServerMetricSnapshot`. |
| ADR-005 | CURRENT                          | Use one public `POST /api/webhooks/[type]` pipeline for mail, message, log, and alert ingest.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ADR-006 | CURRENT                          | Use a token-keyed in-process rate limiter while deployment remains one application process.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ADR-007 | GAP                              | `@@unique([tokenId,key])` exists, but current check → dispatch → record is non-atomic. Atomic claim/dispatch semantics exist only as TARGET (Phase 2.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ADR-008 | CURRENT                          | Providers return in-band `success`, generic `error`, or `unsupported`; Route Handlers map generic errors to 502 and unsupported to 501.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ADR-009 | CURRENT                          | Use keyset pagination. Keep substring search as an explicit pagination-only fallback without a numeric latency guarantee.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ADR-010 | CURRENT                          | Share Zod validation where contracts overlap; keep request-specific validation near its boundary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ADR-011 | CURRENT / TARGET R2.1a-c / CURRENT (Q-16 Slices 1–5) | Superseded in part by Q-16: the workspace of a tab lives in the URL (`/w/<slug>`), and the session keeps only the last-used workspace. Replace the direct Session→Workspace FK with a strict optional composite membership FK. `X-Inspoter-Workspace` selects the workspace of a browser API request after auth and a per-request membership check, and never grants authority beyond the operator's memberships.                                                                                                                                                                                                                                                                                                                                                         |
| ADR-012 | GAP                              | Intended runtime Prisma callers are services and the authoritative auth DAL. Five current exceptions are recorded in §4.4 and must move behind those boundaries.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ADR-013 | CURRENT / TARGET R2.1a           | Replace indirect child ownership with required direct `workspaceId`, compound parent FKs, equality CHECKs, and workspace-leading indexes. Alert uses a strict nullable composite category pair with `SET NULL`.                                                                                                                                                                                                                                                                                                                                                                                                            |
| ADR-014 | CURRENT                          | New operators join through workspace administration; public self-registration and extended RBAC remain out of scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ADR-015 | TARGET (Phase 3)                 | Select each provider independently from a complete credential set. Absent selects zero-network mock; configured invalid/revoked returns typed auth; never fall back.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ADR-016 | TARGET (Phase 3)                 | Centralize timeout, safe retry, `Retry-After`, decoding seams, and redaction in a thin injected HTTP boundary.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ADR-017 | TARGET (Phase 3)                 | Expand provider failures to typed, sanitized categories and map them consistently as defined in §7.4.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ADR-018 | CURRENT GAP / TARGET R2.1e       | Current process-local mock state is shared and restart-ephemeral. Q-13 replaces it with manifest-derived workspace-exclusive mock bindings; only provider credentials remain deployment-global.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ADR-019 | TARGET R2.1a                     | Repair historical columns under a full-coverage manifest before adding shadow columns; then apply one transactional forward migration. Fresh databases replay history, Q-13 forward, then transactional seed.                                                                                                                                                                                                                                                                                                                                                                                                              |
| ADR-020 | TARGET R2.1c-d / CURRENT (Q-16 Slices 1–5) | Apply auth → workspace-selector header with membership check → target authorization before business/cache/provider work; remount the keyed `[workspace]` layout on workspace change and never retry mutations automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ADR-021 | TARGET R2.1e                     | Real and mock resources use exclusive global identity bindings. Local removal/deletion never deletes upstream resources.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ADR-022 | TARGET R2.1e / R3.x              | Execute provider I/O outside database transactions under durable lease/readback/CAS/reconciliation semantics.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ADR-023 | TARGET R2.1a                     | Generate checked-in mock SQL from versioned canonical JSON and enforce version/SHA/byte/checksum parity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ADR-024 | CURRENT (Q-14)                   | Mail uses a driver boundary (`src/lib/mail/`, MOCK/REAL like providers) with locally persisted mail state and a lease-locked pull-sync engine on a second in-process scheduler. Actions are server-first (driver, then database; 502 on driver failure). Attachments store lazily-fetched bytea in PostgreSQL. Accepted trade-offs are recorded in §7A.7.                                                                                                                                                                                                                                                                  |
| ADR-025 | CURRENT SOURCE / PENDING RUNTIME | Preserve legacy null-channel webhook tokens and their `/api/webhooks/[type]` contract; create all channel webhooks as one-channel message capabilities using token-in-URL delivery. All workspace members may manage them. The channel pipeline uses transactional idempotency; reverse-proxy full-path redaction is mandatory.                                                                                                                                                                                                                                                                                            |
| ADR-026 | CURRENT                          | Workspace backup is an owner-only, passphrase-sealed single-file export/import (§7B): AES-256-GCM + scrypt + gzip container, decrypted secrets inside the sealed archive re-encrypted with the local key at import, full id regeneration in one interactive transaction, global collision skips, memory-bound v1 with streaming NDJSON as future work.                                                                                                                                                                                                                                                                     |
| ADR-027 | CURRENT (Q-15 Phases 2–5)        | Persist workspace-local Mail label assignments; evaluate webhook, IMAP, and historical candidates through one TypeScript matcher; serialize account rule mutations and eligible persistence with one transaction advisory lock; reuse the existing Mail scheduler for durable backfill. Provider label synchronization is excluded (§7D).                                                                                                                                                                                                                                                                                  |

## 11. Decision and requirement traceability

### 11.1 Accepted Q decisions

| Decision | Label                          | Architectural consequence                                                                                                                                                 |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-1      | TARGET (Phase 4)               | Visible UI is Russian-only under the PRD allowlist; current mixed copy remains a UI gap.                                                                                  |
| Q-2      | CURRENT                        | Light theme is primary; dark theme and a switcher are deferred.                                                                                                           |
| Q-3      | TARGET (Phase 4)               | `specs/prototype/`, `specs/inspot-design/`, and `specs/ui.md` govern design subject to explicit PRD exceptions.                                                           |
| Q-4      | GAP / TARGET (Phases 2.7, 4.3) | FR-MSG-003 requires persisted operator posting and visible operator/webhook origin; current compose is demo-only.                                                         |
| Q-5      | SUPERSEDED by Q-14             | Historical read-only constraint. Q-14 (2026-07-18) delivered the full multi-account mail client (§7A) as CURRENT.                                                         |
| Q-14     | CURRENT                        | Multi-account IMAP/SMTP mail client: mail model cluster (§4.1), driver boundary, sync engine, second scheduler, `/api/mail/**` surface, and mail security posture (§7A).  |
| Q-15     | CURRENT (Phases 2–5)           | Workspace-local labels and account rules managed by any active-workspace member, canonical incoming matching, persisted assignments, and optional durable backfill (§7D). |
| Q-6      | CURRENT                        | Servers exposes inventory/status and start, stop, restart only. No lifecycle expansion is planned.                                                                        |
| Q-7      | GAP / TARGET (Phase 2.5)       | Alerts keeps view, organization, and confirmed deletion; deletion is missing, acknowledge/resolve remain excluded.                                                        |
| Q-8      | CURRENT                        | Webhook to a missing channel returns 4xx; auto-create stays disabled and AC-MSG-008 inactive.                                                                             |
| Q-9      | PARTIALLY SUPERSEDED           | Legacy null-channel tokens remain workspace-wide; every new channel webhook is a workspace-owned, message-only capability bound to one channel.                           |
| Q-10     | CURRENT                        | No automatic retention. Growth risk R-5 remains accepted.                                                                                                                 |
| Q-11     | TARGET (Phase 3)               | Roll out Cloudflare DNS → Hetzner Cloud → Hetzner DNS → GoDaddy through incremental env credentials.                                                                      |
| Q-12     | TARGET (Phase 4.4)             | Add an optional idempotent `db:seed:demo`, separate from production bootstrap.                                                                                            |
| Q-16     | CURRENT (workspace-in-url Slices 1–5) | The workspace of a tab is the URL segment `/w/<slug>`; the header is a membership-verified selector; the session keeps only the last-used workspace (§5, §5.1, §5.2). |

### 11.2 Key normative traces

| Requirement                              | CURRENT / GAP                                                                                                                                                                                           | TARGET and verification owner                                                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-20                                     | **SUPERSEDED by Q-13/D-21.** The former Domains/Servers exception is historical and non-normative.                                                                                                      | Preserve as history only.                                                                                                                                             |
| Q-13 / D-21                              | Every section, provider binding, mock, cache, cursor, read, and mutation follows the active workspace.                                                                                                  | R2.1a–e establishes the foundation; R2.2–R2.7 close facets; R2.8 proves the two-workspace/two-member all-section contract.                                            |
| FR-WS-001..003; AC-WS-003..007           | Workspace administration authenticates the caller but does not authorize the target workspace or owner role.                                                                                            | Phase 2.1: membership-gated reads, owner-only mutations, non-disclosing foreign-id responses, and API/e2e isolation tests.                                            |
| AC-AUTH-001..003                         | Proxy and DAL responsibilities are separated, but the login `next` prefix check accepts protocol-relative values.                                                                                       | Phase 2.1: malicious-target rejection and valid deep-link tests against normalized same-origin local paths.                                                           |
| Q-13                                     | TARGET (R2.1a–e, R2.2–R2.8)                                                                                                                                                                             | Every visible/operable area follows the active workspace; credentials alone remain deployment-scoped. R2.8 alone closes AC-WS-008/010/011 and 11/11.                  |
| FR-MSG-003; AC-MSG-009…014               | Operator POST, `MessageOrigin`, origin labels, refetch-after-send, draft retention, and paginated scroll-back are present in source; runtime revalidation is pending.                                   | Run targeted unit + real-DB desktop/mobile/Axe journeys before recording PASS.                                                                                        |
| FR-WH-001..002; AC-WH-001..011           | Legacy tokens remain null-channel; channel management and tokenized public delivery are present in source. Private/no-store management headers are source-present; proxy redaction is deployment-owned. | Run migration/service/route/concurrency/E2E tests and retain redacted proxy-log evidence.                                                                             |
| FR-MAIL-008..009; AC-MAIL-031..045       | Schema, label/rule/run services and routes, shared webhook/IMAP/backfill matcher, UI, bounded polling, and scheduler integration are implemented and verified.                                          | Guarded fresh/populated replay, performance, encrypted restore, prior-binary rollback, restart recovery, full regression, and review pass; user verification remains. |
| AC-ALR-008                               | No alert delete route or UI action.                                                                                                                                                                     | Phase 2.5: confirmed workspace-scoped delete; acknowledge/resolve absent.                                                                                             |
| FR-REAL-001; AC-REAL-CF/HC/HD/GD-001…004 | Real-mode classes exist but every operation returns unsupported.                                                                                                                                        | Phase 3 in Q-11 order: fixture contracts, optional real smoke, reread/reconciliation, secret inspection.                                                              |
| NFR-SEC-002                              | Webhook tokens are hashed and raw token is revealed only at creation; provider secrets are read from env names but provider config/redaction is incomplete.                                             | Phases 2.2 and 3: response/log inspection, server-only guards, typed sanitized provider failures.                                                                     |
| PRD v3 / Design v2                       | Approved normative inputs; implementation still has known UI and behavior deltas.                                                                                                                       | Phases 2–4; do not mark product complete before Phase 5 acceptance.                                                                                                   |

## 12. Residual risks and dependencies

| Priority     | Label                | Risk / dependency                                                                                                         | Required control                                                                                                                                |
| ------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| High         | GAP                  | Concurrent same-key webhooks can duplicate effects.                                                                       | Phase 2.2 atomic claim and concurrency tests.                                                                                                   |
| High         | GAP                  | Bookmark child ids can cross workspace boundaries.                                                                        | Phase 2.1 ownership predicates and isolation tests.                                                                                             |
| High         | GAP                  | Authenticated operators can target workspace-administration ids without target membership or owner authorization.         | Phase 2.1 target-workspace predicates, owner checks, and isolation tests.                                                                       |
| High         | GAP                  | Alert `SetNull` can erase the only workspace ownership path.                                                              | Phase 2.5 schema migration, legacy-null disposition, scoped delete/list tests.                                                                  |
| High         | PENDING REVALIDATION | Node 24/Corepack/`pnpm@11.28.2`, frozen-lockfile Docker/CI, and the Playwright production-server command are implemented. | Complete the three-run `R2.0-G` runtime integration gate.                                                                                       |
| High         | GAP                  | Real-mode provider classes are stubs; configured credentials do not deliver real value.                                   | Phase 3 AC-REAL implementation and evidence.                                                                                                    |
| Medium       | GAP                  | Provider config is unvalidated, GoDaddy selection ignores the secret, and compose passes no provider variables.           | Phase 3 complete-set validation and deployment wiring.                                                                                          |
| Medium       | GAP                  | The login `next` prefix check accepts protocol-relative or externally normalized targets.                                 | Phase 2.1 same-origin normalization and malicious/valid target tests.                                                                           |
| High         | GAP                  | Mock/provider inventory is deployment-wide and mutable mock state is shared across workspaces.                            | R2.1e bindings plus manifest-derived mock identity; two-workspace isolation and zero foreign-provider-call tests.                               |
| Medium       | GAP                  | Five runtime Prisma callers bypass the intended service/DAL boundary.                                                     | Phase 2 boundary cleanup with unchanged external contracts.                                                                                     |
| Medium       | GAP                  | Most routes lack App Router loading/error/not-found boundaries.                                                           | Phase 4 state implementation and accessibility tests.                                                                                           |
| Accepted     | CURRENT              | No automatic retention; database growth risk R-5 remains.                                                                 | Monitor storage operationally; do not invent retention without a new decision.                                                                  |
| Dependency   | TARGET (Phase 3)     | Real smoke tests require credentials and eligible accounts in Q-11 order.                                                 | Keep them optional outside normal CI; never expose secrets in artifacts.                                                                        |
| Dependency   | TARGET (Phase 3.4)   | GoDaddy account/API eligibility may block integration.                                                                    | Require real evidence plus dated user exclusion; missing credentials alone are insufficient.                                                    |
| Non-blocking | CURRENT              | OQ-8 leaves uploaded bookmark assets undecided.                                                                           | Preserve reference-value behavior; do not add an asset pipeline without a sourced requirement.                                                  |
| High         | TARGET risk          | Historical ownership cannot be inferred safely from current data.                                                         | Maintenance manifest with digest/full coverage, explicit orphan/null dispositions, SERIALIZABLE repair, sentinel collision/zero-remnant checks. |
| High         | TARGET risk          | Provider transport can fail after an upstream commit.                                                                     | Durable lease, outside-transaction I/O, readback/CAS, read-only reconciliation; block active/unresolved bindings.                               |
| High         | TARGET risk          | A request handler of the old tree can resume after a workspace change and read the new per-tab id; after membership removal, an open SSE stream sends indicator counts until it reconnects.                                                          | Per-request membership-verified selector, keyed `[workspace]` remount, header id seeded after commit (Slice 4), mutation no-retry; residual accepted in plan §9.                                      |

## 13. Verification contract for this document

| Label   | Check                                                                                                                                                                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CURRENT | Stack values must match `package.json`, `pnpm-lock.yaml`, `Dockerfile`, `docker-compose.yml`, and `playwright.config.ts`.                                                                                                                                 |
| CURRENT | Page, route-file, handler, method, model, and database-importer counts must match the repository.                                                                                                                                                         |
| CURRENT | Every current path in §§3 and 9 must exist.                                                                                                                                                                                                               |
| TARGET  | Every absent future path must carry `TARGET (Phase N)` and `ABSENT`.                                                                                                                                                                                      |
| GAP     | Webhook atomicity, Bookmark ownership, workspace-administration authorization, login target validation, Alert ownership, human message POST, alert deletion, provider stubs, and deployment mismatch must remain visible until code and tests close them. |
| TARGET  | Phase 2.1 must prove membership-gated workspace reads, owner-only workspace mutations, non-disclosing foreign-id responses, and malicious/valid login-target handling.                                                                                    |
| TARGET  | Phase 3 retry, redaction, error mapping, readback/reconciliation, and Q-11 order must trace to FR-REAL/AC-REAL and NFR-SEC-002.                                                                                                                           |
| CURRENT | Q-15 Phases 1–5 and their implementation/evidence gates pass; user verification remains before the initiative is declared complete.                                                                                                                       |
| TARGET  | Q-13 implementation must remove every superseded single-column child FK and prove the compound FK/CHECK/cascade/`SET NULL`/`RESTRICT` contract on PostgreSQL 16.                                                                                          |
| TARGET  | Existing-database repair must prove complete manifest coverage and reserved sentinel id plus `(workspaceId, reservedName)` collision checks; fresh and repaired histories must replay without editing old migrations.                                     |
| TARGET  | `prisma validate`, migration checksums, and canonical JSON→SQL version/SHA/byte parity must pass; repair/migration must make zero provider/network calls.                                                                                                 |
| TARGET  | Every session-authenticated browser API must test `X-Inspoter-Workspace` in the required ordering, including switch and workspace administration: missing/malformed (400); member (acts in the named workspace without writing the session); non-member or unknown (`403 WORKSPACE_ACCESS_DENIED`). Workspace pages must test member, non-member, and unknown slugs (404).                                                                        |
| TARGET  | Provider binding tests must cover stable account identity, rotation, collision, claim, transfer, remove, delete, identity bounds, lease expiry/no-steal, ambiguous outcome, and reconciliation.                                                           |
| TARGET  | R2.1a–e and R2.2–R2.7 report only their facet evidence. Only R2.8 may report AC-WS-008/010/011 and the Workspaces family as PASS/11-of-11.                                                                                                                |
| TARGET  | Real-provider identity/capability/reconciliation facts remain R3.x validation and must not be inferred from mock behavior.                                                                                                                                |
| CURRENT | Q-13 is approved documentation target only; the current schema, APIs, provider mocks, and UI do not yet implement it.                                                                                                                                     |

## 14. Workspace calendar

The calendar is a workspace-scoped subsystem under `/calendar`. `CalendarEvent`
owns an interval and optional typed recurrence rule; `Reminder` owns a trigger,
resolution state and optional payment metadata. Event occurrences are expanded
on the server in the series' stored IANA time zone. Per-occurrence changes live
in `CalendarEventException`, while due, snoozed, completed and skipped reminder
states live in `ReminderOccurrence` with an idempotency unique key on
`(reminderId, scheduledFor)`.

`CalendarLink` is a soft, workspace-validated reference. It stores the target
type/id plus label, href and context snapshots, so deleting the target does not
delete the calendar record. Browser APIs require the active-workspace header;
range queries are limited to 93 days and report occurrence truncation. The
instrumentation scheduler atomically advances `nextTriggerAt` before creating a
due occurrence, catches up every missed payment period, and collapses ordinary
missed reminders to the latest period.

## 15. Executive management

`/management` is the authenticated, non-hideable company home. One `Workspace`
is one company; both `OWNER` and `MEMBER` may use the surface, while MEMBER is
labelled Manager in product copy. `/dashboards` remains an independent
customizable section.

The deterministic `ExecutiveSnapshotV1` reads bounded, workspace-scoped local
data from alerts, services, Kanban, Calendar, Mail, Messages, Logs, Decisions
and Activity. The canonical UTF-8 JSON is redacted, limited to 128 KiB and
SHA-256 hashed. It remains available when no LLM credential is configured.

`ExecutiveBriefGeneration` binds one ordinary `AgentRun` to the exact snapshot
used for an `ExecutiveBrief`. Management-only read/publish tools are visible to
the in-app agent runtime but are absent from public MCP, WebMCP, `/api/v1` and
the public OpenAPI document. AI publication may create proposed `Decision`
rows, but it cannot approve, reject, defer, retry or execute them.

`Decision` is the human-controlled lifecycle. `version` protects every mutable
command and `actionRevision` identifies one typed action payload. Approval may
create only a Kanban card, one-shot standard Reminder, Note or local Mail draft.
The primary object, immutable `DecisionActionReceipt`, authoritative
append-only `DecisionEvent`, and any required durable Note-index or Kanban
webhook work commit in one PostgreSQL transaction. A committed receipt makes
the action non-repeatable. Import never executes an action; completed receipts
remain terminal history and interrupted work requires explicit human retry or
rebind.
