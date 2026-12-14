# Design Specification — inspoter

**Version:** v2.28
**Status:** The workspace of a tab lives in the URL; the switcher navigates the tab
**Owner:** UI/UX Designer
**Date:** 2026-12-14
**Source of truth for:** frontend implementor and test engineer
**Consumes:** docs/prd.md v3.26, docs/architecture.md v1.32, specs/mail-label-filtering-plan.md v0.3, and all three Q-3 inputs: specs/prototype/, specs/inspot-design/, specs/ui.md

---

## 0. Authority and use

This document is the executable visual and interaction contract for remediation 1.2. Implementors build to it; testers derive route, state, responsive, localization, keyboard, and visual assertions from it.

Precedence, highest first:

1. docs/prd.md v3.2 governs product scope, acceptance criteria, explicit Q decisions, and D-21/Q-13 and D-24/Q-16.
2. specs/inspot-design/ governs tokens, fonts, components, icon family, density, and motion.
3. specs/prototype/ governs demonstrated geometry and composition when it does not conflict with items 1–2.
4. specs/ui.md governs routes, flows, responsive transformations, and shared states, subject to the exceptions below.
5. The previous design specification v1.1 is historical fallback only. It may fill a gap only when all authorities above are silent and it does not change scope.

Unexplained divergence is not allowed. If an implementation constraint prevents conformance, record the affected rule and PRD ID before changing behavior.

### 0.1 Binding exceptions to the Q-3 inputs

- Q-1 (superseded by v2.10, further superseded by v2.24): English is the default UI locale; Russian and Latvian remain fully supported, and all three are operator-selectable via a top-bar language switcher (§4.2), next to the theme switcher and operator menu. The finite non-translatable allowlist in §3 still applies to all three supported languages. See the Changelog for the activation decisions.
- Q-2 (superseded by v2.2): light theme remains the default experience, but dark theme and a manual theme switcher are now in scope. The switcher lives in the shared shell top bar (§4.2), next to the operator menu; theme selection is class-based (`.dark` on `<html>`) and persists per browser. See Appendix A for the token source and the Changelog for the activation decision.
- Q-4: Messages includes a real authenticated-operator compose flow; the read-only legacy statement is superseded.
- Q-5 (superseded by Q-14, 2026-07-18): Mail is a full multi-account IMAP/SMTP client — three-pane layout, folders, read/unread, delete/archive, attachments, and plain-text compose/reply/forward (§5.4). Rich-text compose, attachment forwarding, and OAuth remain excluded.
- Q-15 (2026-07-20; authorization amended 2026-07-24): Mail adds workspace-local labels and account-scoped incoming-message filter rules (§5.4). Labels use existing dense, border-defined badge/control language; color supplements visible text and never implies provider synchronization. Every active-workspace member may manage definitions/rules, manually assign labels, and filter the list.
- Q-6: Servers permits inventory/status plus start, stop, and restart only.
- Q-7 and AC-ALR-008: Alerts permits confirmed deletion; acknowledge and resolve controls do not exist.
- D-21/Q-13: Bookmarks, Domains, Servers, Mail, Messages, Logs, Alerts, Settings, webhook tokens, selected detail, exclusive local provider-resource bindings, mock state, caches, and cursors follow the active workspace. Provider credentials alone remain deployment-global `.env` secrets. Removing a local binding or workspace never deletes an upstream provider resource. D-20 is superseded and non-normative.
- Provider modes are independent. One provider may be real, another mock, and another errored without changing the others.

### 0.2 Source inventory

This inventory classifies evidence. It does not change the precedence above, the approved PRD, or the §0.1 exceptions.

| Source                                                                    | Role                                                                                                                                                                                                             |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| specs/ui.md                                                               | Q-3 routes, flows, responsive transformations, and shared states, subject to PRD exceptions.                                                                                                                     |
| specs/prototype/                                                          | Working-prototype geometry and composition.                                                                                                                                                                      |
| specs/inspot-design/                                                      | Tokens, fonts, components, Remix icons, density, and motion.                                                                                                                                                     |
| specs/bookmarks-page.png; specs/servers-page.png; specs/messages-page.png | Canonical visual snapshots only for the captured Bookmarks, Servers, and Messages composition. They are subordinate to the PRD, design system, and §0.1; they add neither product scope nor a fourth Q-3 source. |
| specs/project-11944291.zip; specs/design-system.zip                       | Nonnormative archives and reference copies; never implementation authority.                                                                                                                                      |

### 0.3 Live documentation and checkpoint workflow

- **P-RULE-5:** A code change that affects requirements, design, or architecture updates the corresponding document in the same change. A change to a normative spec updates this Design specification in the same change.
- **P-RULE-3:** At each phase checkpoint, the team demonstrates updates to normative specs or this Design specification in the working app. Before work continues, it records user feedback as decisions in docs/progress.md and corrects affected documents.

The precedence above, approved PRD decisions, and §0.1 exceptions still govern. This workflow neither creates nor reorders authority.

## 1. Product and navigation model

The seven original product sections are, in this order: Bookmarks, Domains, Servers, Mail, Messages, Logs, Alerts. Later slices added Hosting, Services, and — as of 2026-07-30 — Dashboards, which leads the list.

Settings and Help are separated utility destinations, not product sections. Login and Shell are shared surfaces, not product sections. Management is the product home: successful login and the root protected entry resolve to `/management`, which redirects to `/w/<slug>/management` of the resolved workspace (PRD AC-WS-014). Every protected route lives under `/w/<slug>`, after any locale prefix. It is the first, non-hideable shell destination for owners and managers. Dashboards remains a hideable product section; `/dashboards` still forwards to the workspace's start dashboard or renders its create prompt.

Desktop navigation places the product sections in the main group with Settings and Help at the bottom. Mobile uses the same order in an off-canvas sheet. Active navigation uses color, text weight, and aria-current; color alone is insufficient.

## 2. Foundations

### 2.1 Brand and visual character

The interface is dense, calm, operational, and warm. It is flat and border-defined. Terracotta is the action accent; teal means healthy; sand means idle/neutral; amber means warning; red means critical/error.

Prohibited: gradients, decorative emoji, illustrations, glass effects, ornamental blobs, oversized marketing type, and card shadows. Shadows are reserved for floating menus, dialogs, sheets, and toasts.

The wordmark is the typographic lowercase text inspoter. Do not invent a logo mark, emblem, monogram, or alternate spelling/case.

### 2.2 Color tokens

Use the exact OKLCH anchors from specs/inspot-design/tokens/colors.css:

| Ramp       | Required anchors                                                                              |
| ---------- | --------------------------------------------------------------------------------------------- |
| background | 50: 0.985 0.002 95; 100: 0.97 0.004 90; 200: 0.94 0.006 88; 300: 0.90 0.008 85                |
| foreground | 950: 0.09 0.01 260; 900: 0.13 0.012 260; 600: 0.32 0.009 260; 400: 0.50 0.007 260             |
| primary    | 100: 0.91 0.06 30; 400: 0.68 0.16 30; 500: 0.58 0.19 30; 600: 0.50 0.17 30; 700: 0.42 0.14 30 |
| accent     | 100: 0.88 0.06 175; 500: 0.50 0.14 175; 700: 0.36 0.10 175                                    |
| secondary  | 100: 0.90 0.02 85; 400: 0.62 0.035 85; 700: 0.36 0.03 85                                      |
| state      | amber-500: 0.77 0.16 70; red-500: 0.58 0.22 27                                                |

Required semantic aliases:

- Surfaces: surface-app, surface-card, surface-sunken, surface-hover.
- Borders: border-subtle, border-default, border-strong.
- Text: text-primary, text-body, text-secondary, text-muted.
- Actions: action-primary and action-primary-hover.
- Focus: primary-400.
- State mappings: healthy/success → accent; idle/neutral → secondary; warning → amber; critical/error/destructive → red or the specified terracotta destructive token.

Never hardcode a state color in a feature component. Status always combines token color with visible Russian text and, where useful, an outline icon.

### 2.3 Typography

- Body and controls: Inter, weights 400/500/600/700.
- Headings and wordmark: Plus Jakarta Sans, weights 500/600/700/800.
- Technical identifiers, env names, IP, URL, API and JSON snippets: JetBrains Mono, weights 400/500.
- Type sizes: 10, 11, 12, 14, 16, 18, 20, 24, 30px.
- Default body: 14px. Metadata: 11–12px. Page title: 20px. Primary statistic: 24px.
- Line heights: 1.2, 1.35, 1.5, 1.65. Uppercase metadata may use 0.04em tracking; normal prose does not.

### 2.4 Grid, density, controls, and shape

Use a 4px base grid. Spacing tokens are 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32, 40, 48px. Page padding is 24px desktop and 16px mobile. Cards use 16–20px internal padding.

Control heights are 30px compact, 38px default, and 42px prominent. Icon tiles are 28, 32, or 36px.

Radii are 4, 6, 8, 12, 16px and full. Use 1px borders. Avoid nested containers with duplicate padding.

Shell geometry is fixed:

- Desktop sidebar: 256px wide.
- Collapsed sidebar: 64px wide.
- Top bar: 56px high.
- At 1440px the sidebar is persistent; at 375px it is off-canvas and page content has no body-level horizontal overflow.

### 2.5 Icons and effects

Use Remix Icon 4.5 outline glyphs only. Default glyph size is 16–20px. Every icon-only control has an accessible Russian name and tooltip where the purpose is not obvious. Do not mix Lucide or filled icon families.

Flat surfaces use shadow-none. Floating layers use only:

- shadow-menu: 0 4px 12px -2px foreground-950/12%, 0 2px 4px -2px foreground-950/8%.
- shadow-modal: 0 12px 32px -8px foreground-950/18%, 0 4px 8px -4px foreground-950/10%.
- Modal scrim: black at 30%.

**Status indicator.** Every state in the product — on cards, in tables, in dialogs, and in the mail sidebar — is rendered by one component, `src/components/ui/status-indicator.tsx`. A badge carries a leading 6px dot that takes its colour from the badge variant via `bg-current`, followed by the mandatory visible label. Feature components never rebuild this markup, never hardcode a state colour, and never invent their own wording.

The caller passes a canonical state, not a colour and not a label. Colour, pulse, and visible text are all resolved inside the component from the shared `status` message namespace (`src/messages/{ru,en}/status.json`), so the same state cannot read "Up" on one screen and "Running" or "Active" on the next. Each surface maps its own domain enum onto the canonical vocabulary: service `UP`, server `running`, hosting `active`, metrics `live`, an unrevoked token, an enabled webhook, and an enabled filter rule all resolve to `up` — «Работает» / "Up". The remaining states are `down`, `stopped`, `suspended`, `disabled`, `revoked`, `pending`, `starting`, `stopping`, `restarting`, `syncing`, `inProgress`, `completed`, `error`, `stale`, `notConfigured`, `notChecked`, `unknown`, and `system`.

Live and transitional states (`up`, `starting`, `stopping`, `restarting`, `syncing`, `inProgress`) add a halo that expands from the dot to 2.2× and fades out over `--duration-pulse` (2000ms, ease-out, infinite). Settled states stay static, and surfaces listing historical records — the service check-history table — suppress the pulse explicitly. The halo is decorative: the dot wrapper is `aria-hidden`, so the status still reads from text alone, and reduced-motion removes the animation per §2.6.

Two exceptions carry their own wording rather than a canonical state: alert severity (§5.7) and log levels (§5.6) are classifications of past events, so they pass an explicit variant and label and never pulse. Chips that are not states at all — mail labels, provider types, webhook event names, message origin, unread and message counters, and the server `agent only` / provider-availability qualifiers — remain plain badges.

A label-less dot is available for the two places with no room for text (mail sidebar sync state, unread markers); the caller wraps it in a named element (`role="img"` with an accessible name), so colour is never the only carrier.

**Utilisation meter.** A bounded resource whose fill level matters — CPU, memory, filesystem, a hosting quota — is metered by one component, `src/components/ui/usage-meter.tsx`. It continues the segmented-strip language the product already uses for service heartbeats (`services-view.tsx`, `service-detail-view.tsx`): flex cells with a 2px step and a 2px radius, `primary-500` against `accent-500`. Only the height differs — 8px against the heartbeat's 12px — because a heartbeat is a block of its own while the meter sits inside a dense metric row. The fill is twenty cells, one per 5%.

**Both halves of the ratio carry colour**: taken is terracotta, free is teal. A meter that leaves the free part in the card's own background reads as a bar that simply stops — it answers "how much is used" and never "how much is left", which is the question the meter exists for. There are no severity thresholds: the meter states capacity, and a nearly full disk is reported by the figure beside it, not by a colour change that would make every card shout. Rounding never swallows the two states an operator reacts to — any load at all lights one cell, and a resource with room left keeps one free.

**Rows align as columns.** Every metric row of a section lives in one grid (`src/components/ui/metric-row.tsx`), not in a flex line of its own, so the meters all begin after the widest label and end before the widest value. Starts and ends line up vertically down the card instead of drifting row by row.

The meter is decorative and `aria-hidden`. Every caller renders the same figure as adjacent text — a percentage, or a used/total pair with its percentage — so the value is announced exactly once and colour is never its only carrier. Feature components never rebuild this markup and never pick a tone.

### 2.6 Motion, focus, contrast, and keyboard

Motion durations are 150ms fast, 200ms base, 250ms slow, 500ms chart, and 2000ms pulse (looping status halo only). Easing is cubic-bezier(0,0,0.2,1) or cubic-bezier(0.4,0,0.2,1). Allowed entrances are fade with 4px rise, scale from 0.95, and 16px right slide. No bounce.

Reduced-motion mode removes translate, scale, slide, pulse, and shimmer; skeletons become static and all state changes remain understandable.

Across all product surfaces, every interactive control is keyboard operable and has an accessible name. Keyboard order follows visual order. Menus support arrows, Home/End, Enter/Space, and Escape. Dialogs and sheets trap focus, close on Escape, label title/description, and restore focus to the trigger.

For the binding Slice 1 baseline—Login, Shell, and Bookmarks—interactive elements expose a 2px primary-400 focus ring with offset.

Binding acceptance follows NFR-A11Y-001: Login, Shell, and Bookmarks meet WCAG 2.1 AA for color contrast and focus visibility, and automated axe checks report no critical violations on these Slice 1 screens. Extending the same WCAG, focus, and axe checks to other routes is recommended and non-blocking unless the approved test plan later makes them release gates. Status is never color-only.

### 2.7 Responsive transformation

- Below 640px: off-canvas navigation, one-column content, stacked records, full-width filters/actions, and sheets or full-screen detail where specified.
- 640–1023px: off-canvas navigation and up to two columns where content remains legible.
- 1024px and above: persistent sidebar and desktop grids/tables.
- Required test viewports are 375px and 1440px.
- Wide tables transform into stacked labeled records on mobile; do not rely on page-level horizontal scrolling.
- Dialogs become bottom sheets or near-full-screen sheets on narrow screens while preserving focus and Escape behavior.

## 3. Russian visible-copy contract

The complete allowlist of operator-visible non-translated terms — unchanged regardless of the active English, Russian, or Latvian locale (§0.1 Q-1) — is exactly: inspoter, Cloudflare, Hetzner Cloud, Hetzner DNS, GoDaddy, DNS, VPS, IP, URL, TTL, HTTP, HTTPS, API, JSON.

Technical identifiers, environment-variable names, and API snippets are exempt only when presented as code or monospace. Every other visible navigation label, heading, button, field label, placeholder, validation message, loading state, empty state, error, toast, tooltip, dialog, status, date label, and pagination label is Russian.

Dates use ru-RU formatting and 24-hour time. Do not expose raw English enum values; map them to Russian labels while retaining raw identifiers only in monospace technical detail.

## 4. Shared product model

### 4.1 Login

Route: /login.

Centered, compact light-theme form with typographic inspoter wordmark, Russian username and password labels, a primary sign-in button, inline validation, a non-destructive authentication error, and disabled/pending submit state. No registration, social login, recovery, theme control, illustration, or invented brand mark.

After success, navigate to /bookmarks. Invalid credentials preserve the username, clear or retain the password according to security implementation, focus the error summary, and expose it with role=alert. Unauthenticated protected routes redirect here; logout returns here.

### 4.2 Shell

The shared protected shell contains the 256/64px sidebar, 56px top bar, workspace switcher, seven-section navigation, separated Settings link, page title/context action, operator menu, and Russian logout action. The workspace switcher sits in the sidebar header; the top bar's right side hosts the theme switcher (v2.2, §0.1 Q-2) and the operator menu — an avatar-initial-plus-username trigger opening a dropdown with the operator's username, a fixed "Оператор" label, and the Russian logout action.

Workspace switching navigates the current tab, without a full-page reload, to the root of the same section in the selected workspace (`/w/<slug>/<section>`). All seven sections, Settings, webhook tokens, selected detail, local provider-resource bindings, mock state, caches, and cursors follow. The URL change remounts the keyed workspace boundary, which discards the previous workspace's selected binding/detail and client state; other tabs keep their workspace. Switcher entries are menu items rendered as links, so each can also open in a new tab. A switcher entry is a link, so the switcher shows a link-navigation pending state on the selected entry until the target page renders, and empty-membership handling. The top bar action belongs to the current page and collapses to a labeled or icon-plus-label mobile control without losing its accessible name.

**Workspace not found (AC-WS-013):** a `/w/<slug>/...` request whose slug is unknown or names a workspace the operator is not a member of renders one 404 page for both cases. The page has no shell (no sidebar, top bar, or workspace switcher) and no workspace data. Its heading and text are localized and do not say whether the workspace exists. It offers a link to `/`, which redirects to the last-used workspace. On render, focus moves to the heading.

### 4.3 Settings utility

Routes: /settings, /settings/workspace, and /settings/webhooks.

/settings remains a compact utility hub with two active cards/links: Workspace → /settings/workspace and Webhooks → /settings/webhooks. Neither card is disabled or a placeholder.

Workspace settings provide complete CRUD and membership management: create, rename, delete, list members, add an existing operator, create an invite-only operator, and remove a member. Creating a workspace from Settings navigates the tab to `/w/<new slug>/settings/workspace`; creating one from the workspace switcher navigates to `/w/<new slug>/management`. Removing yourself from the workspace shown in the tab navigates to `/`, which redirects to the last-used workspace. The locale prefix is kept in all three cases. Workspace deletion sits in a visually separated danger zone, requires explicit confirmation, states that workspace-scoped database content is removed, and states that provider/external resources are not removed. If the workspace shown in the tab is deleted, the tab navigates to `/`, which redirects to the last-used workspace or, when no membership remains, reaches the permitted selection/login flow.

Workspace-wide webhook-token settings are active, not a placeholder. They retain the legacy null-channel list/create/one-time reveal/copy/revoke flow and never expose channel-scoped credentials. Channel-scoped webhooks are managed inside the owning channel's settings (§5.5). Never reveal a stored secret again. Use Russian labels; token values and API examples are monospace. Both token families follow the active workspace.

**API-token permissions — Assistant configuration (shipped, slices C1 and C2, 2026-12-14):** the permission picker of the create and edit token dialogs gains one group after the data groups, titled «Конфигурация ассистента» (en "Assistant configuration", lv "Asistenta konfigurācija"), with the key `scopeGroupAgents`. It has two choices: read ("Search and read", the shared `scopeAccessRead` label, `agents:read`) and "Create and edit agents within this token's permissions" (`agents:write`). Ticking write also ticks read, because a write needs read; unticking read unticks write. A hint under the group reads: "Never given to an in-app agent. Editing requires read. Apps, MCP servers and their access are changed only here." The group follows the nested-fieldset pattern of the other groups, so its legend names the checkboxes (§5.4 Messages precedent). In the permissions and revoke dialogs a line under the picker lists the agents the token has changed (`tokenEditedAgents`; the list is a hint, and a failed read shows no line): "Agents this token has changed: {list}. Revoking the token does not undo those changes. Rotating starts a new list." Trace: AC-AGT-015, AC-AGT-019, AC-AGT-021. Details of the agent side are in §5.9.

**Outgoing webhooks — delivery format (2026-08-02):** the create/edit dialog at /settings/outgoing-webhooks carries a «Формат доставки» select with three options — Inspoter, Discord, Discord Webhook Events — and a one-line hint under it that changes with the selection, so the operator never has to open the spec to know what goes on the wire. The list marks any non-default format with a badge beside the name. `DISCORD_EVENTS` additionally reveals the Ed25519 public key: once in the creation result next to the signing secret, and permanently in the edit dialog, both as monospace text explicitly labeled as _not_ a secret — the receiver has to be able to read it back. A webhook the scheduler disabled after repeated failures shows its disabled state plus a short reason line with the failure count; re-enabling is a deliberate operator action and clears that counter.

### 4.4 Shared states

Every data surface implements:

- Initial loading: layout-matched skeleton, aria-busy on the region, Russian status text for assistive technology.
- Empty dataset: explanation and only an in-scope next action.
- No results: distinct from empty; preserve filters and provide clear/reset action.
- Error: concise Russian cause when known and an explicit Повторить action.
- Partial provider error: local error and retry beside that provider; healthy providers remain usable.
- Mutation pending: disable only the affected control/record, retain confirmed data, and expose progress.
- Success: concise Russian toast after confirmed persistence.
- Mutation failure: inline or toast error near the action; no false optimistic success.
- Disabled: visible reason when non-obvious.
- Pagination: bounded server page, current-page semantics, disabled ends, and Russian count/position text.

### 4.5 One resource, one entry

A workspace may hold several credentials that reach the same real resource: two tokens for one Hetzner project, a second Cloudflare token for an account that already has one, the same mailbox connected twice. Credentials are deliberately not deduplicated by their secret — two different tokens can legitimately reach the same resource, and the same token can be reissued — so identity is the resource itself, never the credential that surfaced it.

Every listing therefore shows one entry per resource:

- **Servers** (§5.3): identity is the provider-reported primary IPv4, falling back to provider type plus remote id while the address is unknown. Two entries would offer two power buttons for one machine, and acting through one would leave the other reporting a stale status. Of several rows for one machine, the one carrying the metrics agent's snapshot survives, so collapsing never hides live metrics; otherwise the oldest row stays.
- **Domains** (§5.2): identity is provider type plus zone name. The surviving row states how many further credentials hold the zone, because only one of two accounts is authoritative and the operator must know where an edit lands.
- **Mail accounts** (§5.4): one mailbox is one account, so connecting an address that already exists on the same IMAP host is refused at the source rather than collapsed on read — two accounts would sync every message twice and then drift.

Where duplicates are collapsed on read, the underlying bindings are untouched: removing a credential is an explicit operator action, never a side effect of opening a list.

## 5. Product-section specifications

Each following chapter is complete and normative. Its acceptance checks supplement, and never replace, the cited PRD ACs.

## 5.0 Dashboards (widget boards, 2026-07-30)

**Route and scope:** /dashboards (router) and /dashboards/[id] (board); active-workspace content, shared by every member. Trace: AC-DSH-001..018.

**Layout/content:** page header with the board's name and, once two or more boards exist, a wrapping row of board links below it (the start board carries a home glyph with an accessible name, never colour alone). Header actions: «Редактировать» / «Готово», «Добавить виджет» (edit mode only), and a board action menu (create, rename, make start page, delete). The board itself is a 12-column grid of `--dashboard-row-height` rows. Each tile is a bordered card: header with the kind's outline Remix icon, the resolved title, and either the actions menu (edit mode) or a link into the widget's own section (view mode); below it a scrollable body that is a container-query context, so a widget adapts to its own tile width rather than the viewport.

**Widget catalogue (11 kinds):** Часы и дата, Погода, Календарь, Заметка, Закладки, Статусы сервисов, Метрики серверов, Почта, Сообщения, Оповещения, Логи. Each kind declares a default and minimum size plus its own maximum width; every kind may grow vertically to the shared 20-row board limit, independent of neighbouring tile heights. The picker lists kind name plus one sentence of purpose.

**Сообщения widget:** its settings hold one selection, not a mode switch — a «Категория» select defaulting to «Все категории», plus a checkbox list of channels narrowed to the chosen category; ticked channels win, an untouched list means the whole category, and neither means every channel. «Только непрочитанные» and the shared item-count field complete the form. Each row prints «канал · категория» with the relative time and, while unread, the same dot the mail tile uses; below it «автор: текст» clamped to two lines, with «Без автора» / «Без текста» standing in for a webhook message that carries neither. A row links to `/messages?channel=…`, which preselects that channel; a stale id falls back to the section's first channel rather than erroring.

**Actions:** create/rename/delete a board; pin one board as the workspace start page; add a widget from the catalogue (the new tile's settings open immediately, so a widget that needs input is never left as an error card); configure or remove a widget; move a tile by dragging its handle; resize a tile from the corner grip by pointer or arrow keys. Drag and resize exist **only** in edit mode — in view mode tiles stay interactive and cannot be nudged by a stray press. A displaced tile is pushed down and freed space is pulled up, so the grid never keeps a floating hole. Every layout change persists immediately and optimistically; a failed save reverts the tile and shows a notice.

**Data freshness:** widget payloads refresh once a minute in one request per board, paused while the tab is hidden. The header states the last refresh time once a refresh has happened. A failed refresh is silent — the tile keeps its previous value and the next tick retries.

**States:** matched skeleton (board links row plus tiles at their default spans); no-boards empty state with «Создать дашборд»; empty-board state with «Добавить первый виджет»; per-widget error card («Данные недоступны» plus the cause) that never takes down its neighbours; per-widget empty copy that explains the emptiness instead of rendering blank; local form validation in the board and widget dialogs; confirmed board deletion stating that section data is untouched.

**Mobile:** below 640px the grid collapses to one column in reading order, every tile spans the full width, and layout editing is unavailable with an explicit note saying so. Dialogs become sheets. No horizontal overflow at 375px.

**Accessibility:** each tile is a labelled `section`; its drag handle, actions menu, and resize grip are separate focus stops with non-generic Russian accessible names that include the widget's title. The resize grip is a real button — arrow keys resize one cell per press through the same path the pointer uses, so a board can be arranged without a pointer. The clock does not announce every tick. The calendar exposes highlighted days as focusable tooltip triggers and prints the same per-day counts as a list below. A list row containing alerts is a locale-aware link to `/alerts?date=YYYY-MM-DD`; Alerts renders that UTC day as a visible date filter, so following the link never lands on an unexplained hidden subset.

**Acceptance:** board CRUD, start-page pinning, and the landing behaviour satisfy AC-DSH-001..006; adding, configuring, and removing widgets satisfies AC-DSH-007..010; pointer and keyboard layout changes and their persistence satisfy AC-DSH-011..014; per-widget failure isolation and refresh behaviour satisfy AC-DSH-015..016; the responsive collapse and edit-mode lockout satisfy AC-DSH-017..018; Russian-copy, Remix-only, 375px, and 1440px checks succeed.

**Exclusions:** per-operator private boards, drag-reordering of the board links, sharing or public boards, an iframe/embed widget, cross-month calendar navigation, and any widget that would need a second outbound integration (weather's Open-Meteo call is the only one).

## 5.1 Bookmarks

**Route and scope:** /bookmarks; active-workspace content. Trace: AC-BM-001..034, AC-WS-010..011.

**Layout/content:** page header plus primary Добавить закладку action; below it, a labeled search input (visible only once at least one category exists) filters the loaded categories/bookmarks client-side; category sections with name, count, category menu, and bookmark grid. Each card shows an outline Remix icon or deterministic non-emoji fallback, name, description when present, and domain/URL context. Empty description must not reserve a blank block. A bookmark may optionally carry one of three brand accent-color tones (applied to its icon tile in place of the deterministic fallback tone); an accessible swatch picker in the create/edit form includes a "no color" option that reverts to the fallback. A category may also act as a group containing one level of nested subcategories — see §5.1.1.

**Actions:** create/rename/delete category; create/edit/move/delete bookmark; confirmed destructive actions; activating a bookmark opens its valid HTTP/HTTPS URL in a new tab; filter the visible bookmarks by a client-only, case-insensitive text query matched against name, description, and URL, with a one-click action to clear the query and restore the full list. Forms validate required name and URL before submit. A category or bookmark can be reordered via a dedicated drag handle, by pointer drag or by keyboard (focus the handle, pick up, move, drop); dragging a bookmark across categories both repositions and reassigns it. In the create/edit form, an optional favicon-suggest control queries a fixed third-party favicon service using only the entered URL's hostname and, on success, populates the icon field with the suggestion (still editable/clearable before submit); on failure it leaves the icon field unchanged and shows a non-blocking notice. The category create/edit form also carries a "Родительская категория" select for assigning/clearing one level of subcategory nesting — see §5.1.1.

**States:** matched skeleton; first-category empty state (no categories at all); explicit initial-load error with Повторить; local form validation; local pending; success toast; mutation failure without removing confirmed cards; distinct no-results state when an active search query matches zero bookmarks (separate from the first-category empty state, with a "Сбросить поиск" action that clears the query). The search input itself is only rendered once at least one category exists.

**Mobile:** one-column category and card stack at 375px; category actions remain visible and operable; the search input remains visible above the fold at both 375px and 1440px without scrolling; create/edit dialogs become sheets; long URLs wrap or truncate without body overflow. Nested subcategory sections stack in the same single-column flow — see §5.1.1.

**Accessibility:** category headings structure the page; card link and edit/menu controls are separate focus stops; destructive dialogs trap/restore focus; fallback icon has no redundant spoken text; the search input has a real associated `<label>` ("Поиск закладок"); an `aria-live="polite"` `role="status"` region announces the filtered result count (e.g. "Найдено 3 закладки" / "Ничего не найдено") while a query is active and stays silent when the query is empty. Each category and bookmark exposes a separate, keyboard-operable drag-handle focus stop (distinct from the card link and the action-menu trigger) with a non-generic Russian accessible name; drag handles are inert (no pointer or keyboard operation) while a search query is active, since reordering a filtered subset would corrupt the true order of hidden items. Subcategory headings are one rank below their parent category's heading — see §5.1.1.

**Acceptance:** CRUD and cascade behavior satisfy AC-BM-001..010; icon/fallback satisfies AC-BM-011 without decorative emoji; grouping/new-tab behavior satisfies AC-BM-012..014; optional accent-color selection, tile rendering, clear-to-fallback, and non-color-only swatch names satisfy AC-BM-015..018; client-only search filtering, the no-results state with its clear action, and the no-search-input-when-empty rule satisfy AC-BM-019..021; drag-and-drop reordering of categories and of bookmarks within and across categories, including full keyboard operability, satisfies AC-BM-022..025; opt-in favicon suggestion sourced from a fixed third-party service and the broken-icon-URL fallback (never a broken image) satisfy AC-BM-026..028; one level of nested category groups, its parent-select constraints, and cascade-delete behavior satisfy AC-BM-029..034 (see §5.1.1); Russian-copy, Remix-only, 375px, and 1440px checks succeed; initial fetch failure exposes a working retry.

**Exclusions:** bulk actions, sharing controls, decorative emoji, and more than one level of category nesting (a subcategory can never itself have subcategories).

### 5.1.1 Nested category groups (Phase 4)

A category may optionally act as a group containing one level of subcategories (group → subcategory → bookmarks); a subcategory can never itself contain further subcategories — nesting is capped at exactly one level, enforced server-side and mirrored client-side.

**Layout and heading hierarchy:** a subcategory renders inside its parent category's own section, after the parent's own direct bookmark grid, under its own heading one rank below the parent's — the parent category heading is `<h2>`, each subcategory heading is `<h3>` — with its own Добавить action, its own rename/delete menu, and its own bookmark grid. No heading level is skipped between a parent and its subcategory.

**Reparenting:** assigning or clearing a subcategory's parent happens only through the category create/edit form's "Родительская категория" native select, which defaults to "— Нет (группа верхнего уровня) —" (top-level, no parent). A subcategory is never itself offered as a parent option (only top-level categories are eligible parents). A top-level category that already has one or more subcategories remains a normal, selectable parent option when creating or editing a _different_ category — the depth cap only restricts the category being edited: if it already has subcategories of its own, its own parent-category field is disabled (with an explanatory note) so it cannot be turned into someone else's subcategory, which would otherwise create a three-level chain.

**Drag-and-drop interaction:** subcategories are not drag-reorderable in this phase (no drag handle on a subcategory heading); reordering/reparenting a subcategory happens only via the parent-select above. Bookmarks nested inside a subcategory remain individually draggable/movable by pointer or keyboard exactly like any other category's bookmarks, including moves across the top-level/subcategory boundary.

**Cascade delete:** deleting a category that has subcategories warns with the combined count — its own direct bookmark count, its subcategory count, and their nested bookmark count — and confirming cascades to remove the category, its subcategories, and all bookmarks at both levels, leaving no orphans.

**Mobile:** nested subcategory sections stack in the same single-column flow as top-level categories at 375px, with a visible left indent and top divider distinguishing a subcategory's block from its parent's own content immediately above it; the extra nesting level introduces no additional horizontal scrolling or body overflow at either 375px or 1440px.

**Acceptance:** AC-BM-029..034.

## 5.2 Domains

**Route and scope:** /domains; exclusive local provider-resource bindings owned by the active workspace. DNS detail is selected state keyed to that workspace until routing architecture names a path. Trace: AC-DOM-001..009, AC-PROV-001..003, AC-WS-010..011, D-21/Q-13.

**Layout/content:** provider-aware inventory showing only domains bound to the active workspace, with domain name and Cloudflare, Hetzner DNS, or GoDaddy source. Selecting a domain opens that binding's DNS records with type, name, value, and TTL. Provider identity and mode/error are visible without exposing credentials.

A zone appears once, in the first credential that listed it (§4.5). Because only one of two accounts holding the same zone is authoritative, the collapse is never silent: the row carries a badge naming how many further credentials also expose it, so an operator can see that records edited here reach this row's credential and that another account holds a copy. The rule stops at the provider boundary — the same domain in Cloudflare and in GoDaddy stays two rows, since mid-migration each is managed separately and hiding one would remove all access to it.

**Actions:** select domain; refresh one provider; create/edit/delete a DNS record with confirmation for delete. Validate type-specific name/value and TTL before provider submission. Refresh and mutation errors are provider-local.

**States:** inventory skeleton; no configured/returned domains; DNS empty state; per-provider error with Повторить; healthy-provider content retained; record form pending/error; provider-rejected mutations retain confirmed state.

**Mobile:** inventory and DNS records become stacked labeled records. DNS detail uses a full-height sheet or replacement view with a clear Назад control. Values wrap safely; no table forces body overflow.

**Accessibility:** provider error is announced once and linked to its retry; record labels remain associated after stacking; type and status are text, not color-only; dialogs meet shared focus rules.

**Acceptance:** inventory/provider behavior satisfies AC-DOM-001..003; DNS CRUD/validation/failure satisfies AC-DOM-004..009; switching workspace loads destination-workspace bindings and clears the prior DNS selection; each provider can independently be real, mock, or errored. Foreign or missing local bindings disclose no resource and trigger no provider call.

**Exclusions:** domain registration/transfer/renewal, nameserver lifecycle, provider credential entry, bulk DNS editing, and deletion of upstream resources when a local binding or workspace is removed.

## 5.3 Servers

**Route and scope:** /servers; exclusive local provider-resource bindings owned by the active workspace. Selected server detail and pending state are keyed to that workspace. Trace: AC-SRV-001..008, AC-PROV-001..003, AC-WS-010..011, D-21/Q-13.

**Layout/content:** compact summary followed by a responsive grid showing only servers bound to the active workspace. Each card shows name, Hetzner Cloud provider, VPS type/configuration, IP, power status, and only information returned by the provider. Use semantic status tokens and Russian labels.

One machine is one card, whichever credential surfaced it (§4.5). A card carries exactly **one** resource section — provider capacity and agent-reported utilisation are the same three facts, so they never occupy two separate blocks. Row order is CPU, memory, disk, OS, location, load average, uptime, followed by a single muted right-aligned "Обновлено {time}" line when metrics have been received. Each row is one line: label, then the §2.5 utilisation meter, then the value flush right — all rows share the section's grid, so every meter starts and ends on the same vertical lines. Hosting account cards use the same row and meter for their disk and bandwidth quotas; a quota the plan does not cap has no fill level and keeps its text alone.

A hosting card states what its provider actually knows, and the row set is the same everywhere so the two provider families stay comparable. Row order is plan, disk, bandwidth, databases, email, PHP, WordPress, IP, expiry; PHP, WordPress, IP, and expiry appear only once a value exists, while disk, bandwidth, databases, and email always hold their place and show "—" when the provider is silent. Databases carry their size in the same row ("2 · 48 МБ") because the size is a detail of that count, not a separate fact, and email states its cap the same way ("3 / 5"). A dash and a zero are different claims: "—" means the number is unknown, "0" means the account has none. Hostinger cannot report filesystem usage, bandwidth, or an account IP for shared hosting — the whole API exposes those only for VPS — so those rows stay dashed there by necessity, not by omission.

- With metrics (`live` or `stale`), CPU reads "21.1% · 2 vCPU" — utilisation plus the provider's core count as a capacity tail — while memory and disk read "1.8 / 3.7 GB · 48%". Totals come from the agent, not from the plan's nominal figures, because the mounted filesystem and usable memory are the numbers an operator acts on; this also removes the contradiction of showing both 80 GB and 74.8 GB for one disk.
- Without metrics (`not_configured`) the same three rows show provider capacity alone, with no meter, alongside the existing "Мониторинг не подключён" hint and the setup action.
- An agent-only server shows its hostname row and the same metered rows; CPU omits the capacity tail, since the agent does not report a core count.

Metrics freshness stays in the header's status indicator; there is no separate "Метрики" heading, divider, or nested block.

**Server detail (/servers/[id]):** the card's name is a link to the machine's own page — the one place metric history is shown. The header carries «К серверам», the server name, its address (IP for a provider server, hostname for an agent-only one), the same status and metrics indicators as the card, the same power actions, and «Настроить мониторинг» when no agent reports. A summary block restates the card's facts as a labelled grid (type, OS, location, CPU, memory, disk, load, uptime, «Обновлено») without repeating the address the header already gives.

Below it, «История метрик» offers one range at a time — 24 часа, 2 суток, 5 суток, 7 суток, 30 суток — as a segmented toggle, defaulting to 24 hours and mirrored into `?range=` so a view can be linked. Four charts follow in two columns (one on narrow viewports): CPU (average plus peak), средняя нагрузка (1/5/15), память и подкачка, диск. Percentage charts fix their axis at 100 so two servers can be compared by eye; the load chart scales to its data. Reboots — a drop in reported uptime — are dashed vertical markers on the CPU chart. Hovering anywhere on a chart reads out the bucket's time and every series' value.

Colour never carries a series alone: each is named in a legend with «мин · сред · макс · сейчас» as text, and each chart has a text alternative naming the server. The page polls once a minute, the agent's own interval, and pauses while the tab is hidden. States: skeleton on first load; «Сервер не найден» with the way back when the machine is gone or belongs to another workspace; a retryable error for a failed load; «Нет исторических данных» when the range holds no samples, worded differently when no agent is connected at all.

**Missing data is a state, never a failure.** A server that has never reported, a range that holds no samples, a metric the agent leaves empty, a gap in the middle of a series, and an unknown `?range=` value all resolve to an ordinary rendered page: the summary states «—» where a figure is unknown, the history section states why it is empty and what to do about it, and an unknown range falls back to 24 часа. Nothing about absent data may surface as an error banner, a broken chart, or a crashed page — the day an agent is installed is exactly the day every one of these holds at once, and that day must look calm.

**Actions:** start a stopped server; stop or restart a running server; refresh inventory. Every power action opens a real modal confirmation with action, server name, consequence, cancel, and confirm. Only the affected card enters pending/polling state.

**States:** skeleton; empty inventory; full provider error with Повторить; action pending; deterministic status polling; timeout/failure with confirmed provider status; success after target status is observed.

**Mobile:** one-column cards, no duplicate wrapper/card padding, action menu contained within viewport, confirmation rendered as an accessible sheet/dialog.

**Accessibility:** action menu is keyboard-operable; confirmation traps focus, closes on Escape, restores trigger focus, and announces pending/result; status includes text.

**Acceptance:** inventory/mock/error satisfies AC-SRV-001..003; start/stop/restart and 30/30/60-second status checks satisfy AC-SRV-004..008; switching workspace loads destination-workspace bindings and clears prior selected/pending state; no other lifecycle controls render. Foreign or missing local bindings disclose no resource and trigger no provider call.

**Exclusions:** create, delete, rebuild, resize, reinstall, rescue, snapshots, volumes, networking changes, provider credential entry, and deletion of upstream servers when a local binding or workspace is removed.

## 5.4 Mail (Q-14 multi-account client)

**Route and scope:** /mail (three-pane client) and /settings/mail (account management, any workspace member); active-workspace accounts, folders, messages, and attachments. Trace: AC-MAIL-001..030, AC-WS-011.

**Layout/content (lg and up):** three columns — a 220px sidebar, a 420px message list, and a flexible reading pane.

- **Sidebar:** «Написать» primary action; account switcher («Почтовый аккаунт» select; the webhook mailbox carries a «Системный» badge); on first load it selects the workspace's persisted default mailbox, falling back to the first IMAP account and then the webhook mailbox only for legacy/unconfigured data. «Синхронизировать» has pending state «Синхронизация…» and error state «Ошибка синхронизации»; «Папки» lists Russian special-use names (Входящие, Отправленные, Черновики, Корзина, Спам, Архив) and unread badges (aria-label «Непрочитанных: N»); footer link «Управление аккаунтами» → /settings/mail. Workspaces without an IMAP account show the hint «Добавьте IMAP-аккаунт, чтобы писать письма».
- **Message list:** search («Поиск по теме или отправителю...»), «Только непрочитанные» toggle, sort order («Сначала новые» / «Сначала старые»), keyset pagination footer. Rows show an initials avatar (deterministic oklch hash tone), sender, relative ru-RU time, subject (bold + unread dot for unread, indicator «Непрочитанное»), snippet, and an attachment glyph («Есть вложения»).
- **Reading pane:** header with subject, sender, recipients, ru-RU timestamp; action bar Ответить / Переслать / В архив / Удалить / Прочитано; attachment chips with size and download; sanitized body. Empty selection shows «Выберите письмо» / «Нажмите на письмо слева, чтобы прочитать его».

**Key behavior:**

- `/settings/mail` marks the current workspace default with a visible badge and exposes a named star action on every other mailbox. Setting one mailbox clears the previous flag atomically; deleting the default promotes the oldest remaining IMAP account, or the webhook mailbox when none remains.
- Opening an unread message optimistically marks it read (auto-PATCH) and decrements the folder badge (AC-MAIL-018/021).
- «Удалить» is trash-first; inside Корзина it opens the confirm dialog «Удалить навсегда?» with Отмена/Удалить (AC-MAIL-019).
- HTML bodies render only through DOMPurify sanitization (no styles/forms/inputs; links open in a new tab with rel=noopener); otherwise plain text in a preformatted block.
- Attachment download goes fetch-as-blob through the feature api.ts (the workspace header cannot be sent via a bare `<a>`), with the toast «Не удалось скачать вложение. Попробуйте снова.» on failure.
- Compose dialog (по образцу provider-credential-dialog): titles «Новое письмо» / «Ответить» / «Переслать письмо»; fields Кому (chips, placeholder «адрес@example.ru, адрес2@example.ru»), Копия, Скрытая копия, Тема, Текст письма (plain-text textarea); validation «Укажите хотя бы одного получателя.», «Тема обязательна.», «Текст письма обязателен.»; submit «Отправить»; success toast «Письмо отправлено», failure «Не удалось отправить письмо. Попробуйте снова.». Reply prefills Re: + цитату, forward — Fwd: + цитату.
- Action/sync toasts: «Синхронизация завершена.», «Синхронизация уже выполняется.», «Письмо перемещено в корзину», «Письмо удалено», «Письмо перемещено в архив», and matching «Не удалось …. Попробуйте снова.» failures for load/read/move/delete/sync.

**/settings/mail (owner-only mutations):** card on /settings («Почтовые аккаунты»); page header «Почтовые аккаунты» with «Назад к настройкам»; accounts table (name, email, host, status, last sync) with Изменить/Удалить (confirm «Удалить»/«Удаление…»); dialog «Добавить аккаунт» with Название, Рабочая почта, IMAP/SMTP servers and Порт fields (validation «Порт должен быть в диапазоне 1–65535.»), Логин, password (edit placeholder «Оставьте пустым, чтобы не менять»), the hint «Используйте пароль приложения, а не основной пароль почты.», «Проверить подключение» (per-protocol errors «Не удалось подключиться к IMAP-серверу.» / «Не удалось подключиться к SMTP-серверу.»), and «Сохранить» with toasts «Аккаунт сохранён.» / «Аккаунт удалён.». Empty state: «Нет почтовых аккаунтов» + «Подключите IMAP/SMTP-ящик, чтобы получать и отправлять почту из панели.». One mailbox is one account (§4.5): saving an address that another account already holds on the same IMAP host — regardless of display name, app password, or letter case — is refused with «Этот ящик уже подключён. Измените существующий аккаунт, а не добавляйте его второй раз.» beside the form, and the same rule guards moving an existing account onto a taken mailbox. Trace: AC-MAIL-007..011.

**States:** skeletons for sidebar/list/pane; empty webhook mailbox with a webhook curl hint («Входящая почта пока отсутствует» / «Отправьте первое письмо через webhook:»); empty folder («Нет писем» / «В этой папке пока пусто.»); no filter results («Ничего не найдено» / «Нет писем, соответствующих текущим фильтрам.»); load errors with Повторить («Не удалось загрузить почту», «Не удалось загрузить письма. Попробуйте снова.», «Не удалось загрузить папки. Попробуйте снова.», «Не удалось загрузить почтовые аккаунты. Попробуйте снова.»); sync busy → 409 toast; pagination boundaries.

**Mobile:** panels swap in place (list ↔ reading pane) without new routes; the sidebar moves into a left Sheet titled «Аккаунты и папки»; the reading pane provides a Назад control back to the list; controls wrap without body overflow at 375px.

**Accessibility:** each list row is one named activation target; unread state is conveyed by text («Непрочитанное»), not color alone; the list region is labeled «Список писем»; folder badges expose «Непрочитанных: N»; dialogs (compose, delete-confirm, account form) trap and restore focus; attachment downloads expose «Скачивание вложения»; dates use ru-RU 24-hour text; axe reports no serious/critical violations on /mail (e2e/mail-client.spec.ts).

### 5.4.1 Inspoter labels in the list and sidebar (Q-15 current)

- Subject remains first in each existing message-row activation button. Applied
  label chips follow it in the same truncating line and are noninteractive, so
  they never create nested controls or intercept row activation.
- Desktop list shows at most two chips; narrow/mobile list shows one. Remaining
  labels collapse to a compact `+N` text indicator. Chip names truncate inside
  their own bounded width, while complete names are exposed to assistive
  technology and included in the row's accessible name. Subject keeps its own
  truncation priority. The 375px list must not create page-body overflow.
- Chips use flat, border-defined small-label styling from the Inspot design
  system. `SLATE`, `RED`, `AMBER`, `GREEN`, `BLUE`, and `VIOLET` map to restrained
  tint/border variants derived from the product color tokens rather than default
  Tailwind hues: `RED` is `--action-primary` (the same red as primary buttons),
  `AMBER` the amber status hue, `GREEN` the teal accent (shown as «Бирюзовый» /
  “Teal”), `SLATE` the neutral foreground ink; `BLUE` and `VIOLET` have no token
  of their own and sit on the same lightness/chroma band. Visible label text is
  always present, so color never carries identity alone.
- A **Labels** section appears below folders in both desktop sidebar and existing
  mobile Mail sheet. Selecting one label preserves current account, folder,
  unread, query, and sort facets. **All labels** clears only `labelId`. Any label
  change resets pagination and selected detail; account/workspace changes reset
  the label facet when its id is invalid for the new scope.
- Active-workspace members see **Manage labels** in the Mail header beside filter
  management. Its responsive dialog provides standalone create, rename,
  recolor, keyboard move-up/down, and confirmed safe-delete controls. Every
  color choice shows a visible localized name and swatch; a live chip preview
  reinforces the result without making color the label's only identity.
  Successful mutations refresh the sidebar, message list, and open detail. If
  the active label is deleted, the label facet clears before the list reloads.
  The same workspace-membership boundary protects definition management.

### 5.4.2 Reading-pane controls and label picker (Q-15 current)

- Reading pane shows complete applied-label set without list overflow limits.
  A keyboard-accessible label picker lets owners and members add or remove
  existing labels. Trigger exposes expanded state; focus enters the search/list;
  Arrow keys move options, Enter/Space toggles, Escape closes, and focus returns
  to trigger. Pending mutations disable only the affected option, preserve last
  confirmed state on failure, and expose localized loading/error feedback.
- Every active-workspace member sees **Filter messages like this**. Invoking the
  action opens a dialog prefilled with current account and
  sender; sender remains editable. The dialog permits selecting a target label or
  creating one inline, entering a rule name, editing subject substring, and
  selecting the initially unchecked **Apply to existing mail** option.
- Dialog uses existing modal surface/elevation, traps focus, stays within mobile
  viewport with an internally scrolling body, keeps actions visible, and restores
  focus to opener on cancel, success, or error-close. Validation stays beside
  fields; submit exposes pending state; a recoverable API error leaves input
  intact. Successful save closes dialog, announces localized feedback, refreshes
  labels/rules, and allows the next matching message row to show its chip.
- Inline label creation obeys the same 40-character validation, normalized-name
  conflict feedback, color choices, and owner authorization as label management.
  It does not imply Gmail/IMAP label creation.
- When historical application is selected, rule management exposes the latest
  run with localized `PENDING`, `RUNNING`, `COMPLETED`, or `FAILED` text,
  processed/matched counts, and an `aria-live` status region. Active runs poll
  serially every two seconds for at most 60 requests, then pause with an explicit
  refresh action. Polling stops immediately on a terminal state or failed
  request. Only `FAILED` runs expose retry; retry restarts a fresh bounded
  polling window and preserves committed progress.

### 5.4.3 Localization and responsive/keyboard acceptance

All label/rule names supplied by operators remain verbatim content. Every UI
label, description, validation message, empty/loading state, conflict/error code
message, success announcement, `+N` accessible expansion, and picker/dialog
instruction is localized in `src/messages/en/mail.json`,
`src/messages/ru/mail.json`, and `src/messages/lv/mail.json`. English remains
default; changing locale does not change matching semantics or stored operator
content.

At 375px, 420px, and 1440px, sidebar/sheet, list, reading pane, picker, and rule
dialog remain reachable without horizontal body scrolling. Tab order follows
visual order; row activation, label picker, and dialogs work without pointer
input. Closing a sheet, picker, or dialog restores focus to its exact opener.

**Acceptance:** list/detail/filter/sort/pagination satisfy AC-MAIL-001..005; webhook ingest visibility satisfies AC-MAIL-006 (system mailbox); account management satisfies AC-MAIL-007..011; sync behavior satisfies AC-MAIL-012..017; actions satisfy AC-MAIL-018..021; compose/reply/forward satisfy AC-MAIL-022..025; attachments satisfy AC-MAIL-026..028; folders/account switching satisfies AC-MAIL-029..030; label/rule interactions above satisfy AC-MAIL-031..045 as their planned phases ship.

**Exclusions:** rich-text (HTML) composition, forwarding attachments, OAuth account linking, POP3, provider-side Gmail/IMAP labels, nested/private labels, regex/OR/body matching, and filter actions other than applying one local label (PRD §3.4 Known Limitations).

## 5.5 Messages

**Route and scope:** /messages; active-workspace content. Trace: AC-MSG-001..007, AC-MSG-009..014; AC-MSG-008 is inactive.

**Layout/content:** desktop uses category/channel navigation, a selected-channel header, a chronological server-paginated feed, and a composer anchored after the feed. When the current selection is missing, select the first available channel. Each record renders one text label: `OPERATOR` → «Оператор», `WEBHOOK` → «Внешний источник», `AGENT` → «Агент» (a message written through the token API of FR-MSG-004, authored by the token's name unless the caller supplied one), `LEGACY`/missing → «Источник не определён»; author is the immutable display-name snapshot. A record whose sender supplied `avatar_url` shows that image in place of the generated initials tile; any non-`http(s)` value falls back to the tile.

**Embed cards (2026-08-02):** a record ingested through the Discord-compatible route (§6.4 of architecture, `specs/discord-webhook-compatibility.md`) may carry up to ten embeds, rendered under the message text as bordered cards. Each card shows a 4px accent bar coloured from the embed's `color` integer (a neutral token when absent or unusable), then author, linked title, description, an inline/full-width field grid, image, and a footer line joining footer text and timestamp. Text stays selectable and wraps; nothing is colour-only. Sender-supplied URLs become links or image sources **only** when they are `http(s)`, and links carry `rel="noopener noreferrer"`; an unparseable embed timestamp renders nothing rather than «Invalid Date». A message may legitimately have empty content and only embeds — the text paragraph is then omitted, not rendered blank. The `thumbnail` slot is deliberately not rendered: Discord floats it beside the description, which fights the single-column feed.

**Actions:** create and rename categories/channels; delete either only after explicit confirmation; select channel; prepend older pages through «Загрузить предыдущие» while preserving scroll position; submit non-empty operator text to an existing channel. A confirmed send explicitly refetches the feed and clears the draft; a failed send retains the draft. The composer uses a labeled multiline textarea and Отправить button; Ctrl+Enter submits while Enter inserts a newline. No attachment affordance exists.

**Channel settings:** both the channel-row action menu and selected-channel header expose «Настройки канала». The dialog has «Обзор» for rename/delete and «Вебхуки» with independent loading, empty, error/retry, create, list, and revoke states. Creation accepts a 1–80-character name and transiently shows three same-origin values built from the one credential: the native tokenized URL, a ready cURL, and the Discord-compatible URL («Discord-совместимый URL») with one sentence explaining that it replaces a `discord.com` link and accepts `content`, `embeds`, `username` and `avatar_url`. Each has its own labeled copy control; copy success/fallback is explicit and the warning states that closing the dialog destroys the only reveal. No URL is ever placed in toast text or browser storage — the Discord form carries the same secret and the same handling rules as the native one. Revocation requires destructive confirmation, is irreversible, and updates only the affected row. Closing settings restores focus to a settings trigger for that channel.

**States:** navigation/feed skeletons; no categories; category with no channels; selected empty channel; no selection; page loading; compose pending; empty-content validation; missing-channel rejection; persistence failure. Do not insert a sent record until persistence is confirmed; on failure retain draft and confirmed feed.

**Mobile:** category/channel navigation is one Sheet (no duplicate Select); selected channel occupies the page; compose remains visible without covering content. Feed records and controls wrap without overflow. Row actions are visible on touch sizes and keyboard-reachable rather than hover-only.

**Accessibility:** category disclosures expose aria-expanded and controls; selected channel uses aria-current; new confirmed messages use a polite live region without stealing focus; origin is text, not color-only; composer has label, error association, and keyboard submission help.

**Acceptance:** structure/feed/pagination satisfy AC-MSG-001..007; real compose, exactly-one persistence, attribution, origin visibility, validation, missing channel, and failure behavior satisfy AC-MSG-009..014. Ingested and operator records are distinguishable in the same feed. No auto-create, attachment, or emoji UI renders.

**Exclusions:** auto-created channels, file attachments, reactions, decorative emoji, typing indicators/presence, message edit/delete, threads, realtime push, calls, and false demo submission. Discord **wire** compatibility is no longer an exclusion (2026-08-02): the ingress route accepts Discord payloads and the feed renders their embeds. What stays excluded is Discord's _interaction_ surface — the fields listed as accepted-and-ignored in `specs/discord-webhook-compatibility.md` §8 (components, polls, threads, attachments) render nothing.

## 5.6 Logs

**Route and scope:** /logs; active-workspace, read-only records created by ingest. Trace: AC-LOG-001..005, AC-WS-011.

**Layout/content:** compact filters above a server-paginated chronological list/table with timestamp, level, source, and message. A row may disclose structured detail; JSON and identifiers are monospace. Severity uses semantic tokens.

**Actions:** filter by level, source, and text; sort timestamp ascending/descending; paginate; expand/collapse detail; clear filters. No record mutation.

**States:** skeleton; empty log store; no results; fetch error with Повторить; page/filter pending; expandable detail unavailable. Newly ingested records become observable after refresh/navigation.

**Mobile:** table transforms to stacked labeled records; filters stack; long source/message/JSON wraps inside the record; expansion does not shift focus unexpectedly.

**Accessibility:** expansion is a button with aria-expanded and controlled-region linkage; every row action has a visible focus ring; level is visible text; updated result count is announced politely.

**Acceptance:** view/filter/sort/pagination satisfies AC-LOG-001..004; ingested record visibility satisfies AC-LOG-005 without a new ingest-management UI; critical color comes only from semantic tokens; Russian-copy and focus checks cover collapsed and expanded states.

**Exclusions:** live tail, saved searches, export, deletion, retention controls, and ingest administration.

## 5.7 Alerts

**Route and scope:** /alerts; active-workspace records and categories. Trace: AC-ALR-001..008, AC-WS-011.

**Layout/content:** category management plus a server-paginated alert list. Each record shows category, severity, source, message, and timestamp. Filters cover category, severity, and text; sorting covers supported timestamp/severity order.

**Actions:** create/rename category; delete a category only after explicit confirmation while preserving the no-orphan invariant; filter, sort, paginate, clear filters; delete an existing alert after explicit confirmation. No acknowledge or resolve action appears.

**States:** skeleton; empty alert store; no results; fetch error with Повторить; category mutation pending/error; alert-delete pending/error/success; pagination boundaries. Ingested records become observable after refresh/navigation.

**Mobile:** filters and header actions stack; alert table becomes labeled records; category management and delete confirmation use sheets/dialogs; header cannot overflow at 375px.

**Accessibility:** severity has text; delete button names the alert context; confirmation traps/restores focus; results and deletion are announced; date uses ru-RU.

**Acceptance:** category behavior satisfies AC-ALR-001..002; list/filter/sort/pagination satisfies AC-ALR-003..006; ingest visibility satisfies AC-ALR-007; confirmed deletion and absence of acknowledge/resolve satisfy AC-ALR-008.

**Exclusions:** acknowledge, resolve, mute, snooze, escalation workflow, outbound notification setup, and ingest administration.

## 5.8 Assistant access to self-hosted apps and MCP servers (PLANNED, 2026-12-12)

**Route and scope:** /settings/integrations (connections and MCP servers) and /agents/[id] (the agent's grant); active-workspace records. Trace: AC-AGT-009..014, D-25. Not implemented; the design is `docs/plans/agent-app-integrations-and-mcp-client.md` and every capability starts off.

**Assistant access (app-connection dialog):** one select, "Assistant access", with Off, Read, and Read and write; the default is Off. Read and write appears only for an app that has write tools; for any other app the select stops at Read. A Seerr connection shows a warning beside the select: a request the assistant makes is made under the connection's admin key.

**Agent grant (agent detail):** a "Self-hosted apps" row in the scope list with Read and Write choices, where Write implies Read. Below it, an "Apps this agent may use" multi-select that lists only connections whose Assistant access is not Off and starts empty; an empty selection means no app is reachable.

**MCP servers (/settings/integrations):** a section beside the app connections. Add and edit a server (label, prefix, URL, token); the token is never shown again after saving. A "Check / Refresh tools" button discovers the server's tools on demand. Each tool row has an enable toggle and a Read or Write class, both off by default. When a tool's name, description or schema changes after it was enabled, the row shows a "changed" state and the tool stays disabled until the operator enables it again. Descriptions supplied by a server are labelled as text from the server and are never presented as Inspoter copy.

**Combination warning:** an agent that holds an untrusted-content scope (`mail:read`, `messages:read`, `logs:read`) together with an external write shows a warning on the agent. It informs and does not block (D-25).

**States:** per-connection and per-server pending, error and unreachable states reuse the existing integrations dialog patterns; a server with no discovered tools shows an empty state that points to "Check / Refresh tools".

**Accessibility and mobile:** the selects and toggles are native or labelled controls with visible names; the "changed" state is text, not colour alone. Dialogs become sheets below 640px, as elsewhere.

**Acceptance:** the access levels and the agent grant satisfy AC-AGT-009..010; the per-tool enable and the "changed" state satisfy AC-AGT-012.

## 5.9 Unreviewed token edits on agents (shipped, slice C2, 2026-12-14)

**Route and scope:** /agents/[id] (card and dialogs), /agents chat (`chats-view`, new chat and open conversation), and the agent, Access and schedule dialogs; active-workspace records. Trace: AC-AGT-019, D-26. Shipped in slice C2; the design is `docs/plans/agent-config-via-mcp-and-api.md` §5.f and §7.2.

**Banner on the agent card:** when an API token created the agent or changed its name or instructions and an operator has not reviewed them, the card shows a warning notice with an alert icon (`tokenEditBannerLabel`, "Unreviewed API token edit", as its accessible name): "Instructions changed by token {name} on {date}, not reviewed" (`tokenEditBanner`; when the token no longer exists, "Instructions changed by an API token on {date}, not reviewed", `tokenEditBannerUnknownToken`), with a "Mark reviewed" button beside it (`markTokenEditReviewed`; ru «Отметить как просмотренное», lv «Atzīmēt kā pārskatītu»; on success the toast `tokenEditReviewedToast`, "Marked as reviewed"). "Mark reviewed" clears the notice; it is the only control that does so besides saving changed instructions. Renaming, pausing and saving without changes do not clear it. A note on the agent's Access card says: "API tokens can edit this agent within their own permissions. Changes to the instructions wait for your review." (`accessTokenNote`).

**Banner in the chat:** the chat shows, for the agent chosen for a new chat and for the agent of an open conversation — including a paused agent, and after the agent is changed in the selector or the conversation is reassigned — "This agent runs instructions an API token changed on {date}. They have not been reviewed." (`chatTokenEditBanner`) with an "Open agent" link to the card (`chatTokenEditOpenAgent`), under the same accessible name. The banner informs and does not block starting or continuing a chat, because the operator is present.

**Acknowledgement dialogs:** while the notice stands, an action that would let the text run with more access or on its own — widening scopes or target apps and MCP servers, resuming a paused agent, and creating or enabling a schedule — is first sent as usual; the server refuses it (409 `AGENT_TOKEN_EDIT_UNREVIEWED`) and the interface then opens an `AlertDialog` titled "This agent has an unreviewed token edit" (`confirmTokenEditTitle`) that reads: "This agent runs instructions an API token wrote. Review them before letting it run with more access or on its own." (`confirmTokenEditBody`), with Cancel and "Continue anyway" (`confirmTokenEditAction`). Confirming repeats the request once with the acknowledgement and the date of the edit that was shown; cancelling sends nothing more. The acknowledgement is single-use and does not clear the notice. The same dialog serves the agent dialog, the agent card and the schedule dialog.

**Stale edit:** if the token rewrote the instructions after the page loaded, the server refuses the acknowledgement, "Mark reviewed" or the save of the agent dialog (409). The interface shows an error toast, "The token changed this agent again. The latest version is loaded; review it before confirming." (`tokenEditChangedReload`), reloads the agent data and shows the notice with the new date. The dialog sends the date of the edit it showed (`baseTokenPromptEditAt`), so a save from a stale dialog can neither clear the notice nor approve text it never showed.

**Accessibility and mobile:** the notices are text with an icon, not colour alone, and sit in a region with an accessible name; the dialog follows the existing `AlertDialog` focus behaviour, and dialogs become sheets below 640px.

**Copy:** the English strings above are authored in `src/messages/en/agents.json` and `settings.json`; Russian and Latvian are translated with them in `src/messages/ru` and `src/messages/lv`.

**Acceptance:** the notice, "Mark reviewed" and the acknowledgement satisfy AC-AGT-019; the group in the token dialog satisfies AC-AGT-021.

## 6. Cross-cutting verification contract

Test every protected route at 375px and 1440px in the normative light theme. Verify no body-level horizontal overflow, correct 256/64/56 shell geometry, Russian visible copy, Remix-only outline icons, keyboard operability, accessible names, reduced motion, and shared states.

For Login, Shell, and Bookmarks, additionally verify WCAG 2.1 AA color contrast and focus visibility plus automated axe results with no critical violations. Extending these contrast, focus, and axe gates to other routes is recommended and non-blocking unless an approved test plan later changes their status.

Automated visible-string scanning uses only the §3 allowlist, plus technical text proven to be code/monospace. Browser coverage includes every route, dialog/sheet, menu, loading state, empty state, no-results state, error, retry, validation, toast, pagination boundary, and destructive confirmation.

For Mail, Messages, Logs, and Alerts, end-to-end ingest tests create a backend record and verify that the existing section list/feed displays it. Do not invent a separate ingest viewer, queue, activity center, or provider-control surface.

## 7. Current implementation delta for Phase 4

Snapshot basis: repository state reviewed 2026-07-14. Status is conformance against this v2.1 target, not release completion.

| Section   | Current status                                       | Already aligned                                                                                                                                                         | Required Phase 4 delta                                                                                                                                                                                  | Verification evidence                                                                                                                                                                     |
| --------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bookmarks | PARTIAL                                              | Category/bookmark CRUD, grouping, skeleton, and empty state exist.                                                                                                      | Translate all visible copy; replace mixed icons; remove emoji rendering; add explicit initial-load error/retry; verify 375px.                                                                           | src/components/bookmarks/bookmarks-board.tsx; src/components/bookmarks/bookmark-dialog.tsx; src/components/bookmarks/bookmark-icon.tsx; src/components/bookmarks/empty-state.tsx          |
| Domains   | PARTIAL                                              | Provider inventory, DNS CRUD, validation, and core states exist.                                                                                                        | Translate copy; use Remix; make refresh/error retry provider-local; retain healthy providers; remove narrow-screen overflow.                                                                            | src/components/domains/domains-view.tsx; src/components/domains/dns-records-view.tsx; src/components/domains/dns-record-dialog.tsx                                                        |
| Servers   | PARTIAL                                              | Inventory, status, permitted actions, polling, states, grid, and Remix usage are closest to target.                                                                     | Translate remaining statuses/details; replace positioned confirmation with semantic dialog/sheet and focus/Escape behavior; remove duplicate padding.                                                   | src/components/servers/servers-view.tsx                                                                                                                                                   |
| Mail      | DONE (Q-14) / DONE_AWAITING_USER_VERIFICATION (Q-15) | Full three-pane client plus labels, label filtering/picker, owner rule/run dialog, EN/RU copy, keyboard/focus behavior, bounded run polling, and retry are implemented. | Phase 5 375/420/1440px, keyboard, focus-restoration, Axe, unit, and independent UI-review evidence passes; only user verification remains.                                                              | src/components/mail/mail-client-view.tsx; mail-sidebar.tsx; message-list.tsx; message-pane.tsx; filter-rule-dialog.tsx; filter-rules-dialog.tsx; label-chip.tsx; message-label-picker.tsx |
| Messages  | CONTRADICTS                                          | Category/channel management, feed, pagination, and responsive structure exist.                                                                                          | Replace demo-only compose with persisted AC-MSG-009..014 flow; remove attachment/decorative emoji UI; add visible origin labels, disclosures, aria-current, validation, and confirmed failure behavior. | src/components/messages/messages-view.tsx; src/components/messages/channel-dialog.tsx; src/app/api/channels/[id]/messages/route.ts                                                        |
| Logs      | PARTIAL                                              | Filters, sorting, pagination, and row expansion exist.                                                                                                                  | Translate copy; replace Lucide; replace hardcoded critical color with semantic token; add visible focus and disclosure semantics; stack mobile records.                                                 | src/components/logs/logs-view.tsx                                                                                                                                                         |
| Alerts    | CONTRADICTS                                          | Category CRUD, list, filters, sorting, and pagination exist.                                                                                                            | Add confirmed alert deletion for AC-ALR-008; translate copy; replace Lucide; enforce ru-RU dates; fix narrow header; keep acknowledge/resolve absent.                                                   | src/components/alerts/alerts-view.tsx; src/components/alerts/manage-categories-dialog.tsx; src/components/alerts/delete-category-dialog.tsx                                               |

### 7.1 Shared delta

- Foundations and shell are largely aligned, and light tokens already exist in src/app/globals.css. Required work is normalization to the exact tokens and geometry in §2.
- Icon audit snapshot: 24 files import Lucide while 5 files use Remix class names. Migrate all visible feature and shared controls to Remix Icon 4.5 outline.
- English remains in workspace/settings/sidebar/logout surfaces; mixed icon systems remain in shared controls. Evidence: src/components/shell/app-sidebar.tsx, src/components/shell/workspace-switcher.tsx, src/components/workspace/rename-workspace-form.tsx, src/components/settings/webhook-tokens-view.tsx.
- Login needs the exact lowercase typographic inspoter wordmark and Russian states. Evidence: src/app/login/page.tsx and src/app/login/login-form.tsx.
- Workspace APIs include deletion, but Settings must expose it as the §4.3 danger-zone flow. Webhook tokens already have active list/create/revoke behavior and need localization/icon conformance. Evidence: src/app/api/workspaces/[id]/route.ts and src/components/settings/webhook-tokens-view.tsx.

## 8. PRD and decision traceability

| Design family                                   | Binding source                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| Seven-section shell, auth, responsive shell     | AC-SHELL-001..004; AC-AUTH-001..005                                   |
| Finite allowlist (English and Russian)          | Q-1; NFR-I18N-001                                                     |
| Required light theme                            | Q-2; NFR-THEME-001                                                    |
| Three normative design inputs                   | Q-3; NFR-DESIGN-001                                                   |
| Bookmarks                                       | AC-BM-001..014                                                        |
| Domains and provider-local resilience           | AC-DOM-001..009; AC-PROV-001..003                                     |
| Servers and only three power actions            | Q-6; AC-SRV-001..008                                                  |
| Mail multi-account client and observable ingest | Q-14 (supersedes Q-5); AC-MAIL-001..030                               |
| Mail labels and automatic label rules           | Q-15; AC-MAIL-031..045; specs/mail-label-filtering-plan.md v0.3       |
| Messages real compose and origin                | Q-4; AC-MSG-009..014                                                  |
| Messages no auto-create                         | Q-8; AC-MSG-006, AC-MSG-008 inactive, AC-MSG-013                      |
| Logs read/filter/sort and observable ingest     | docs/idea.md Logs; specs/ui.md Logs; AC-LOG-001..005                  |
| Alerts delete, no acknowledge/resolve           | Q-7; AC-ALR-001..008                                                  |
| All-content workspace switch and isolation      | AC-WS-001..015; D-21/Q-13; D-24/Q-16                                  |
| Legacy and channel-scoped webhook utilities     | AC-WH-008..009; channel-webhook amendment (2026-07-18)                |
| Observable ingest without added surface         | AC-WH-003, AC-WH-007; AC-MAIL-006; AC-MSG-005; AC-LOG-005; AC-ALR-007 |

## Appendix A — dark theme tokens, activated v2.2

Dark-token values present in specs/inspot-design/tokens/colors.css (the `.dark` block) are activated as of v2.2, per the same-change product decision recorded in the Changelog. They are already mirrored 1:1 in the app's own token file (src/app/inspot-tokens.css), applied via the `.dark` class on `<html>` when the operator selects dark theme from the top-bar switcher (§4.2). No other light-theme decision in this specification changes; the acceptance criteria in §7 continue to bind the light-theme presentation.

## Changelog

### v2.28 — 2026-12-14 (assistant configuration through an API token, shipped)

- §4.3 and §5.9 lose their PLANNED marker: slice C2 shipped the "Assistant configuration" permission group, the list of agents a token changed, the unreviewed-token-edit notice on the agent card and in the chat, "Mark reviewed", and the acknowledgement dialog. The text now follows the shipped strings (`tokenEditBanner*`, `confirmTokenEditTitle`, `confirmTokenEditBody`, `confirmTokenEditAction`, `tokenEditChangedReload`, `chatTokenEdit*`, `accessTokenNote`, `scopeAccessConfigureAgents`, `tokenEditedAgents`, `scopeGroupAgentsHint`).
- §5.9 corrected to the shipped flow: the request is sent first and the dialog opens on the server's 409, not before the request; the note sits on the Access card, not in a dialog.

### v2.27 — 2026-12-14 (assistant configuration through an API token, planned)

- §4.3: added the "Assistant configuration" permission group of the token dialog (`agents:read`, `agents:write`), its hint, and the list of agents a token changed in the permissions and revoke dialogs (PRD v3.26, FR-AGT-007, AC-AGT-015, AC-AGT-021).
- §5.9: added the unreviewed-token-edit notice on the agent card and in the chat, "Mark reviewed", the acknowledgement dialogs, and the stale-edit reload (AC-AGT-019). All of it is PLANNED; nothing is implemented.
- §5.8: its PLANNED status is out of date (shipped in v0.8.0) and was not edited here.

### v2.26 — 2026-10-12 (workspace in the URL)

- §1: login and the root entry still resolve to `/management`, which now
  redirects to `/w/<slug>/management`. Protected routes live under
  `/w/<slug>` (PRD v3.24, Q-16, AC-WS-014).
- §4.2: the workspace switcher navigates the current tab to the same section
  root of the selected workspace instead of refreshing a session-wide
  workspace, and tabs are independent (AC-WS-010, AC-WS-012). The switcher's
  layout is unchanged (`specs/ui.md:15`).
- §4.2: added the Workspace not found state (AC-WS-013); the switcher shows a
  link-navigation pending state instead of failure/retry for the old switch
  API call.
- §4.3: added the landing URLs after creating a workspace and after removing
  yourself; the shell no longer resolves another membership when the open
  workspace is deleted (the tab goes to `/`).
- §8: traceability row now AC-WS-001..015, D-24/Q-16.

### v2.25 — 2026-08-29 (design-system extraction pass)

- Extracted four shared primitives from verified 3+-site duplication in
  feature code: `ui/copy-button.tsx` (six hand-rolled clipboard buttons across
  settings/messages), `ui/refresh-button.tsx` (the outline refresh/retry
  button), `ui/meta-item.tsx` (the `dt`/`dd` fact tile used by §5.3/§5.x
  detail summaries), and `ui/entity-card-header.tsx` (the icon-tile card
  header shared by hosting/server/service cards). All callers migrated; no
  visual change beyond the shared recipes themselves.
- Consolidated datetime copies into `src/lib/format/datetime.ts` (named
  formats preserving each surface's existing output) and attachment byte
  formatting into `formatByteSize` (`src/lib/format/bytes.ts`).
- Typography: registered `text-2xs` as a utility in `globals.css` and replaced
  the 28 arbitrary sizes in feature code (`text-[0.7rem]`, `text-[11px]`, …)
  with scale tokens; motion: feature-code `duration-200`/`duration-100`
  hardcodes now use `--duration-base`/`--duration-fast`.
- Deleted the dead `ui/pagination.tsx` primitive (zero importers; shell
  pagination is the live implementation).

### v2.24 — 2026-08-25 (Latvian added as a third UI locale)

- Added Latvian (`lv`) as a third operator-selectable UI locale via the
  existing language switcher; all 25 message namespaces translated. Updates
  §0.1 Q-1, §3's allowlist scope, and §5.4.3's mail localization contract to
  cover all three locales.
- No layout, flow, or component changes: the switcher (§4.2) and its
  no-full-page-reload behavior are unchanged, and English remains the default
  locale.

### v2.23 — 2026-08-06 (messages widget on dashboards)

- §5.0: the widget catalogue grows to eleven kinds with «Сообщения». Its
  settings reuse the selection pattern «Метрики серверов» and «Статусы сервисов»
  already established — a target select plus a checkbox list — instead of adding
  a mode switch: ticked channels win over the chosen category, and an empty
  selection reads as "the whole category", so a channel created later needs no
  reconfiguration.
- A row deep-links to `/messages?channel=…`. Like the mail tile's deep link this
  is a hint: an id that no longer resolves lands on the section's usual first
  channel with no error state.
- No other §5.0 rule changes: the tile keeps the shared frame, the unread dot
  convention, the per-widget empty copy, and the 20-row vertical limit.

### v2.22 — 2026-08-05 (agent origin in the feed, Messages permissions in token settings)

- The Messages feed gains a fourth origin label: `AGENT` → «Агент», for messages
  written through the token API of FR-MSG-004. It reads as one more plain badge
  beside «Оператор» and «Внешний источник» (§5.4 keeps origin a badge, not a
  state chip), stays text rather than colour-only, and needs no new control —
  the operator only reads it.
- The API-token permission picker gains a «Сообщения» group with «Поиск и
  чтение» and «Управление и отправка», matching the existing per-domain
  read/write pairs. Its nested fieldset legend is what distinguishes its
  read checkbox from the six identically labelled ones.
- No screen, flow, or dialog is added: the management API has no UI of its own,
  and everything an agent creates through it appears in the existing sidebar,
  feed, and channel-settings surfaces exactly as operator-created records do.

### v2.21 — 2026-08-02 (Discord embeds in the feed, delivery format in settings)

- Messages renders Discord embeds as bordered cards under the message text: accent
  bar from the embed colour, author, linked title, description, field grid, image,
  and a footer joining footer text and timestamp. Sender-supplied URLs become links
  or images only when `http(s)`; a message may now legitimately have embeds and no
  text. Adds `avatar_url` as the record avatar with a fallback to the initials tile.
- Channel settings reveal a third value beside URL and cURL: the Discord-compatible
  URL, with its own copy control and the same one-reveal secret handling.
- Outgoing webhooks gain a «Формат доставки» select (Inspoter / Discord / Discord
  Webhook Events) with a per-option hint, a list badge for non-default formats, the
  Ed25519 public key surfaced as explicitly non-secret text, and a visible
  auto-disabled state with its failure count.
- Retires «Discord wire compatibility» from the §5.5 exclusion list; Discord's
  interaction surface (components, polls, threads, attachments) stays excluded.

### v2.20 — 2026-07-31 (dashboard links, vertical sizing, default mailbox)

- Raises every dashboard widget kind to the shared 20-row vertical limit while preserving kind-specific width limits; resizing still pushes and compacts neighbours through the existing grid engine.
- Makes calendar rows containing alerts locale-aware links into `/alerts?date=YYYY-MM-DD`; Alerts exposes the UTC day as a visible, clearable filter and applies the same UTC boundaries as the calendar buckets.
- Adds one workspace default mailbox, selectable from `/settings/mail`, honored by the Mail client unless an explicit valid deep link is present, and reassigned deterministically when deleted.

### v2.19 — 2026-07-30 (Dashboards: widget boards on a 12-column grid)

Adds §5.0 Dashboards and records the historical navigation decision that made
Dashboards the product home at that release. Executive Management now leads
the navigation and resolves the root entry to `/management`; this section
continues to specify the ten widget kinds, the board
links row, the explicit edit mode that gates drag and resize (view-mode tiles
stay interactive and cannot be nudged), push-down-and-compact layout behaviour,
the once-a-minute refresh that pauses on a hidden tab, per-widget error
isolation, the single-column collapse below 640px with editing disabled, and the
accessibility contract — a real resize button operable by arrow keys, separate
focus stops per tile control, and a non-interactive calendar grid whose counts
are printed as a list so they need no pointer.

### v2.18 — 2026-07-26 (Hosting cards state what the provider knows)

Records the hosting card's row contract in §5.3: a fixed order, rows that hold
their place versus rows that appear only with a value, the database size riding
in the database count row, the mailbox cap riding in the email row, and the
distinction between a dash (unknown) and a zero (none). Names the provider
limit behind the dashes on Hostinger cards — its API has no filesystem usage,
no bandwidth, and no account IP for shared hosting — so the empty rows read as
a documented boundary rather than an unfinished integration. Adds the PHP and
WordPress rows, fed by the enriched Hostinger listing.

### v2.17 — 2026-07-26 (Utilisation meter aligned with the heartbeat strips)

Rebuilds the §2.5 meter on the segmented-strip language the product already had
for service heartbeats — same 2px step, same 2px radius, same `primary-500` /
`accent-500` pair — instead of inventing a parallel one. Both halves of the
ratio now carry colour (taken terracotta, free teal) and the severity
thresholds are gone: the meter states capacity, not alarm, and a free part left
in the card's own background was invisible, which defeated the point. Twenty
cells replace ten. Adds `src/components/ui/metric-row.tsx` so a section's rows
share one grid and every meter starts and ends on the same vertical lines,
replacing the row implementation that servers and hosting each had a copy of.
Hosting disk and bandwidth quotas gain the meter.

### v2.16 — 2026-07-26 (One resource, one entry)

Adds §4.5: a workspace may hold several credentials reaching the same real
resource, so every listing shows one entry per resource and identity is the
resource, never the credential's secret — two different tokens can legitimately
reach one machine. Servers collapse by primary IPv4 (the row with the metrics
snapshot wins), domains by provider type plus zone name with a visible badge
naming how many further credentials hold the zone, and mail refuses a second
account for a mailbox already connected instead of collapsing on read. Cross-
provider zones stay separate rows: the same domain in Cloudflare and GoDaddy is
two zones managed separately. Collapsing never touches the stored bindings.

### v2.16 — 2026-07-31 (Server detail page and metric history)

Adds `/servers/[id]` to §5.3: a machine's own page with the card's facts, its
power actions, and — new to the product — charts of CPU, load, memory/swap, and
disk over 24 часа / 2 суток / 5 суток / 7 суток / 30 суток, with reboot markers
and a hover readout. Establishes the time-series chart as a shared component
built from the existing palette tokens rather than a charting dependency, and
requires every series to state min/avg/max/now as text so colour is never the
only carrier. The range lives in `?range=` so a view can be linked. Servers is
the first section with a detail route besides Services and Dashboards; the card
title becomes its entry point, leaving the footer's power buttons their own
targets. Records the normative rule that absent data — no agent, no samples in
range, gaps, an unknown range — is a rendered state and never an error.

### v2.15 — 2026-07-26 (One resource section per server card)

Collapses the server card's two overlapping blocks — provider capacity and the
agent's "Метрики" section — into a single resource section (§5.3), so CPU,
memory, and disk each state capacity, utilisation, and fill level on one line
instead of twice in two places. Adds the segmented utilisation meter to §2.5 as
the one component for bounded-resource fill, records its approved divergence
from the design system's continuous bar, and keeps its tone on the shared
`--status-ok`/`--status-warn`/`--status-danger` tokens with the value always
present as adjacent text. Agent totals now supersede the provider's nominal RAM
and disk figures, which removes the 80 GB / 74.8 GB contradiction on one disk.
Retires the `metricsLabel` and `diskUsageLabel` strings.

### v2.14 — 2026-07-25 (One status indicator and one status vocabulary)

Replaces every hand-rolled status badge and status dot in the product with the
single indicator in §2.5 — Services, Servers (including the metrics badge),
Hosting, mail accounts, the mail sidebar sync dot, unread markers, mail filter
rules and runs, outgoing webhooks and their deliveries, webhook tokens, and
channel webhooks. Introduces the shared `status` message namespace so one state
has one wording everywhere: the green dot now reads «Работает» / "Up" on all of
them instead of Up / Running / Active / Connected / Enabled. Live and
transitional states gain a looping halo pulse; settled states and historical
check rows stay static. Adds the 2000ms pulse duration to §2.6. Alert severity
and log levels keep their own wording as documented exceptions.

### v2.13 — 2026-07-24 (Mail labels and rules opened to members)

Removes owner-only visibility from **Manage labels**, **Manage filters**, and
**Filter messages like this**. Every active-workspace member receives these
controls; workspace isolation remains unchanged.

### v2.12 — 2026-07-21 (Mail labels final UI verification)

Records the implemented historical-application option, run status/retry flow,
serial 2-second polling capped at 60 requests, explicit focus relocation, and
desktop/375px/420px Axe and containment evidence. User verification remains.

### v2.11 — 2026-07-20 (Mail labels and filter rules, Q-15)

Adds executable list-chip, sidebar-filter, reading-pane picker, rule-dialog,
responsive, focus, accessible-name, color/text, and EN/RU localization contracts
for AC-MAIL-031..045. At this revision, runtime implementation remained pending;
v2.12 records its completed verification.

### v2.10 — 2026-07-20 (English default locale and language switcher)

- Activated English as the default UI locale, superseding the Q-1 Russian-only deferral, implemented via `next-intl` locale routing with a full English translation of all message namespaces; Russian remains fully supported at a `/ru` URL prefix.
- Added a language switcher dropdown (English/Russian, extensible to future locales) to the top bar's right-hand control group, alongside the theme switcher and operator menu (§4.2).

### v2.9 — 2026-07-18 (Messages channel settings and incoming webhooks)

- Added the two-tab channel settings flow, one-time URL/cURL handling, feed/composer/pagination/mobile/focus behaviors, explicit Discord-parity exclusions, and legacy-vs-channel webhook separation. Runtime verification remains pending.

### v2.8 — 2026-07-18 (Mail multi-account client amendment, Q-14)

- Rewrote §5.4 for the Q-14 mail client: three-pane layout (220px sidebar / 420px list / reading pane), account switcher with the «Системный» webhook badge, Russian special-use folder names with unread badges, message-list search/unread-filter/sort, sanitized (DOMPurify) reading pane with the Ответить/Переслать/В архив/Удалить/Прочитано action bar, auto-read on open, trash-first delete with the «Удалить навсегда?» confirm, attachment chips with fetch-as-blob download, the plain-text compose dialog (Re:/Fwd: prefill), the full Russian string inventory (folders, actions, toasts, compose, account settings), mobile in-place panel switching with the sidebar in a Sheet, and the /settings/mail owner surface. Updated §0.1 (Q-5 superseded by Q-14), the §7 Mail delta row, and the §8 trace to AC-MAIL-001..030.
- Exclusions now list only the remaining Q-14 boundaries: rich-text compose, attachment forwarding, OAuth, POP3.

### v2.7 — 2026-07-15 (Bookmarks nested category groups amendment, Phase 4)

- Added new §5.1.1 documenting one level of nested category groups (group → subcategory → bookmarks): the `<h2>`/`<h3>` heading hierarchy, the "Родительская категория" parent-select and its constraints (a subcategory is never offered as a parent; a category with existing subcategories cannot itself become a subcategory but remains a valid parent choice for others), the non-drag-reorderable subcategory heading with fully draggable nested bookmarks, the combined cascade-delete warning, and mobile stacking behavior. Updated the §5.1 trace/acceptance lines to AC-BM-001..034 and the Exclusions line to note the one-level nesting cap. This is newly documented scope, not a reversal of a prior exclusion. See AC-BM-029..034.

### v2.6 — 2026-07-15 (Bookmarks favicon-suggest amendment, Phase 3)

- §5.1 Bookmarks: documented the opt-in favicon-suggest control (populates the icon field from a fixed third-party service keyed on the bookmark URL's hostname, with a non-blocking failure notice on error) and the broken-icon-URL fallback to the deterministic tile; removed "automatic favicon fetching" from Exclusions since the exclusion no longer holds. See AC-BM-026..028.

### v2.5 — 2026-07-15 (Bookmarks drag-and-drop reordering amendment)

- §5.1 Bookmarks: documented drag-handle-based reordering, by pointer or keyboard, for categories and for bookmarks both within and across categories (cross-category drag repositions and reassigns the bookmark). Updated Actions, Accessibility (a separate keyboard-operable drag-handle focus stop with a non-generic Russian accessible name, inert while a search query is active), the acceptance/trace lines to AC-BM-001..025, and removed drag-and-drop ordering from Exclusions.

### v2.4 — 2026-07-15 (Bookmarks search/filter amendment)

- §5.1 Bookmarks: documented the client-only search input (labeled "Поиск закладок", visible only once at least one category exists), its case-insensitive name/description/URL substring filtering, the distinct no-results state with a "Сбросить поиск" clear action, and the `role="status"` live-region result-count announcement. Updated the acceptance/trace lines to AC-BM-001..021.

### v2.3 — 2026-07-15 (Bookmarks accent-color amendment)

- §5.1 Bookmarks: documented the optional per-bookmark accent color (one of three brand tone tokens), its icon-tile rendering, the accessible swatch picker with a "no color" clear option, and updated the acceptance/trace lines to AC-BM-001..018.

### v2.2 — 2026-07-15

- Activated dark theme and a manual theme switcher (superseding the Q-2 deferral and Appendix A's prior "deferred" status) per an approved product decision: the top bar was missing both the theme switcher and the operator identity/logout affordance that the prototype and this spec's own §4.2 already called for. Implemented with `next-themes` (class strategy) against the dark tokens already mirrored in src/app/inspot-tokens.css.
- Clarified §4.2 Shell: the operator menu (avatar-initial + username, dropdown with username/"Оператор"/logout) and the theme switcher live in the top bar's right side; the workspace switcher remains in the sidebar header. The sidebar footer's standalone username/logout affordance is removed as duplicative.

### v2.0 R1.5 addendum — 2026-07-14

- Classified canonical visual snapshots and nonnormative archives without changing the three Q-3 inputs.
- Added the same-change documentation and phase-checkpoint feedback workflow. R1.5 reference-integrity recheck PASS.

### Ordinary doc-review rework 1/2 — 2026-07-14

- DOC-DES-001: restored /settings as the compact hub with active Workspace and Webhooks links.
- DOC-DES-002: aligned accessibility gates to NFR-A11Y-001 and removed numeric touch-target release gates.
- DOC-DES-003: corrected the Logs trace to its actual source documents and acceptance criteria.

### v2.0 — 2026-07-14

- Replaced v1.1 with an executable specification aligned to approved PRD v3.0 and all Q-3 inputs.
- Fixed authority, seven-section scope, Russian finite allowlist, light-theme requirement, workspace/provider exception, and provider independence.
- Added exact foundations, shared Login/Shell/Settings behavior, responsive/accessibility rules, complete per-section contracts, and Phase 4 deltas.
- Added real Messages compose requirements AC-MSG-009..014 and Alerts deletion AC-ALR-008 while preserving explicit exclusions.
- The core v2.0 specification reached Approved — ordinary doc-review PASS before the R1.5 addendum.
