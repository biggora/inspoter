# Product Requirements Document — inspoter

**Version:** v3.25
**Status:** The workspace of a browser tab moves into the URL (`/w/<slug>`); tabs become independent
**Owner:** Product Analyst
**Date:** 2026-12-12
**Source of truth for:** architect, ui-ux-designer, planner, tester
**Traces to:** `docs/idea.md` (verbatim product brief), `docs/progress.md` (Decisions log through Q-1…Q-13, 2026-07-14), the verbatim Mail-label request recorded in `specs/mail-label-filtering-plan.md` v0.3, `specs/prototype/`, `specs/inspot-design/`, and `specs/ui.md` (normative design inputs per Q-3), and the approved `docs/plans/workspace-in-url.md` v3 (Q-16 operator decisions, §11)

---

## 1. Product Overview

### What we are building

`inspoter` is a specialized, self-hosted **personal operations dashboard** — comparable to Dashy/Homarr for the bookmarking part, but extended with operational sections for managing domains, VPS servers, mail, messages, logs, and alerts. It is a single deployable Next.js application backed by PostgreSQL. The dashboard supports **workspaces** so a single deployment can serve multiple small teams or projects. Switching workspace changes every visible and operable content area, including Domains, DNS records, Servers, Settings, and webhook tokens. Provider credentials alone remain deployment-scoped `.env` secrets.

### What problem it solves

A self-hosted operator (homelab / small-team / indie infrastructure owner) currently spreads day-to-day operations across many disconnected tools: bookmark managers, registrar/DNS control panels (Cloudflare, Hetzner, GoDaddy), a VPS provider console (Hetzner), mailboxes, chat systems, and log/alert viewers. There is no single pane of glass. inspoter consolidates these into one self-hosted control panel, and adds a **unified webhook ingest API** so third-party systems can push mail, messages, logs, and alerts into the dashboard.

### Expected outcome

A working self-hosted dashboard where the operator can:

1. Organize and open resource bookmarks (categorized, with icon/name/description).
2. Monitor and manage domains and DNS records through provider integrations.
3. Monitor and manage Hetzner VPS servers (status + start/stop/restart).
4. View, filter, sort, and label mail, including automatic account-scoped label rules; view, filter, and sort logs and alerts.
5. Organize messages in a Discord-style category/channel structure and let authenticated operators post messages to existing channels.
6. Receive mail, messages, logs, and alerts from external systems via authenticated webhooks.
7. Use real Cloudflare DNS, Hetzner Cloud, Hetzner DNS, and GoDaddy accounts as credentials become available, while retaining deterministic mock behavior when credentials are absent.

### Delivery approach (from Decisions log)

Vertical slices. **Slice 1 (tracer bullet) = dashboard shell + minimal single-operator auth + Bookmarks.** Auth is included in Slice 1 in a minimal, env-seeded single-operator form per the coordinator decision (progress.md Decisions log, debate cycle 1); full user management/RBAC remain out of scope. All other sections are later slices. External-provider integrations (Cloudflare, Hetzner, GoDaddy, mailboxes) sit behind a **provider abstraction with a mock mode**; real API keys are supplied later via environment variables.

**Workspaces were added after Slice 1** as a follow-on slice: the env-seeded operator from Slice 1 became the first workspace owner, a default workspace was created for that operator, and workspace-scoped database content plus an invite-only membership model were layered on top of the existing single-operator auth (see §3.10).

---

## 2. Target Audience

### Primary persona — "The Self-Hosted Operator" (Admin)

- **Who:** A technically proficient individual, or a small team collaborating within one or more workspaces, who self-hosts their own infrastructure.
- **Context:** Runs the dashboard on their own server/homelab via Docker. Owns domains at Cloudflare/Hetzner/GoDaddy and VPS instances at Hetzner. Wants a consolidated operational view, optionally shared with teammates through a workspace.
- **Skill level:** High. Comfortable with environment variables, Docker, API tokens, and reading logs. Does **not** need hand-holding onboarding flows.
- **Deployment model:** Single-user or small-team, self-hosted, with workspace-based collaboration (§3.10). Not a general-purpose multi-tenant SaaS — workspaces exist for one operator/team to organize and optionally share their own infrastructure, not to serve unrelated third-party customers.

### Secondary actor — "External System" (machine, not a human)

- **Who:** Third-party services, scripts, monitoring tools, CI pipelines, and — since FR-MSG-004 — AI assistants acting for the operator.
- **Context:** Authenticate with a token and POST payloads to the webhook ingest API to create mail entries, messages, logs, or alerts. A scoped token additionally lets the caller arrange the Messages section it posts into (FR-MSG-004), so an assistant can set up its own categories, channels, and integrations instead of asking the operator to click through them first.
- **Skill level:** N/A (programmatic).

---

## 3. Functional Requirements

Priority uses MoSCoW mapped to the two-phase roadmap:

- **MVP / Slice 1** — Must Have, delivered in the tracer bullet (dashboard shell + minimal single-operator env-seeded auth + Bookmarks).
- **MVP** (no slice tag) — Must Have for the product to be considered functionally complete, delivered in later slices.
- **Later** — Should/Could Have, sequenced after the core sections.

Every acceptance criterion is executable and objectively verifiable. AC-IDs are stable and never reused or renumbered. AC-IDs appear in logical, not numeric, order (later revisions may insert a lower-numbered ID next to a related one).

> **Confirmed scope boundaries (Q-4…Q-7, Q-14, Q-15):** The historical Q-5 read-only constraint on Mail is **superseded by Q-14 (2026-07-18)**: Mail is now a full multi-account IMAP/SMTP client (accounts, folders, sync, read/unread, delete/archive/move, attachments, compose/reply/forward — see §3.4). Q-15 (2026-07-20) adds local workspace labels and account-scoped incoming-mail filter rules; Gmail/IMAP label synchronization remains excluded. Servers provide inventory/status plus start, stop, and restart only (Q-6). Alerts support viewing, organization, filtering, sorting, and deletion; acknowledge/resolve is deferred (Q-7). Messages accept both webhook posts and authenticated operator posts to existing channels (Q-4). These are confirmed constraints, not provisional interpretations.

The visible UI defaults to English, with Russian and Latvian fully supported and operator-selectable via a top-bar language switcher; all three languages are subject to the finite allowlist in NFR-I18N-001 (Q-1, superseded — see docs/design.md Changelog for the activation decisions). The light theme is primary; dark theme and a theme switcher are deferred (Q-2). Q-3 makes `specs/prototype/`, `specs/inspot-design/`, and `specs/ui.md` normative for layouts, flows, and design, but legacy English visible copy in `specs/ui.md` is non-normative placeholder text and must be replaced with proper localized strings for all three supported languages. Q-13 supersedes D-20 and confirms `specs/ui.md`'s all-content workspace semantics: every section, Settings surface, token, provider resource binding, mock resource, cache, cursor, read, and mutation follows the active workspace of the browser tab (defined in FR-WS-003). Provider credentials remain deployment-scoped secrets. The switcher layout remains normative; under Q-16, selecting another workspace navigates the current tab client-side to that workspace's URL instead of changing a workspace shared by every tab.

---

### 3.0 Dashboard Shell & Authentication (Slice 1)

**FR-SHELL-001: Application shell and navigation**

- Description: A persistent shell that hosts all seven sections with a navigation menu.
- Priority: Must Have (Slice 1)
- Acceptance Criteria:
  - **AC-SHELL-001** (Slice 1): Given an authenticated user, When they load the dashboard, Then a persistent navigation menu lists all seven sections (Bookmarks, Domains, Servers, Mail, Messages, Logs, Alerts).
  - **AC-SHELL-002** (Slice 1): Given the navigation menu, When the user clicks a section link, Then the application routes to that section without a full page reload (client-side navigation).
  - **AC-SHELL-003** (Slice 1): Given a not-yet-implemented section (any section other than Bookmarks in Slice 1), When the user opens it, Then a clearly labeled «Скоро / пока недоступно» placeholder is shown (no error, no blank screen).
  - **AC-SHELL-004** (Slice 1): Given a viewport width of 375px and of 1440px, When the shell renders, Then the navigation and content remain usable with no horizontal overflow of the page body.

**FR-AUTH-001: Panel authentication (minimal single-operator, env-seeded)**

- Description: The dashboard requires authentication before any section is accessible. For Slice 1 and MVP the bootstrap path is a **single operator** whose credentials are **seeded from environment variables** at startup (coordinator decision, debate cycle 1). Beyond that first, env-seeded operator, additional operators are created **invite-only** by a workspace owner (FR-WS-002) — there is no self-service registration screen. RBAC beyond the workspace `role` field remains out of scope.
- Priority: Must Have (Slice 1)
- Acceptance Criteria:
  - **AC-AUTH-001** (Slice 1): Given an unauthenticated visitor, When they request any dashboard route (except the login route and webhook API), Then they are redirected to a login screen and no dashboard data is returned.
  - **AC-AUTH-002** (Slice 1): Given the operator credentials seeded from environment variables, When the user submits them, Then a session is established and the user reaches the dashboard.
  - **AC-AUTH-003** (Slice 1): Given invalid credentials, When the user submits them, Then authentication is rejected with an error and no session is created.
  - **AC-AUTH-004** (Slice 1): Given an authenticated session, When the user logs out, Then the session is invalidated and subsequent dashboard requests redirect to login.
  - **AC-AUTH-005** (Slice 1, bootstrap): Given operator credentials supplied via environment variables at startup, When the application boots with no operator yet present, Then exactly one operator account is provisioned from those env values and can authenticate per AC-AUTH-002; Given the required auth environment variables are absent, When the application boots, Then it fails fast (refuses to start or blocks all login) with a clear message and never exposes an unauthenticated dashboard.
  - _Note: Auth mechanism for Slice 1/MVP is fixed by coordinator decision — a single operator whose credentials are seeded from environment variables (progress.md Decisions log, debate cycle 1). The concrete session/hashing implementation is an architecture decision; the PRD mandates only the outcomes above. Multi-account creation exists via workspace-owner invite (FR-WS-002), not self-service registration. OQ-5 is resolved for MVP; future OAuth/SSO requires a new sourced requirement._

---

### 3.0a Dashboards (widget boards, 2026-07-30)

**FR-DSH-001: Named dashboards inside a workspace**

- Description: An operator creates any number of named dashboards in the active workspace at `/dashboards`. Boards are workspace-shared — every member sees and edits the same set, like bookmarks or services. One board may be pinned as the section's start board and `/dashboards` forwards to it. Without a pinned board the section falls back to the first board by creation order. The application post-login home is `/management`.
- Priority: Must Have (Dashboards slice)
- Acceptance Criteria:
  - **AC-DSH-001**: Given a workspace with no dashboards, When the operator opens `/dashboards`, Then an empty state invites creating the first board, and creating one navigates straight to it.
  - **AC-DSH-002**: Given a board-create or rename form, When the operator submits an empty name or one longer than 60 characters, Then a validation error is shown and nothing is persisted.
  - **AC-DSH-003**: Given two or more boards, When any board is open, Then the others are listed as links and the start board is marked by a non-colour-only indicator.
  - **AC-DSH-004**: Given a board that is not the start page, When the operator picks «Сделать стартовым», Then that board becomes the workspace's only start board and the previous one loses the flag in the same transaction.
  - **AC-DSH-005**: Given an authenticated operator with at least one board, When they open `/dashboards`, Then they land on the start board (or the first board by position when none is pinned).
  - **AC-DSH-006**: Given an existing board, When the operator confirms deletion, Then the board and its widgets are removed, no section data is affected, and the section resolves to another remaining board or to the empty state.

**FR-DSH-002: Widgets from a fixed catalogue**

- Description: A board holds widgets chosen from eleven kinds: clock/date, weather, calendar, note, bookmarks, service status, server metrics, mail, messages, alerts, and logs. Each kind carries its own options object validated per kind (coordinates and units for weather, event sources for the calendar, a target and item count for the section-reading kinds, an optional custom title for all of them). The messages kind points at either a whole message category or hand-picked channels of it, and may be narrowed to unread messages; its rows deep-link into the Messages section with that channel selected. A newly added widget lands at the first free grid slot at its kind's default size, and its settings open immediately so a kind that needs input is never left unusable. Calendar rows containing alerts link to the Alerts section with that UTC day exposed as a visible filter.
- Priority: Must Have (Dashboards slice)
- Acceptance Criteria:
  - **AC-DSH-007**: Given the widget catalogue, When the operator picks a kind, Then a widget of that kind is created at the first free grid position with its default size and appears on the board without a full page reload.
  - **AC-DSH-008**: Given a widget's settings form, When the operator saves valid options, Then they are persisted and the tile reflects them; When the submitted options violate the kind's schema (for example a latitude outside -90..90), Then the request is rejected and nothing is persisted.
  - **AC-DSH-009**: Given a widget, When the operator removes it in edit mode, Then it disappears from the board and the remaining tiles keep their positions.
  - **AC-DSH-010**: Given a stored widget configuration that no longer satisfies its kind's schema, When the board is rendered, Then the widget falls back to that kind's defaults (or reports a configuration error for a kind with no usable default) instead of breaking the board.

**FR-DSH-003: Grid layout with drag, resize, and an explicit edit mode**

- Description: Widgets occupy cells on a 12-column grid. Moving and resizing are available only after the operator enters edit mode; in view mode tiles stay interactive (links, scrolling) and cannot be displaced by a stray press. A tile displaced by another is pushed down, freed space is pulled back up, and the layout is validated against per-kind size limits and non-overlap on the server as well as in the browser. Every kind may grow vertically to the shared 20-row limit regardless of neighbouring tile heights; width limits remain kind-specific.
- Priority: Must Have (Dashboards slice)
- Acceptance Criteria:
  - **AC-DSH-011**: Given edit mode, When the operator drags a tile onto a cell occupied by another, Then the dragged tile takes that position, the displaced tile moves down, and the new layout persists and survives a reload.
  - **AC-DSH-012**: Given edit mode, When the operator resizes a tile by pointer or by focusing its resize control and pressing an arrow key, Then the tile changes size by whole cells within its limits — including vertical growth to the shared 20-row maximum independent of neighbouring tile heights — and the new layout persists and survives a reload.
  - **AC-DSH-013**: Given a layout request that overlaps two tiles, omits a widget of the board, repeats a widget, references a widget of another board, or exceeds a kind's size limits, When it reaches the API, Then it is rejected and the stored layout is unchanged.
  - **AC-DSH-014**: Given view mode, When the operator presses and moves the pointer over a tile, Then no drag begins and no layout request is sent.

**FR-DSH-004: Widget data, refresh, and failure isolation**

- Description: A board's widget payloads are resolved from the workspace's own data through the existing section services, and refreshed periodically in one request per board while the tab is visible. Weather is the single exception and the section's only outbound call: a server-side request to Open-Meteo (no API key), keyed by the widget's coordinates and cached briefly in process.
- Priority: Must Have (Dashboards slice)
- Acceptance Criteria:
  - **AC-DSH-015**: Given a board whose widgets read several sections, When one widget's data cannot be resolved (unreachable provider, deleted target, invalid configuration), Then that tile shows an error card naming the cause and every other tile renders normally.
  - **AC-DSH-016**: Given an open board, When the refresh interval elapses while the tab is visible, Then the widget payloads are re-read in a single request and the header states the refresh time; When the tab is hidden, Then no refresh request is sent.

**FR-DSH-005: Responsive and keyboard operation**

- Description: The board is usable on a phone and without a pointer. Below the small breakpoint the grid becomes one column in reading order and layout editing is disabled with an explicit note. Every tile control is a real, separately focusable control with a descriptive accessible name.
- Priority: Must Have (Dashboards slice)
- Acceptance Criteria:
  - **AC-DSH-017**: Given a 375px viewport, When a populated board is rendered, Then every tile spans the full width in reading order, there is no horizontal overflow, and layout editing is unavailable with a note explaining why.
  - **AC-DSH-018**: Given a keyboard-only operator in edit mode, When they tab to a tile's drag handle, actions menu, or resize control, Then each is a separate focus stop with a non-generic accessible name naming the widget, and the resize control changes the tile's size by one cell per arrow-key press.

### 3.0b Executive Management

**FR-MGT-001: Workspace executive home**

- Description: `/management` is the first, non-hideable authenticated route for
  one company/workspace. `OWNER` and `MEMBER` have the same management rights;
  MEMBER is presented as Manager without changing the stored role.
- Acceptance Criteria:
  - **AC-MGT-001**: Authenticated root and default post-login navigation resolve
    to `/management`, while an explicitly validated local `next` still wins.
  - **AC-MGT-002**: Management cannot be hidden and `/dashboards` remains an
    independent functional section.
  - **AC-MGT-003**: A member of one workspace cannot read or mutate management
    data in another workspace.

**FR-MGT-002: Deterministic executive snapshot and briefs**

- Description: A bounded, redacted local snapshot summarizes operational work,
  Calendar, communications and active decisions. An ordinary editable Agent may
  publish a daily or weekly Brief from the exact hashed snapshot through private
  agent-only tools. The deterministic snapshot and manual Decisions work without
  an LLM credential.
- Acceptance Criteria:
  - **AC-MGT-004**: Canonical snapshot JSON is stable, at most 128 KiB and omits
    credentials, bodies, attachments, HTML and raw provider payloads.
  - **AC-MGT-005**: Public MCP, WebMCP, `/api/v1`, webhook-token scopes and the
    public OpenAPI document expose no management mutation or publication tool.
  - **AC-MGT-006**: Concurrent/retried generation publishes at most one Brief
    per Generation and accepts evidence only from that Generation's snapshot.

**FR-MGT-003: Human-controlled Decisions**

- Description: Humans may create, edit, defer, approve and reject Decisions.
  AI may only propose Decisions while publishing a Brief. Approval can create
  one typed artifact: Kanban card, standard one-shot Reminder, Note or local Mail
  draft. Sending and arbitrary agent continuation are prohibited.
- Acceptance Criteria:
  - **AC-MGT-007**: Every mutation uses optimistic `version`; action payload
    changes use a separate `actionRevision`.
  - **AC-MGT-008**: Target, immutable Receipt, authoritative Event and required
    durable work commit atomically; concurrent approve/retry creates one target.
  - **AC-MGT-009**: A committed Receipt makes the action permanently
    non-repeatable, including after backup/restore.
  - **AC-MGT-010**: Import executes no action; interrupted work requires an
    explicit retry or rebind and successful history remains terminal.

### 3.1 Bookmarks (Slice 1)

**FR-BM-001: Bookmark categories (CRUD)**

- Description: Bookmarks are organized into user-defined categories. The catalog must support categorization.
- Priority: Must Have (Slice 1)
- Acceptance Criteria:
  - **AC-BM-001** (Slice 1): Given the Bookmarks section, When the user creates a category with a name, Then the category is persisted and appears in the section without a full page reload.
  - **AC-BM-002** (Slice 1): Given an existing category, When the user renames it, Then the new name is persisted and displayed.
  - **AC-BM-003** (Slice 1): Given an existing category, When the user deletes it, Then the category is removed; the user is warned that contained bookmarks will be handled per AC-BM-004.
  - **AC-BM-004** (Slice 1): Given a category that contains bookmarks, When the user confirms deletion, Then the contained bookmarks are also deleted (cascade) and no orphaned bookmarks remain.
  - **AC-BM-005** (Slice 1): Given a category-create form, When the user submits an empty name, Then a validation error is shown and no category is created.

**FR-BM-002: Bookmark entries (CRUD)**

- Description: Each bookmark is a link to a resource with an icon, name, description, URL, and optional accent color, belonging to a category.
- Priority: Must Have (Slice 1)
- Acceptance Criteria:
  - **AC-BM-006** (Slice 1): Given an existing category, When the user creates a bookmark with a name, URL, optional icon, and optional description, Then the bookmark appears in that category's list without a full page reload.
  - **AC-BM-007** (Slice 1): Given a bookmark-create form, When the user submits without a name or without a URL, Then a validation error is shown and no bookmark is created.
  - **AC-BM-008** (Slice 1): Given a bookmark-create form, When the user submits a URL that is not a valid `http(s)` URL, Then a validation error is shown and no bookmark is created.
  - **AC-BM-009** (Slice 1): Given an existing bookmark, When the user edits its name, URL, icon, description, or category, Then the changes are persisted and reflected in the list.
  - **AC-BM-010** (Slice 1): Given an existing bookmark, When the user deletes it, Then it is removed from the category list without a full page reload.
  - **AC-BM-011** (Slice 1): Given a bookmark with an icon value, When the bookmark is rendered, Then the specified icon is displayed; When no icon is set, Then a deterministic fallback (e.g., derived from the name/URL) is displayed instead of a broken image.
  - **AC-BM-015** (Slice 1): Given a bookmark-create or bookmark-edit form, When the operator picks one of the three available accent-color swatches, Then that color choice is submitted with the bookmark and persisted.
  - **AC-BM-016** (Slice 1): Given a bookmark with an accent color set, When the bookmark is rendered, Then its icon tile uses that color's tone instead of the deterministic hash-based fallback tone.
  - **AC-BM-017** (Slice 1): Given a bookmark with an accent color set, When the operator clears the color via the picker's "no color" option, Then the bookmark's icon tile reverts to the deterministic hash-based fallback tone used when no color was ever set.
  - **AC-BM-018** (Slice 1): Given the accent-color picker, When it is inspected via assistive technology or operated via keyboard, Then each swatch exposes a non-color-only accessible name and is operable without a pointer.

**FR-BM-003: Bookmark display and navigation**

- Description: Bookmarks are presented grouped by category and are openable.
- Priority: Must Have (Slice 1)
- Acceptance Criteria:
  - **AC-BM-012** (Slice 1): Given bookmarks exist across multiple categories, When the user views the Bookmarks section, Then bookmarks are displayed grouped under their category with name, icon, and description visible.
  - **AC-BM-013** (Slice 1): Given a displayed bookmark, When the user activates it, Then its URL opens in a new browser tab.
  - **AC-BM-014** (Slice 1): Given no categories and no bookmarks exist, When the user views the Bookmarks section, Then an empty-state prompt to create the first category/bookmark is shown (no error).

**FR-BM-004: Bookmark search/filter**

- Description: The operator can narrow the displayed bookmarks with a client-only, case-insensitive text search over the currently loaded categories; no new API route or schema change is required.
- Priority: Must Have (Slice 1)
- Acceptance Criteria:
  - **AC-BM-019** (Slice 1): Given the Bookmarks section with at least one category, When the user types a query into the search input, Then only bookmarks whose name, description, or URL case-insensitively contain the query text remain visible, and any category left with zero matching bookmarks is hidden from the list.
  - **AC-BM-020** (Slice 1): Given an active search query that matches no bookmarks, When the user views the result, Then a no-results state distinct from the first-category empty state (AC-BM-014) is shown, offering an action that clears the query and restores the full, unfiltered list.
  - **AC-BM-021** (Slice 1): Given no categories exist, When the user views the Bookmarks section, Then no search input is rendered, since the first-category empty state (AC-BM-014) governs instead.

**FR-BM-005: Drag-and-drop reordering**

- Description: The operator can reorder categories and can reorder bookmarks within or across categories via a dedicated drag handle, using pointer drag or keyboard operation. Unlike FR-BM-004, this does introduce two new API routes (`PATCH /api/categories/reorder`, `PATCH /api/bookmarks/reorder`) and two new workspace-scoped service functions (`reorderCategories`, `reorderBookmarks`); no schema change is required, since a `position` field already existed on both models from an earlier fix.
- Priority: Must Have (Slice 1)
- Acceptance Criteria:
  - **AC-BM-022** (Slice 1): Given multiple categories, When the user drags a category into a new position, Then the new category order is persisted and survives a reload.
  - **AC-BM-023** (Slice 1): Given a category with multiple bookmarks, When the user drags a bookmark to a new position within that same category, Then the new bookmark order is persisted and survives a reload.
  - **AC-BM-024** (Slice 1): Given a bookmark in category X and a target category Y, When the user drags the bookmark from X into Y at a given position, Then after a reload the bookmark appears in Y at that position, its category membership is updated accordingly, and the remaining bookmarks in X are correctly re-indexed with no gaps.
  - **AC-BM-025** (Slice 1): Given a category or bookmark's drag handle, When the operator uses the keyboard alone (Tab to focus the handle, then pick up, move, and drop via keyboard), Then the reorder completes with no pointer input required.

**FR-BM-006: Favicon suggestion**

- Description: The operator can optionally populate a bookmark's icon field by fetching a favicon suggestion from a fixed, hardcoded third-party service (`https://www.google.com/s2/favicons?sz=64&domain=<hostname>`), keyed only on the hostname derived from the bookmark's own URL; the server never contacts the bookmark's own URL/host directly. This is triggered only by explicit operator action, never automatic or background fetching. The icon field remains a plain reference-value string, unchanged in nature from A-2.
- Priority: Should Have (Slice 1)
- Acceptance Criteria:
  - **AC-BM-026** (Slice 1): Given a bookmark-create or bookmark-edit form with a valid http(s) URL entered, When the operator clicks the favicon-suggest control, Then a favicon suggestion is fetched from a fixed third-party service and populates the icon field, remaining editable/clearable before submit.
  - **AC-BM-027** (Slice 1): Given a bookmark-create or bookmark-edit form, When the favicon suggestion cannot be resolved (invalid/unreachable URL, timeout, non-image response), Then the icon field is left unchanged and a non-blocking notice is shown.
  - **AC-BM-028** (Slice 1): Given a bookmark whose icon value is an image URL that fails to load, When the bookmark is rendered, Then the deterministic fallback tile is displayed instead of a broken image (extends AC-BM-011's "never a broken image" guarantee to the load-failure case, not just the unset case).

**FR-BM-007: Nested category groups**

- Description: A category may optionally nest one level of subcategories (group → subcategory → bookmarks); a subcategory itself can never have further subcategories. This is the first self-referential relation in the schema (`Category.parentCategoryId` self-relation, additive migration, no change to existing top-level categories). Depth-cap and self-reference invariants are enforced server-side in the Bookmarks service and mirrored client-side in the category form so an operator is never offered a choice the server would reject.
- Priority: Should Have (Slice 1)
- Acceptance Criteria:
  - **AC-BM-029** (Slice 1): Given an existing top-level category, When the operator creates a new category and selects it as the "Родительская категория", Then the new category is persisted as its subcategory and renders nested within the parent category's section.
  - **AC-BM-030** (Slice 1): Given an existing subcategory, When the operator opens the category-create or category-edit form's parent-category select, Then that subcategory never appears as a selectable option (only top-level categories are offered as parents).
  - **AC-BM-031** (Slice 1): Given a top-level category that already has at least one subcategory, When the operator edits that category, Then its own parent-category field is disabled and cannot be set to any value, since assigning it a parent would create a three-level chain; the same category remains a normal, selectable parent option when creating or editing a _different_ category.
  - **AC-BM-032** (Slice 1): Given a top-level category with both its own bookmarks and at least one subcategory (itself containing bookmarks), When the operator deletes that category, Then the delete-confirmation warning states the direct bookmark count, the subcategory count, and the nested bookmark count, and confirming the deletion cascades to remove the category, its subcategories, and all bookmarks at both levels, leaving no orphans.
  - **AC-BM-033** (Slice 1): Given a subcategory containing bookmarks, When the Bookmarks section is rendered, Then those bookmarks display nested under their subcategory's own heading within the parent category's section, and remain individually reorderable/movable exactly like any other category's bookmarks.
  - **AC-BM-034** (Slice 1): Given two workspaces, When an operator supplies a `parentCategoryId` that belongs to a category in a different workspace while creating or updating a category, Then the request is rejected and no partial write occurs.

---

### 3.2 Domains

**FR-DOM-001: Domain inventory (list & manage)**

- Description: List and manage domain names monitored across providers (Cloudflare, Hetzner, GoDaddy).
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-DOM-001**: Given at least one configured provider (real or mock), When the user opens the Domains section, Then only domains bound to the active workspace are displayed with their name and provider; a resource bound to another workspace is absent.
  - **AC-DOM-002**: Given the provider abstraction is in mock mode, When the user opens the Domains section, Then deterministic representative mock domains assigned exclusively to the active workspace are returned so the UI is fully exercisable without real credentials; mutations in one workspace never alter another workspace's mock state.
  - **AC-DOM-003**: Given a provider that returns an error or is unreachable, When the user opens the Domains section, Then the section renders with a per-provider error indicator and the domains from healthy providers are still shown.

**FR-DOM-002: DNS record management**

- Description: View and manage DNS records for a selected domain through its provider.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-DOM-004**: Given a domain bound to the active workspace, When the user opens its DNS view, Then its DNS records are listed with type, name, value, and TTL; a foreign or missing local binding returns a non-disclosing not-found response before any provider call.
  - **AC-DOM-005**: Given a domain bound to the active workspace, When the user creates a DNS record with a valid type, name, and value, Then the record is submitted to the provider and, on success, appears in that workspace's record list.
  - **AC-DOM-006**: Given an existing DNS record under a domain bound to the active workspace, When the user edits its value/TTL, Then the change is submitted to the provider and, on success, the updated record is displayed only in that workspace.
  - **AC-DOM-007**: Given an existing DNS record under a domain bound to the active workspace, When the user deletes it and confirms, Then the record is removed via the provider and disappears from that workspace's list.
  - **AC-DOM-008**: Given a DNS record form, When the user submits an invalid record type or malformed value for the selected type, Then a validation error is shown and nothing is submitted to the provider.
  - **AC-DOM-009**: Given a provider that rejects a create/update/delete, When the operation fails, Then an error message is surfaced and the record list reflects the unchanged provider state; foreign-workspace bindings make zero provider calls.

---

### 3.3 Servers

**FR-SRV-001: Server inventory & status (Hetzner)**

- Description: List Hetzner VPS servers with their configuration summary and current state. This iteration supports inventory/status plus start, stop, and restart only; server lifecycle operations are excluded (Q-6).
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-SRV-001**: Given the Hetzner provider (real or mock), When the user opens the Servers section, Then only servers bound to the active workspace are displayed with name, type/configuration summary, and current power status.
  - **AC-SRV-002**: Given the provider is in mock mode, When the user opens the Servers section, Then deterministic representative mock servers assigned exclusively to the active workspace are returned; power actions in one workspace never alter another workspace's mock state.
  - **AC-SRV-003**: Given the Hetzner provider is unreachable or returns an error, When the user opens the Servers section, Then an error state is shown rather than a crash or blank screen.

**FR-SRV-002: Server power actions**

- Description: Start, stop, and restart Hetzner servers.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-SRV-004**: Given a stopped server bound to the active workspace, When the user triggers "start", Then the provider call returns a 2xx AND a status poll within 30 seconds reports `running`; a foreign or missing local binding returns not-found before any provider call.
  - **AC-SRV-005**: Given a running server bound to the active workspace, When the user triggers "stop", Then the provider call returns a 2xx AND a status poll within 30 seconds reports `stopped`; a foreign binding makes zero provider calls.
  - **AC-SRV-006**: Given a running server bound to the active workspace, When the user triggers "restart", Then the provider call returns a 2xx AND a status poll within 60 seconds reports `running`; a foreign binding makes zero provider calls.
  - **AC-SRV-007**: Given a destructive/state-changing action (start/stop/restart), When the user triggers it, Then a confirmation step is required before the action is sent.
  - **AC-SRV-008**: Given the provider rejects or errors on a power action, When the action fails, Then an error is surfaced, the displayed status reflects the provider's actual state, and any ambiguous outcome is reconciled before another mutation is allowed.
  - _Note: In mock mode the polled status transition is deterministic so AC-SRV-004..006 are testable without real Hetzner credentials._

---

### 3.4 Mail

> **Scope revision (Q-14, 2026-07-18):** the Q-5 read-only constraint is lifted. Mail is a full multi-account mail client: workspace owners connect IMAP/SMTP mailboxes (app-passwords, no OAuth), the system synchronizes folders and messages, and operators read, flag, move, delete, compose, reply, and forward mail with attachments. The webhook ingest path (FR-MAIL-002) is preserved unchanged as a per-workspace system «webhook» mailbox. Existing AC-MAIL-001..006 keep their IDs and remain valid against the new three-pane client.

**FR-MAIL-001: Mail viewing, filtering, sorting**

- Description: View mail entries and filter/sort them by various criteria. The list is scoped to the selected account and folder (FR-MAIL-004/AC-MAIL-029..030) and shows a projection without message bodies; the reading pane shows the full sanitized content.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-MAIL-001**: Given mail entries exist, When the user opens the Mail section, Then a paginated list of mail entries is displayed with sender, subject, and received timestamp.
  - **AC-MAIL-002**: Given a selected mail entry, When the user opens it, Then its full content (sender, subject, body, timestamp) is displayed.
  - **AC-MAIL-003**: Given the mail list, When the user applies a filter (e.g., by sender or by a text query on subject), Then only matching entries are shown.
  - **AC-MAIL-004**: Given the mail list, When the user sorts by a supported criterion (e.g., received date ascending/descending or sender), Then the list order updates accordingly.
  - **AC-MAIL-005**: Given more mail entries than one page, When the user views the list, Then pagination controls limit the page size and allow navigation across pages (see NFR-PERF-001).

**FR-MAIL-002: Mail ingest via webhook**

- Description: External systems can create mail entries via the unified webhook ingest API (see FR-WH-001). Mail uses the `mail` webhook ingest `type`. The `POST /api/webhooks/mail` contract is unchanged by Q-14; ingested entries land in the workspace's system WEBHOOK mailbox (AC-MAIL-011).
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-MAIL-006**: Given a valid webhook request targeting the mail intake with a payload containing sender, subject, and body, When it is accepted, Then a new mail entry is created and becomes visible in the Mail section.

**FR-MAIL-003: IMAP/SMTP account management**

- Description: Any workspace member manages the workspace's mail accounts on `/settings/mail`: create, edit, test, and delete IMAP/SMTP accounts (host/port/TLS mode for IMAP and SMTP, username, password). Passwords are encrypted at rest (AES-256-GCM via `CREDENTIAL_ENCRYPTION_KEY`, same scheme as provider credentials) and never returned to the client. Accounts support MOCK mode (deterministic in-memory driver for dev/e2e) and REAL mode (imapflow/nodemailer, TLS-only). **Amendment (v3.13):** account mutations are no longer owner-only — any authenticated member of the active workspace may create, edit, test, and delete accounts, matching the access model already used by provider credentials (§6.1 HC-15).
- Priority: Must Have (Q-14 slice)
- Acceptance Criteria:
  - **AC-MAIL-007**: Given an authenticated member of the active workspace, When they create an IMAP account with valid connection fields and a password, Then the account is persisted with the password encrypted (AES-256-GCM), only a masked hint is ever returned by any API response, and a first synchronization is scheduled; Given an operator with no membership in the active workspace, When they attempt any account mutation, Then the request is rejected and nothing is persisted.
  - **AC-MAIL-008**: Given the account form, When the operator uses «Проверить подключение», Then a transient driver verifies IMAP and SMTP connectivity from the raw input and returns per-protocol results without persisting anything.
  - **AC-MAIL-009**: Given an existing account, When a member edits it and leaves the password blank, Then the stored password is kept unchanged (blank-means-keep); When a new password is supplied, Then it replaces the stored one.
  - **AC-MAIL-010**: Given an existing IMAP account, When a member deletes it, Then the account and all of its folders, messages, and cached attachments are removed (cascade); Given the system WEBHOOK account, When deletion or edit is attempted, Then the request is rejected and the webhook mailbox remains intact.
  - **AC-MAIL-011**: Given any workspace, When Mail is used, Then exactly one system WEBHOOK account exists for that workspace (backfilled by migration for existing workspaces, lazily created for new ones; enforced by a partial unique index), and webhook-ingested entries are stored in its «Входящие» folder.

**FR-MAIL-004: IMAP synchronization**

- Description: A background scheduler (in-process, tick `MAIL_SYNC_TICK_MS`, default 30 s) synchronizes due IMAP accounts: folder list with special-use detection, initial import bounded by `MAIL_INITIAL_SYNC_LIMIT` (default 200 newest messages per folder), incremental import by UID, flag down-sync, and server-side deletion detection. Concurrent syncs of one account are prevented by an atomic lease (5 min); a manual sync can be triggered per account from the UI.
- Priority: Must Have (Q-14 slice)
- Acceptance Criteria:
  - **AC-MAIL-012**: Given a newly created IMAP account, When its first sync completes, Then its folders are persisted with special-use roles and ordering (INBOX first), and each folder contains at most `MAIL_INITIAL_SYNC_LIMIT` of its newest messages with metadata, bodies, flags, and attachment metadata.
  - **AC-MAIL-013**: Given an already-synced folder, When new messages arrive on the server, Then a subsequent sync imports only messages with UID above the last seen UID, and re-running a sync never duplicates a message (idempotent upsert on `[folderId, uid]`).
  - **AC-MAIL-014**: Given a folder whose server UIDVALIDITY changed, When it is synced, Then the locally stored messages of that folder are wiped and re-imported from the server.
  - **AC-MAIL-015**: Given messages already stored locally, When their flags change on the server or they are deleted on the server, Then a sync updates read/answered/flagged state and removes the deleted rows (within the locally stored window; checked in chunks of 500 UIDs).
  - **AC-MAIL-016**: Given a sync in progress for an account, When a second sync is attempted (scheduler or `POST /api/mail/accounts/[id]/sync`), Then the second attempt is skipped or rejected with 409 `SYNC_IN_PROGRESS`, and an expired lease (5 min) allows a later sync to proceed.
  - **AC-MAIL-017**: Given a sync failure (network/auth), When the sync finishes, Then the account records `ERROR` status with a truncated error message, the next sync is still scheduled at the regular interval (no hot-loop), and the UI shows the error state.

**FR-MAIL-005: Message actions (read, delete, archive, move)**

- Description: Operators act on messages from the reading pane. For IMAP accounts, the action is executed on the mail server first (driver call) and mirrored in the database only on success; for WEBHOOK items, actions apply to the database only. Deletion is trash-first: from any folder the message moves to the Trash folder; deleting from Trash permanently removes it after confirmation.
- Priority: Must Have (Q-14 slice)
- Acceptance Criteria:
  - **AC-MAIL-018**: Given an unread message, When the operator opens it, Then it is marked read automatically (server first for IMAP, then the database), the list row loses its unread emphasis, and the folder's unread badge decreases; the operator can toggle read state back via «Прочитано».
  - **AC-MAIL-019**: Given a message outside Trash, When the operator deletes it, Then it is moved to the account's Trash folder; Given a message already in Trash, When the operator deletes it and confirms («Удалить навсегда?»), Then it is permanently removed; Given a WEBHOOK item, When deleted, Then it is removed from the database directly.
  - **AC-MAIL-020**: Given a message, When the operator archives it («В архив») or moves it to a target folder, Then the message is moved on the mail server and re-homed to the target folder locally; When the server operation fails, Then the API returns 502, the local state is unchanged, and a Russian error toast is shown.
  - **AC-MAIL-021**: Given the «Только непрочитанные» filter, When enabled, Then only unread messages are listed, and per-folder unread counters in the sidebar reflect the current read state.

**FR-MAIL-006: Compose, reply, forward (SMTP send)**

- Description: Operators compose plain-text mail in a dialog (To/Cc/Bcc chips, subject, body), reply with `Re:` prefill and quoted original, and forward with `Fwd:` prefill. Sending goes through the account's SMTP transport; the sent message is appended to the account's Sent folder and stored locally. Sending is rate-limited per workspace (`MAIL_SEND_RATE_LIMIT`, default 30 per `MAIL_SEND_RATE_WINDOW_MS`, default 1 h).
- Priority: Must Have (Q-14 slice)
- Acceptance Criteria:
  - **AC-MAIL-022**: Given a valid compose submission on an IMAP account, When it is sent, Then the message is delivered via SMTP, appended to the account's Sent folder on the server, and a corresponding row appears locally in «Отправленные».
  - **AC-MAIL-023**: Given a reply, When it is sent, Then it carries `In-Reply-To`/`References` headers of the original and the compose form was prefilled with `Re:` subject and a quoted body; Given a forward, Then the form is prefilled with `Fwd:` subject and the quoted original (attachments are not forwarded — see Known Limitations).
  - **AC-MAIL-024**: Given an invalid submission (no recipients, more than 50 recipients, or body over 500 KB), When it is submitted, Then it is rejected with a validation error and nothing is sent; Given the workspace exceeds `MAIL_SEND_RATE_LIMIT` sends within the window, When another send is attempted, Then it is rejected with HTTP 429.
  - **AC-MAIL-025**: Given a workspace with no active IMAP account, When the operator opens Mail with only the webhook mailbox, Then compose is unavailable with the hint «Добавьте IMAP-аккаунт, чтобы писать письма» and no send occurs.

**FR-MAIL-007: Attachments**

- Description: Attachment metadata (filename, content type, size) is captured during sync from the message structure; binary content is fetched from IMAP lazily on first download and cached in the database (`bytea`). Downloads carry a safe Content-Type (allowlist, otherwise `application/octet-stream`), an RFC 5987 encoded filename, and are bounded by `MAIL_MAX_ATTACHMENT_BYTES` (default 25 MiB).
- Priority: Must Have (Q-14 slice)
- Acceptance Criteria:
  - **AC-MAIL-026**: Given a synced message with attachments, When the operator opens it, Then attachment chips with filename and size are shown, and downloading an attachment returns its binary content with `Content-Disposition: attachment` and an RFC 5987 filename; the first download fetches from IMAP and caches, subsequent downloads are served from the cache without contacting the server.
  - **AC-MAIL-027**: Given an attachment larger than `MAIL_MAX_ATTACHMENT_BYTES`, When download is attempted, Then the API responds 413 and nothing is cached; Given a message not yet synchronized to the server (no UID), When download is attempted, Then the API responds 409.
  - **AC-MAIL-028**: Given an attachment whose declared content type is outside the safe allowlist, When it is downloaded, Then it is served as `application/octet-stream` (never as an executable/HTML-renderable type).

**Folders and account switching**

- Acceptance Criteria (under FR-MAIL-003/004):
  - **AC-MAIL-029**: Given a synced account, When the operator opens Mail, Then the sidebar lists the workspace's accounts and the selected account's folders with Russian special-use names (Входящие/Отправленные/Черновики/Корзина/Спам/Архив) and unread badges, and selecting a folder scopes the message list to it.
  - **AC-MAIL-030**: Given several accounts (including the system webhook mailbox), When the operator marks one as the workspace default in `/settings/mail`, Then Mail preselects that account on an ordinary first load, exactly one account carries the flag, and deleting it promotes the oldest remaining IMAP account (or the webhook mailbox when no IMAP account remains). An explicit valid deep link still overrides the default. When the operator switches the selected account, Then the folder list, message list, and reading pane all switch to that account's content; foreign-workspace account/folder/message ids return a non-disclosing not-found response (consistent with AC-WS-011).

**FR-MAIL-008: Workspace Mail labels**

- Description: Inspoter stores labels locally within one workspace and persists many-to-many assignments to Mail messages. Any authenticated member of the active workspace may manage label definitions, manually assign/remove labels, and filter the Mail list. Label text remains the primary identity, while color is supplementary. A workspace has at most 100 labels. Label names are normalized in this exact order for uniqueness: Unicode NFKC, trim surrounding whitespace, collapse each internal whitespace run to one ASCII space, then locale-stable lowercase. This requirement is sourced from the verbatim Mail-label request, the reviewed `specs/mail-label-filtering-plan.md` v0.3, and the v3.14 authorization amendment.
- Priority: Must Have (Mail labels slices)
- Acceptance Criteria:
  - **AC-MAIL-031**: Given an authenticated member of the active workspace, When they create, rename, recolor, reorder, or delete an unreferenced label with a name of at most 40 characters, Then the change is persisted only in the active workspace; Given two names that become equal after NFKC → trim → collapse internal whitespace runs to one ASCII space → locale-stable lowercase, When the second is submitted, Then it is rejected with 409 `LABEL_NAME_CONFLICT`; Given 100 labels already exist, When concurrent creates attempt to exceed the limit, Then transactional workspace-scoped locking permits no more than 100 and each excess create returns 409 `LABEL_LIMIT_REACHED`; Given a label referenced by any active or inactive rule, When deletion is attempted, Then it returns 409 `LABEL_IN_USE`, while deleting an unreferenced label cascades its message assignments.
  - **AC-MAIL-032**: Given a Mail message and label in the active workspace and an authenticated owner or member, When the same add operation or the same remove operation is repeated, Then each operation succeeds idempotently and at most one message-label assignment exists.
  - **AC-MAIL-033**: Given a message with applied labels, When it is shown in the Mail list or opened in the reading pane, Then the list renders label chips beside the subject and the reading pane renders the complete applied-label set.
  - **AC-MAIL-034**: Given labeled messages at 1440px and 375px viewport widths, When a row contains more labels than fit the documented limit, Then the list shows at most two chips on desktop or one chip on the narrow layout plus a `+N` overflow indicator, while row activation remains available and the page body has no horizontal overflow.
  - **AC-MAIL-035**: Given any displayed label or label selection control, When it is viewed visually or through assistive technology, Then the label name is visibly or accessibly exposed and label identity never depends on color alone.
  - **AC-MAIL-036**: Given account, folder, label, unread, text-query, and sort facets, When the operator combines or changes them, Then `labelId` intersects the other active facets, the keyset cursor is bound to the normalized workspace/filter fingerprint, and pagination resets safely instead of mixing results from a different workspace or filter state.
  - **AC-MAIL-037**: Given a label, rule, account, or message identifier owned by another workspace, When it is supplied to any label, assignment, filter-rule, or Mail-list operation, Then the server returns a non-disclosing 404, performs no cross-workspace write, and does not reveal whether the foreign resource exists.
  - **AC-MAIL-038**: Given labeled messages in a Mail list response, When the list endpoint returns one bounded page, Then each item may include only bounded label metadata (`id`, `name`, `color`) and includes neither message bodies nor attachment bytes.

**FR-MAIL-009: Automatic Mail label rules**

- Description: Any authenticated member of the active workspace may create and manage rules for one Mail account and one target label. Rules evaluate eligible incoming webhook and IMAP messages using exact sender and subject-substring predicates; populated predicates combine with AND. A sender predicate is at most 320 characters, a subject predicate at most 200 characters, and each account has at most 100 active rules. Applied assignments persist independently of later rule edits, disablement, or deletion. Optional existing-message application is off by default and runs as a durable resumable backfill. This requirement is sourced from the verbatim Mail-label request, the reviewed `specs/mail-label-filtering-plan.md` v0.3, and the v3.14 authorization amendment.
- Priority: Must Have (Mail labels slices)
- Acceptance Criteria:
  - **AC-MAIL-039**: Given an authenticated member of the active workspace, one active-workspace Mail account, and one active-workspace target label, When they create a rule with an 80-character-or-shorter name and at least one supported predicate (exact sender of at most 320 characters or subject substring of at most 200 characters), Then one active rule is persisted for that account and label; Given 100 active rules already exist for the account, When concurrent create/enable operations attempt to exceed the limit, Then transactional account-scoped locking permits no more than 100 and each excess operation returns 409 `ACTIVE_RULE_LIMIT_REACHED`; Given an operator without membership in the active workspace, When they attempt to create or mutate a rule or label definition, Then the request is rejected and no write occurs.
  - **AC-MAIL-040**: Given a rule and candidate incoming message, When each populated predicate is normalized with Unicode NFKC, surrounding-whitespace trimming, and locale-stable lowercase conversion, Then sender uses exact comparison, subject uses substring comparison, and both predicates must match when both are populated.
  - **AC-MAIL-041**: Given the same active matching rule, When a future message is persisted by webhook into the system account's `INBOX` folder or imported/re-imported by IMAP into a folder whose `specialUse` is `INBOX`, Then the target label assignment is committed atomically with the message; messages in Archive, Junk/Spam, Trash, Drafts, or Sent are ineligible, and moving an existing message into INBOX does not re-evaluate it. A UIDVALIDITY-driven INBOX re-import is an eligible import, so automatic rules reapply.
  - **AC-MAIL-042**: Given retries, concurrent ingestion, overlapping rules, multiple rules targeting the same label, or a concurrent rule create/edit/disable/delete, When an eligible message transaction acquires the account-scoped transaction advisory lock and then loads the active-rule snapshot in `(position, id)` order, Then mutations committed before that snapshot affect the message and mutations committed after it do not; the unique message-label pair is created at most once, and message persistence, attachment metadata, and all resulting assignments commit atomically.
  - **AC-MAIL-043**: Given an opened Mail message, When an active-workspace member invokes **Filter messages like this**, Then the rule dialog is prefilled with that message's account and sender, permits edits plus target-label selection or creation before submit, and closing the dialog restores focus to its trigger.
  - **AC-MAIL-044**: Given a rule that has already applied labels, When an active-workspace member edits, disables, or deletes that rule, Then existing message-label assignments remain unchanged while only subsequent eligible message evaluation uses the new rule state.
  - **AC-MAIL-045**: Given an active-workspace member explicitly selects the initially unchecked **Apply to existing mail** option, When historical application runs, Then it selects only that rule's account messages in folders whose `specialUse` is `INBOX`, traverses the immutable eligible set in ascending `(createdAt, id)` order after an exclusive cursor and through an inclusive captured cutoff, and processes at most 200 rows per atomic batch; `processed` counts eligible rows inspected and `matched` counts predicate matches even when the assignment already exists. Given a batch failure, lease expiry, live-ingestion overlap, or manual retry, Then assignments/counts/cursor never advance without the same commit, pre-labeled matches remain idempotent, post-cutoff messages are handled only by live evaluation, a five-minute lease can be renewed or taken over after expiry, three consecutive failed worker attempts transition the run to `FAILED`, and manual retry resets consecutive attempts to zero while preserving snapshot, cutoff, committed cursor/counts, and assignments.
  - **AC-MAIL-046**: Given an active-workspace member opens a message and the workspace has an LLM credential, When they request a summary, Then a read-only summary of that message is returned and displayed with a notice that it was generated by a model, nothing is written to the message, and selecting another message discards it.
  - **AC-MAIL-047**: Given an active-workspace member has the reply composer open for a message, When they request an AI draft, Then the returned text replaces the composer body and is marked unsaved; nothing is persisted until the existing draft autosave runs, and nothing is sent without an explicit send action.
  - **AC-MAIL-048**: Given an active-workspace member requests a filter-rule suggestion for a message, When the model answers, Then the ordinary rule form opens pre-filled with the suggested name, match mode and conditions and with no label selected; no rule, label, folder assignment or identifier is created by the model, and the rule exists only after the member submits the form.
  - **AC-MAIL-049**: Given a suggested condition whose field/operator pair, value length or `HAS_ATTACHMENT` value the deterministic filter engine cannot accept, When the suggestion is prepared, Then that condition is discarded, the remaining valid conditions are offered up to the 10-condition maximum, and the number discarded is shown to the member; Given every suggested condition is invalid, Then the request fails with an invalid-response error and no form opens.
  - **AC-MAIL-050**: Given the workspace has no LLM credential, When a member requests a summary, a draft or a suggestion, Then the request is rejected with HTTP 501 `AI_UNAVAILABLE`, the member is told that no model is configured and pointed at provider settings, nothing is journaled, and no request leaves the machine.
  - **AC-MAIL-051**: Given the workspace exceeds `LLM_CALL_RATE_LIMIT` model calls within `LLM_CALL_RATE_WINDOW_MS`, When another AI request is made, Then it is rejected with HTTP 429 `AI_RATE_LIMIT` and a message naming the window, and the refused call reaches no model and is not journaled.
  - **AC-MAIL-052**: Given the model returns text that is not a JSON object of the expected shape, When the answer is validated, Then the request fails with HTTP 502 `AI_INVALID_RESPONSE`, and neither the error shown to the member nor the internal log entry contains any part of the model output.
  - **AC-MAIL-053**: Given a message body longer than the prompt budget, When any AI request is made for it, Then only the leading portion is sent to the model, quoted history and HTML are excluded, and the member is told the message was truncated.
  - **AC-MAIL-054**: Given several LLM credentials in a workspace, When a member marks one as default at `/settings/providers`, Then that credential answers subsequent AI requests, the flag is cleared from every other credential of the same category, and no other category is affected; Given no credential is marked, Then the oldest LLM credential answers.

**Automatic-rule eligibility and concurrency contract:** Live evaluation and historical application use the identical eligible set: the rule's account plus a folder whose persisted `specialUse` is `INBOX`. Webhook intake qualifies because it persists into the system account's INBOX. IMAP initial/incremental imports and UIDVALIDITY re-imports qualify only in an INBOX-special-use folder. Archive, Junk/Spam, Trash, Drafts, Sent, and folders without INBOX special-use are excluded. Existing-message move operations never trigger evaluation. Every rule create/edit/enable/disable/delete and eligible message-persistence transaction uses the same account-scoped transaction advisory lock; active rules load only after lock acquisition. The snapshot boundary is the database commit order: a rule mutation committed before snapshot load is visible to that message, while one committed later is not.

**Historical-run contract:** Run creation stores an immutable predicate/target-label snapshot and an inclusive maximum `(cutoffCreatedAt, cutoffId)` from eligible INBOX rows for the account. The first batch has no lower bound; later batches select tuples strictly greater than the committed cursor and less than or equal to the cutoff, ordered ascending, limit 200. Each batch atomically writes conflict-safe assignments, increments `processed` for every selected row and `matched` for every predicate match regardless of a pre-existing assignment, and advances the cursor to the final inspected tuple. A crash before commit repeats the batch; a crash after commit starts strictly after its cursor. Claim sets a five-minute lease; a worker renews before expiry, and another worker may claim only after expiry. `attempts` counts consecutive failed worker attempts: each terminal attempt failure increments it, the third failure sets `FAILED` and clears the lease; manual retry is allowed only from `FAILED`, resets attempts to zero, clears the lease/error, sets `PENDING`, and preserves immutable snapshot, cutoff, committed cursor/counts, and assignments. Messages created after the cutoff are excluded from the run and evaluated by the live path; conflict-safe assignment makes live/backfill overlap idempotent.

**Transactional limits and conflicts:** Label create holds a workspace-scoped transaction advisory lock while counting the 100-label maximum. Rule create and enable hold the account-scoped rule/message lock while counting the 100-active-rule maximum. Boundary and concurrent requests return deterministic 409 conflicts (`LABEL_LIMIT_REACHED` or `ACTIVE_RULE_LIMIT_REACHED`) rather than overshooting. Label delete cascades message assignments only when no active or inactive rule references it; any such rule reference returns 409 `LABEL_IN_USE`.

**Known Limitations (Q-14 iteration, documented trade-offs)**

1. **Reply flag is local-first (FR-MAIL-006):** sending a reply sets `isAnswered` only in the local database; `\Answered` is not written to the IMAP server, so the next flag down-sync overwrites it with the server value.
2. **Move/trash may transiently duplicate (FR-MAIL-005):** after a local move/trash the row keeps `uid: null` until the next sync; the next sync of the target folder can import the same message as a new row, and the uid-null row is not picked up by deletion detection. Known simplification; the fix is matching by `Message-ID`.
3. **Send rate limit is in-memory per process (FR-MAIL-006):** it resets on restart and is not shared across replicas — consistent with the webhook rate limiter (ADR-006).
4. **Plain-text compose only; attachments are not forwarded (FR-MAIL-006):** rich-text editing and re-attaching original files on forward are out of this iteration.
5. **No OAuth (FR-MAIL-003):** Gmail/Google OAuth flows are out of scope; app-passwords are the supported credential.
6. **Private-range IMAP/SMTP hosts are allowed deliberately (FR-MAIL-003):** self-hosted operators legitimately run mail servers on private networks; the SSRF trade-off is accepted and recorded in `docs/architecture.md`.
7. **Compose from the webhook mailbox falls back to the first IMAP account (FR-MAIL-006):** when the webhook mailbox is selected and at least one IMAP account exists, sending uses the first IMAP account.
8. **UIDVALIDITY reset and local labels (FR-MAIL-008/009):** automatic labels reapply during a folder re-import; manually applied labels may be lost because the current reset deletes and recreates messages, and nullable/non-unique `Message-ID` values are not used to guess identity.

---

### 3.5 Messages

**FR-MSG-001: Category/channel structure (Discord model)**

- Description: Messages are organized into categories that contain channels, mirroring Discord's structure.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-MSG-001**: Given the Messages section, When the user creates a category, Then it is persisted and displayed as a container for channels.
  - **AC-MSG-002**: Given an existing category, When the user creates a channel within it, Then the channel is persisted and displayed nested under that category.
  - **AC-MSG-003**: Given an existing category or channel, When the user renames or deletes it, Then the change is persisted; when a category with channels is deleted, its channels are either cascaded (deleted) or reassigned — implementation may choose either strategy; the executable assertion is the no-orphan invariant only (no channel remains pointing to a deleted category).
  - **AC-MSG-004**: Given a selected channel, When the user opens it, Then the messages posted to that channel are displayed in chronological order.
  - **AC-MSG-007**: Given a channel with more messages than one page, When the user views the channel, Then the messages are server-side paginated to the configured page size and older messages are reachable via pagination/scroll-back (satisfies NFR-PERF-001).

**FR-MSG-002: Message ingest via webhook**

- Description: External systems post messages to an existing channel either through a legacy workspace-wide token at `POST /api/webhooks/message` or through a channel-scoped incoming webhook at `POST /api/webhooks/channels/<webhook-id>/<token>`; authenticated operators can also post through FR-MSG-003 (Q-4). A channel-scoped sender cannot select or override the destination channel.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-MSG-005**: Given a valid webhook request targeting an existing channel with a message payload, When it is accepted, Then a new message is created in that channel and becomes visible when the channel is viewed.
  - **AC-MSG-006**: Given a webhook request targeting a channel that does not exist, When it is processed, Then it is rejected with a client error (4xx) and no message is created. (MVP behavior — no auto-create.)
  - **AC-MSG-008** (Later, inactive under Q-8): Given channel auto-create is enabled (a future, non-MVP option), When a webhook targets a non-existent channel, Then the channel is auto-created and the message is posted to it. Q-8 rejects auto-create for this iteration, so this criterion remains inactive and untested; AC-MSG-006 governs webhook behavior.

**FR-MSG-003: Authenticated operator message posting**

- Description: An authenticated operator can post a non-empty message to an existing channel. Persisted origin data and the visible feed distinguish operator-authored messages from webhook-authored messages (Q-4, which supersedes the read-only statement in `specs/ui.md`).
- Priority: Must Have
- Acceptance Criteria:
  - **AC-MSG-009**: Given an authenticated operator and an existing channel, When the operator submits non-empty message content, Then exactly one message is persisted in that channel and becomes visible in chronological order.
  - **AC-MSG-010**: Given a message created by an authenticated operator, When it is persisted, Then its stored attribution identifies operator origin and the authoring operator; Given a webhook-created message, Then its stored attribution identifies webhook origin and its available source.
  - **AC-MSG-011**: Given a channel containing both operator-authored and webhook-authored messages, When the operator views the feed, Then each message visibly identifies its origin and the two origins are distinguishable without opening another view.
  - **AC-MSG-012**: Given an authenticated operator, When they submit empty or whitespace-only content, Then the request is rejected with a client error and no message record is created.
  - **AC-MSG-013**: Given an authenticated operator, When they submit a message to a channel that does not exist, Then the request is rejected with a client error, no message or channel is created, and channel auto-create remains disabled.
  - **AC-MSG-014**: Given an operator post cannot be persisted, When the attempt fails, Then the API returns a non-success response, the UI shows the failure without an optimistic success state, and the feed contains only messages confirmed as persisted.

**FR-MSG-004: Agent-facing Messages management API (2026-08-05)**

- Description: An API token, rather than a browser session, can run the Messages section end to end: read the category/channel tree, create and rename categories and channels, read a channel's feed, post messages, and issue, list and revoke that channel's ingest webhooks. The capability is published twice over one service layer — as MCP tools on `POST /api/mcp` and as the REST family `/api/v1/messages/**` — so an assistant that speaks MCP and a script that speaks plain HTTP obtain identical behavior. Two exclusions are deliberate: deleting a category or channel is not exposed at all (it would cascade to the channel's whole message history, which stays an operator decision under AC-MSG-003), and channel auto-create on ingest remains rejected under Q-8/AC-MSG-006 — a channel must be created through this API before a message can reach it. Permission is carried by two scopes on the existing workspace token (FR-WH-002): `messages:read` and `messages:write`, the latter also covering channel-webhook issuance because handing out a credential is the same class of irreversible action as posting.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-MSG-015** (Scoped token access): Given a request to either surface, When it presents no token, an unknown or revoked token, a channel-scoped webhook token, or a token carrying no MCP scope, Then it is rejected with `401` and a bearer challenge; When it presents a token whose scopes lack the operation's requirement, Then it is rejected with `403`; and in both cases nothing is created, renamed, or posted.
  - **AC-MSG-016** (Idempotent structural creation): Given a category or channel name, When the same name is submitted twice differing only in case, Then exactly one record exists afterwards — the first call reports creation (`201`) and the second returns the existing record unchanged (`200`) — so an agent re-running its own setup never duplicates the structure.
  - **AC-MSG-017** (Agent origin and authorship): Given a message posted through either surface, When it is persisted, Then its stored origin is `AGENT` — distinct from the operator and webhook origins of AC-MSG-010 — its author defaults to the presenting token's name when the caller supplies none, and the feed labels it visibly and distinguishably without opening another view.
  - **AC-MSG-018** (No destructive structural operations): Given either surface, When its operation catalogue is enumerated, Then it exposes no way to delete a category or a channel, and a token holding every scope cannot remove either.
  - **AC-MSG-019** (Channel webhook lifecycle): Given a channel, When a webhook is issued through this API, Then the response carries the tokenized URL exactly once and no later read returns the secret; When the webhook is revoked, Then a subsequent delivery to that URL is rejected with `401` while messages already posted through it remain.
  - **AC-MSG-020** (Workspace isolation): Given an identifier belonging to another workspace, When it is used against either surface, Then the response is a non-disclosing `404` (REST) or a tool error (MCP), and no record is read, created, or modified in either workspace.
  - **AC-MSG-021** (Validation and abuse limits): Given a malformed body, an unknown field, or content outside the documented bounds, When it is submitted, Then the request is rejected with `400` carrying machine-readable issues and nothing is persisted; Given the per-token rate limit is exceeded, Then the response is `429` with `Retry-After`, sharing the limiter and configuration of the webhook ingest API (NFR-SEC-003).

**Messages interaction contract (channel-webhook amendment, 2026-07-18):** The first available channel is selected when the current selection is absent; older pages prepend above the current feed without moving the reader away from the same content; a confirmed operator send refetches the feed, clears the draft only after success, and retains it on failure. The labeled multiline composer uses Enter for a newline and Ctrl+Enter to send. The feed renders `OPERATOR` as «Оператор», `WEBHOOK` as «Внешний источник», `AGENT` as «Агент» (FR-MSG-004), and historic/default `LEGACY` as «Источник не определён». Mobile navigation uses one Sheet, while channel actions remain keyboard-accessible in both sidebar and header. The channel settings dialog contains «Обзор» (rename/delete) and «Вебхуки» (independent loading, empty, error, create, one-time copy, list, and irreversible revoke states).

---

### 3.5a Contacts (2026-08-12)

**FR-CNT-001: Contact records**

- Description: A workspace-scoped address book. One record per person or organization, carrying a structured name (prefix, first, middle, last, suffix, phonetic parts, nickname, display override), an organization block (company, job title, department), a birthday that may be year-less, free-text notes, a starred flag, an optional photo, and any number of labeled details: email addresses, phone numbers, websites, chat handles, dates, related people and custom label/value pairs, plus any number of structured postal addresses. Every detail carries its own label — the well-known ones (home, work, mobile, main, fax, work fax, home fax, pager, other) are translated, and a label an imported file invented is kept verbatim.
- Priority: Must Have
- Acceptance Criteria:
  - **AC-CNT-001**: Given an operator creating a contact, When the submission carries no name part, no organization and no detail entry, Then it is rejected with a client error and no record is created.
  - **AC-CNT-002**: Given a contact with several emails or phone numbers, When it is saved, Then every entry is persisted with its own label and order, and at most one entry per kind is marked primary.
  - **AC-CNT-003**: Given a contact whose structured name is empty, When it is displayed, Then its shown name falls back through the display override, the nickname, the organization and then the first email address, and never renders as a blank row.
  - **AC-CNT-004**: Given a photo upload, When its type is outside JPEG/PNG/GIF/WebP or its size exceeds the configured limit, Then it is rejected and the stored photo is unchanged; When it is accepted, Then it is served only to an authenticated member of the owning workspace.

**FR-CNT-002: Labels, search, and starring**

- Description: Contacts are grouped by colored labels managed per workspace, filtered by label or by starred, and searched across names, organization, email, phone and notes from one box. A label carries its color and its contact count; deleting a label removes it from the contacts that carry it without deleting them.
- Priority: Must Have
- Acceptance Criteria:
  - **AC-CNT-005**: Given a search term, When it is submitted, Then the list shows every contact whose name, organization, label, note, email or phone matches it, and a phone number matches whether or not the operator typed its formatting.
  - **AC-CNT-006**: Given a filter or a page selection, When it is applied, Then it is reflected in the URL, so the view is shareable and the browser's back button returns to the previous one.
  - **AC-CNT-007**: Given two labels whose names differ only in case, When the second is created, Then it is rejected as a conflict and only one label exists.

**FR-CNT-003: Import and export**

- Description: The section reads and writes the formats the rest of the world's address books speak: vCard 2.1, 3.0 and 4.0 (including quoted-printable bodies, legacy single-byte encodings and base64 photos), Google Contacts CSV in both its current and its pre-2021 column layouts, Microsoft Outlook CSV, and Thunderbird/LDAP LDIF. The format of an uploaded file is detected from its content rather than its extension. On import the operator chooses what happens when a contact already exists: keep the existing one, update it from the file, or add a second record. Export covers the whole book, the current filter, or the current selection; photos travel in vCard only.
- Priority: Must Have
- Acceptance Criteria:
  - **AC-CNT-008**: Given a file in any supported format, When it is imported, Then its contacts, their labeled details, their addresses and their labels are created, and the response reports how many records were read, created, updated and skipped.
  - **AC-CNT-009**: Given a file that is not a recognized contacts format, When it is uploaded, Then it is rejected with a client error and nothing is created; Given a file over the configured size or contact-count limit, Then it is rejected with `413`.
  - **AC-CNT-010**: Given an exported file, When it is imported back into an empty workspace, Then every name, label, detail, address and note round-trips unchanged.
  - **AC-CNT-011**: Given the "keep the existing contact" strategy and a file holding a contact that matches an existing one by email, phone or name, When it is imported, Then the existing record is left untouched and the summary counts it as skipped.

**FR-CNT-004: Duplicate detection and merge**

- Description: Contacts that share an email address, a phone number or a display name are grouped as duplicate candidates. The operator picks which record leads and merges the group: the leading record's own values win, and everything the others knew that it lacked — details, addresses, labels, a photo, notes — is folded in rather than dropped.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-CNT-012**: Given contacts linked through different shared keys (A shares an email with B, B shares a phone with C), When duplicates are listed, Then all three appear in one group rather than in two overlapping ones.
  - **AC-CNT-013**: Given a merge, When it completes, Then the leading contact carries the union of every detail and address of the group with duplicates collapsed, the merged-away records no longer exist, and no detail present before the merge is missing afterwards.

**FR-CNT-005: Mail integration**

- Description: The mail composer suggests recipients from the address book as the operator types into To/Cc/Bcc, replacing only the address fragment being typed, and the reading pane offers to create a contact from the message's sender.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-CNT-014**: Given a partial address typed into a recipient field, When a contact matches it by address or by name, Then it is offered as a suggestion, and accepting one replaces only the fragment being typed while the addresses already entered are untouched. An address that matches nothing is still accepted as typed.

**FR-CNT-006: Agent-facing Contacts API**

- Description: The address book is also reachable by an API token rather than a browser session, published twice over one service layer — as MCP tools on `POST /api/mcp` and as the REST family `/api/v1/contacts/**` — under two scopes on the existing workspace token (FR-WH-002): `contacts:read` and `contacts:write`. The write scope covers file import, structured JSON creation and contact photos. Structured creation accepts up to 500 contacts atomically, never performs duplicate matching, and is idempotent so a caller can retry after losing a response without creating a second copy.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-CNT-015**: Given a request to either surface, When it presents no token, an unknown or revoked token, a channel-scoped webhook token, or a token carrying no MCP scope, Then it is rejected with `401` and a bearer challenge; When the token's scopes lack the operation's requirement, Then it is rejected with `403`; and in both cases nothing is read or written.
  - **AC-CNT-016**: Given an identifier belonging to another workspace, When it is used against either surface, Then the response is a non-disclosing `404` (REST) or a tool error (MCP), and no record is read or modified in either workspace.
  - **AC-CNT-017**: Given 1–500 valid JSON contacts and a new caller-scoped idempotency key, When the batch is created through REST or MCP, Then all contacts are committed in input order in one transaction and the response returns every created id; contacts sharing an email, phone or name remain separate records.
  - **AC-CNT-018**: Given a completed structured create, When the exact normalized input is retried with the same caller and idempotency key, Then the original ordered ids are returned and no contact is created; When changed input reuses that key, Then the request is rejected as a conflict and no data changes.
  - **AC-CNT-019**: Given a structured batch containing an unknown or foreign-workspace label id, When it is submitted, Then the whole batch is rejected before any contact is created.
  - **AC-CNT-020**: Given a created contact and valid JPEG, PNG, GIF or WebP bytes within the configured limit, When an MCP caller invokes `contact_photo_set`, Then the photo is stored with its content type; malformed base64, unsupported content types and oversized decoded data are rejected without changing the stored photo.

**Contacts interaction contract:** The list is a table with a checkbox column; a selection reveals the bulk actions (delete, star, add or remove a label) and hides them again when it is cleared. A row's name opens `/contacts/[id]`; the star toggles in place. The section sidebar holds the two standing views (all, starred), the workspace's labels with their counts, and the duplicates screen. Import shows a summary of what it did rather than closing silently, and points at the duplicates screen when it created records. Photos are shown as an initials tile when a contact has none, using the same deterministic coloring the mail client uses for senders.

---

### 3.6 Logs

**FR-LOG-001: Log viewing, filtering, sorting**

- Description: View log entries and filter/sort by various criteria.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-LOG-001**: Given log entries exist, When the user opens the Logs section, Then a paginated list is displayed with, per entry, timestamp, severity/level, source, and message.
  - **AC-LOG-002**: Given the log list, When the user filters by level, source, or a text query, Then only matching entries are shown.
  - **AC-LOG-003**: Given the log list, When the user sorts by timestamp (ascending/descending), Then the list order updates accordingly.
  - **AC-LOG-004**: Given more log entries than one page, When the user views the list, Then pagination limits page size and allows navigation (see NFR-PERF-001).

**FR-LOG-002: Log ingest via webhook**

- Description: External systems push log entries via the unified webhook ingest API. Logs use the `log` webhook ingest `type`.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-LOG-005**: Given a valid webhook request with a log payload (level, source, message, optional timestamp), When it is accepted, Then a log entry is created and visible in the Logs section.

---

### 3.7 Alerts

**FR-ALR-001: Alert categories**

- Description: Alerts support categorization.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-ALR-001**: Given the Alerts section, When the user creates an alert category, Then it is persisted and available for grouping/filtering alerts.
  - **AC-ALR-002**: Given an existing alert category, When the user renames or deletes it, Then the change is persisted; when a category with alerts is deleted, its alerts are either reassigned to uncategorized or cascaded (deleted) — implementation may choose either strategy; the executable assertion is the no-orphan invariant only (no alert remains pointing to a deleted category).
  - **AC-ALR-009**: Given two category names that differ only in case or surrounding whitespace, When either is created or arrives in an ingest payload, Then they resolve to a single category.

**FR-ALR-002: Alert viewing, filtering, sorting**

- Description: View, organize, filter, sort, and delete alerts. Acknowledge and resolve workflows are excluded in this iteration (Q-7).
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-ALR-003**: Given alerts exist, When the user opens the Alerts section, Then a paginated list is displayed with, per alert, category, severity, source, message, and timestamp.
  - **AC-ALR-004**: Given the alert list, When the user filters by category, severity, or a text query, Then only matching alerts are shown; filtering by "no category" returns exactly the alerts that have none.
  - **AC-ALR-010**: Given an alert, When an authenticated operator assigns it to a category or clears its category, Then the change is persisted, recorded in Activity, and the alert's category provenance becomes "manual".
  - **AC-ALR-005**: Given the alert list, When the user sorts by a supported criterion (e.g., timestamp or severity), Then the order updates accordingly.
  - **AC-ALR-006**: Given more alerts than one page, When the user views the list, Then pagination limits page size and allows navigation (see NFR-PERF-001).
  - **AC-ALR-008**: Given an existing alert, When an authenticated operator confirms deletion, Then the alert is deleted and no longer appears in the list; acknowledge and resolve actions are unavailable.

**FR-ALR-003: Alert ingest via webhook**

- Description: External systems send alerts via the unified webhook ingest API. Alerts use the `alert` webhook ingest `type`.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-ALR-007**: Given a valid webhook request with an alert payload (severity, source, message, optional category, optional timestamp), When it is accepted, Then an alert is created and visible in the Alerts section; a payload without a category yields an alert with no category rather than a rejection.

---

### 3.8 Webhook Ingest API (unified)

**FR-WH-001: Authenticated webhook ingest for Mail, Messages, Logs, Alerts**

- Description: A single, consistent webhook ingest mechanism that lets external systems push entries into the Mail, Messages, Logs, and Alerts sections. It must support token authentication, a defined payload format, optional-key idempotency, size limits, and rate limiting.
- Priority: Must Have (Later). _This is the shared backbone for AC-MAIL-006, AC-MSG-005, AC-LOG-005, AC-ALR-007._
- Acceptance Criteria:
  - **AC-WH-001**: Given a webhook request with no token or an invalid/revoked token, When it is received, Then it is rejected with HTTP 401 and no entry is created.
  - **AC-WH-002**: Given a webhook request with a valid token but a payload that fails schema validation for its target type, When it is received, Then it is rejected with HTTP 400 including a machine-readable error, and no entry is created.
  - **AC-WH-003**: Given a webhook request with a valid token and a valid payload for a supported type (`mail`, `message`, `log`, `alert`), When it is received, Then the corresponding entry is created **synchronously** and the response is **HTTP 201** with the created entry's identifier (the entry is durably persisted before the response returns; see AC-WH-007).
  - **AC-WH-004** (Idempotency): Given two webhook requests carrying the **same client-supplied idempotency key** and the same token, When both are received, Then only one entry is created and the second response indicates the existing entry (returning its identifier) rather than creating a duplicate. Idempotency keys are scoped per token: the same key presented under a different token creates a separate entry.
  - **AC-WH-010** (No-key behavior): Given a webhook request that **omits the optional idempotency key**, When it is received — including on a sender retry — Then it is processed as a new create and MAY produce a duplicate entry; deduplication is guaranteed **only** when an idempotency key is supplied (AC-WH-004).
  - **AC-WH-005** (Rate limiting): Given a token that exceeds its configured request rate, When further requests arrive within the window, Then they are rejected with HTTP 429 and a retry indication, and no entries are created for the throttled requests.
  - **AC-WH-006**: Given a webhook targeting an unsupported type, When it is received, Then it is rejected with HTTP 400 and no entry is created.
  - **AC-WH-011** (Body limits): Given a webhook request whose body exceeds the configured maximum size or whose body is not parseable JSON, When it is received, Then it is rejected with **HTTP 413** (oversized) or **HTTP 400** (unparseable) respectively, and no entry is created.
  - **AC-WH-007**: Given a valid ingest that succeeds, When the target section is subsequently viewed by an authenticated user, Then the ingested entry appears there (end-to-end path is observable; consistent with the synchronous create in AC-WH-003).

**FR-WH-002: Webhook token management**

- Description: Any authenticated member of the active workspace can provision and revoke incoming webhooks for a channel. Every newly created channel webhook is bound to exactly one channel. Pre-existing and newly managed legacy tokens whose `channelId` is null remain workspace-wide for compatibility and continue through `/api/webhook-tokens/**` and `POST /api/webhooks/<type>`; those legacy management routes must neither list nor revoke channel-scoped credentials. This precisely supersedes Q-9 only for new channel webhooks.
- Priority: Must Have (Later)
- Acceptance Criteria:
  - **AC-WH-008**: Given an authenticated workspace member and an existing channel in the active workspace, When they create a named channel webhook, Then a 24-random-byte secret is generated, only its SHA-256 hash and display prefix are stored, and the tokenized URL is returned and shown once. List responses never contain the secret or hash.
  - **AC-WH-009**: Given an existing channel webhook, When an authenticated member of the same workspace revokes it, Then the first and repeated revoke return HTTP 204 and subsequent requests presenting that URL are rejected with HTTP 401. Foreign workspace/channel/webhook identifiers return a non-disclosing HTTP 404.

**Channel webhook wire contract:**

- Management requires a session, matching `X-Inspoter-Workspace`, and workspace membership: `GET /api/channels/<channel-id>/webhooks` → `200` metadata array; `POST` to the same path with strict `{ "name": string }` trimmed to 1–80 characters → `201 { webhook, url }`; `DELETE /api/channels/<channel-id>/webhooks/<webhook-id>` → `204`. The returned `url` is a same-origin relative path and is never recoverable after the creation response.
- Public delivery is `POST /api/webhooks/channels/<webhook-id>/<token>` with strict JSON `{ "content": string, "author"?: string }`. Trimmed `content` is 1–4000 characters; optional trimmed `author` is 1–80 and defaults to the webhook name. Unknown fields, including `channelId`, are rejected and the stored webhook relation supplies the destination.
- `Idempotency-Key` is optional; when present it is 1–128 printable ASCII characters. A new committed message returns `201 { id }`; a completed replay returns `200 { id }`; malformed JSON/schema/key returns `400`; invalid, revoked, or cascade-deleted credential returns `401`; an oversized body returns `413`; throttling returns `429` with `Retry-After`. Same-token/key concurrency must commit exactly one message and one idempotency record; a losing transaction returns the winner's id.

**FR-WH-003: Discord-compatible webhooks (both directions)**

- Description: Inspoter speaks Discord's webhook wire format so integrations already able to post to a Discord channel work against Inspoter by changing one URL, and so Inspoter events can be delivered to a Discord channel or to a receiver written against Discord Webhook Events. The normative contract, including every accepted-and-ignored field and every deliberate deviation, is [`specs/discord-webhook-compatibility.md`](../specs/discord-webhook-compatibility.md). The existing contracts of FR-WH-001 and FR-WH-002 are unchanged and remain supported.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-WH-012** (Ingress): Given an existing channel webhook credential and a Discord Execute Webhook payload sent to `POST /api/discord/webhooks/<webhook-id>/<token>`, When it is received, Then a channel message is created with the payload's `content`, `username`, `avatar_url` and up to ten `embeds`, and the response is **HTTP 204** with no body, or **HTTP 200** with a Discord message object when `wait=true`. No new credential is issued and the native channel route keeps working with the same pair.
  - **AC-WH-013** (Discord error shape): Given a Discord request that carries nothing displayable, exceeds a documented limit, is unparseable, is oversized, presents an unknown or revoked credential, or exceeds the rate limit, When it is received, Then the response uses Discord's error shape — `{ message, code, errors? }` with `50006`, `50035`, `40005` or `401: Unauthorized`, or the `{ message, retry_after, global }` body plus `X-RateLimit-*` headers for **HTTP 429** — and no message is created.
  - **AC-WH-014** (Egress to Discord): Given an outgoing webhook whose format is `DISCORD_EXECUTE`, When a subscribed event fires, Then the delivery body is a Discord Execute Webhook payload carrying one embed derived from the event, and a `429` response is retried after the interval its `retry_after` states rather than the generic backoff ladder.
  - **AC-WH-015** (Egress as Discord): Given an outgoing webhook whose format is `DISCORD_EVENTS`, When it is created and when a subscribed event fires, Then the receiver is sent a `type: 0` PING and then `type: 1` event envelopes, each signed with Ed25519 over `timestamp + body` in `X-Signature-Ed25519` / `X-Signature-Timestamp` and verifiable with the public key shown to the operator, and repeated terminal failures disable the webhook automatically.

---

### 3.9 Provider Abstraction (cross-cutting)

**FR-PROV-001: Provider abstraction with independent per-provider modes**

- Description: External DNS and server integrations use a common provider boundary. Each provider selects its mode independently from its deployment credential: absent means deterministic workspace-owned mock mode, valid means real mode through an exclusive active-workspace resource binding, and configured but invalid or revoked means a provider-specific error without mock fallback (Q-11, Q-13).
- Priority: Must Have (Later) — foundational for Domains/Servers slices.
- Acceptance Criteria:
  - **AC-PROV-001**: Given an individual provider has no configured credential, When Domains or Servers uses that provider, Then it returns deterministic data isolated to the active workspace and makes zero external network calls; every other provider continues in its independently selected mode.
  - **AC-PROV-002**: Given an individual provider has a valid configured credential and a resource is exclusively bound to the active workspace, When Domains or Servers uses that local binding, Then the abstraction routes to the real provider without a code change; an invalid/revoked credential returns a provider-specific authentication error with no mock fallback; a foreign binding returns not-found and makes zero provider calls.
  - **AC-PROV-003**: Given a provider operation is not supported by a given provider, When it is invoked, Then the abstraction returns a well-formed "unsupported operation" result rather than throwing an unhandled error.

---

### 3.10 Workspaces

**FR-WS-001: Workspaces (CRUD)**

- Description: Every visible and operable content area is workspace-scoped: Bookmarks, Domains and DNS records, Servers, Mail, Messages, Logs, Alerts, webhook tokens, Settings state, categories, child entities, provider-resource bindings, mock state, caches, and cursors. Provider credentials remain deployment-scoped `.env` secrets. A workspace owns local provider bindings, never the upstream resource itself. Operators can create, rename, and delete workspaces; a default workspace is provisioned automatically on first operator registration.
- Priority: Must Have (Later, post-Slice-1)
- Acceptance Criteria:
  - **AC-WS-001**: Given the first operator is provisioned (env-seeded bootstrap or a fresh seed run), When registration/seeding completes, Then a default workspace is created and that operator is made its member (owner role) without any additional manual step.
  - **AC-WS-002**: Given an authenticated operator, When they submit a workspace-create request with a name, Then a new workspace is persisted (with a unique slug derived from the name) and the operator becomes its owner; When the name is empty, Then a validation error is shown and no workspace is created.
  - **AC-WS-003**: Given a workspace the operator owns, When they rename it, Then the new name is persisted and reflected everywhere the workspace name is displayed (e.g., the workspace switcher). The slug is set at creation and never changes; renaming a workspace changes only its name.
  - **AC-WS-004**: Given an owner deletes a workspace after every provider binding is idle, When deletion commits, Then all local content and provider-resource bindings cascade-delete, no upstream domain, DNS record, server, or other provider resource is deleted, and affected sessions fall back deterministically to another membership or to login/workspace selection. The last owner and last workspace membership cannot be removed through rename/delete/member operations.

**FR-WS-002: Workspace membership and invite**

- Description: New operator accounts are **not** self-service; they are created invite-only by an existing workspace owner. An owner can either grant access to an already-existing operator (by username) or create a brand-new operator account as part of adding them to the workspace.
- Priority: Must Have (Later, post-Slice-1)
- Acceptance Criteria:
  - **AC-WS-005**: Given a workspace owner and an existing operator username not yet a member, When the owner adds that operator to the workspace, Then a `WorkspaceMember` record is created linking the operator to the workspace and the operator gains access to that workspace's content on next workspace switch/login.
  - **AC-WS-006**: Given a workspace owner and a username that does not yet exist, When the owner invites a new user by supplying a username and password, Then a new operator account is created and simultaneously added as a member of that workspace, and the new operator can subsequently log in with those credentials.
  - **AC-WS-007**: Given a workspace owner and an existing member of that workspace, When the owner removes that member, Then the corresponding `WorkspaceMember` record is deleted and the removed operator can no longer access that workspace's content (other workspaces they belong to are unaffected), except that an already open indicator stream keeps sending counts until it reconnects (accepted residual risk R-13).
  - **AC-WS-008**: Given two or more operators are members of the same workspace, When each authenticates and selects it, Then each independently sees and can act on the same shared Bookmarks, Domains/DNS, Servers, Mail, Messages, Logs, Alerts, token, and Settings state permitted by their `OWNER` or `MEMBER` role.

**FR-WS-003: Workspace switching (per browser tab)**

- Description: An operator who belongs to more than one workspace can work in any of them, including several at once in different browser tabs. **Active workspace of a tab**, the single definition this document uses: the workspace named by the `/w/<slug>` segment of the tab's current URL, after any locale prefix (for example `/w/acme/notes/123` or `/ru/w/acme/notes/123`), provided the operator is a member of it. It scopes every read, write, cache, cursor, local provider binding, and provider-backed operation made from that tab, and it is independent of every other tab of the same session. Pages resolve it from the URL after a membership check. Session-authenticated browser APIs receive it as the `X-Inspoter-Workspace` selector. The server honours the selector only after it verifies membership on every request, and the selector never grants authority beyond the operator's own memberships (NFR-SEC-004). The session keeps only the **last-used workspace** (`Session.activeWorkspaceId`). It resolves URLs that carry no workspace prefix (AC-WS-014) and never changes the workspace of an open tab. Wherever this document says "active workspace" without qualification, it means the active workspace of the tab.
- Priority: Must Have (Later, post-Slice-1)
- Acceptance Criteria:
  - **AC-WS-009**: Given an authenticated operator, When a page under `/w/<slug>/...` of a workspace they belong to renders, or they call `POST /api/workspaces/switch` with one of their memberships, Then that workspace is persisted on the session as the last-used workspace (`activeWorkspaceId`), and the change never alters the workspace of an already open tab; When the session has no last-used workspace or it is no longer one of the operator's memberships (e.g., after that workspace was deleted), Then entries without a workspace prefix resolve to the operator's default workspace, else to the earliest remaining membership, else to the no-workspace screen.
  - **AC-WS-010**: Given the workspace switcher in the sidebar of a tab on `/w/<a>/<section>/...`, When the operator selects another membership B, Then that tab navigates without a full page reload to `/w/<b>/<section>` (the root of the same section, with the locale prefix preserved), and Bookmarks, Domains, DNS records, Servers, Mail, Messages, Logs, Alerts, tokens, and Settings show B's state; other open tabs keep their workspace; stale in-flight responses do not repaint B, except for the accepted residual window in R-13; each switcher entry is a link that can also be opened in a new tab.
  - **AC-WS-011**: Given an operator with access to multiple workspaces, When they read or mutate any section, category, child, token, provider binding, mock resource, cache entry, or cursor, Then only active-workspace state is visible or operable (the one accepted exception is the residual window in R-13). Foreign or missing local ids return a non-disclosing not-found response before queries cross the ownership boundary or provider/network calls occur.
  - **AC-WS-012**: Given an operator who is a member of workspaces A and B, When tab 1 shows `/w/<a>/...` and tab 2 shows `/w/<b>/...` in the same browser session, Then reads and writes made from each tab affect only that tab's workspace, and navigation or a workspace switch in one tab never changes the workspace shown or acted on in the other.
  - **AC-WS-013**: Given an authenticated operator, When they request `/w/<slug>/...` where the slug is unknown or names a workspace they are not a member of, Then both cases return the same non-disclosing 404 page, rendered without the workspace shell, with no workspace data and no change to the last-used workspace.
  - **AC-WS-014**: Given an authenticated operator, When they request a URL without a workspace prefix (`/<section>/...`, with or without a locale prefix) or arrive through login or the root entry, Then the tab ends at `/w/<slug>/<section>/...` (HTTP 307 for a document request) with the locale prefix, the remaining path, and the query preserved. The slug is chosen in this order: (1) the workspace that owns the entity of a single-entity deep link (`/notes/<id>`, `/kanban/<id>`, `/contacts/<id>`, `/services/<id>`, `/servers/<id>`, `/agents/<id>`, `/agents/runs/<id>`, `/agents/chats/<id>`, `/dashboards/<id>`) when the operator is a member of it; (2) otherwise the workspace of a same-origin Referer whose path starts with `/w/<slug>`, when the operator is a member of it; (3) otherwise the last-used workspace (AC-WS-009). A first segment that is not a workspace section returns 404. An operator with no membership reaches the no-workspace screen. For an entity in a workspace the operator does not belong to, the slug is chosen as if the link carried no id (steps 2–3); the path keeps the id, and the entity's existence is not disclosed.
  - **AC-WS-015**: Given a session-authenticated browser API request, When `X-Inspoter-Workspace` names a workspace the operator is a member of, Then the server acts in that workspace regardless of the session's last-used workspace and leaves the last-used workspace unchanged; When the header is missing or malformed (empty, non-ASCII, or over 128 bytes), Then it returns `400 WORKSPACE_CONTEXT_REQUIRED`; When the header names an unknown workspace id or a workspace the operator is not a member of, Then it returns the same `403 WORKSPACE_ACCESS_DENIED` for both; every rejection happens before any business query, cache read, write, binding lookup, or provider call; the two header-less GETs (indicator stream, contact photo) apply the same rules to the `workspace` query parameter.

Members may use normal content, DNS, server power actions, create workspaces, list members, and manage Mail accounts, labels, assignments, and automatic filter rules within the active workspace. Owners have those permissions and additionally manage workspace metadata, membership, provider discovery/claim/removal, and binding transfer. Operators without active-workspace membership cannot access or mutate its Mail configuration. This is the complete `OWNER`/`MEMBER` distinction for this iteration; granular RBAC remains out of scope. AC-WS-008, AC-WS-010, and AC-WS-011 remain `PARTIAL` by facet through R2.7 and become `PASS`, and the workspace family 11/11, only after the R2.8 two-workspace/two-member all-section runtime gate. AC-WS-012..015 (Q-16) are verified by the slices of `docs/plans/workspace-in-url.md` and are outside that 11/11 count.

---

### 3.11 Real provider enablement

**FR-REAL-001: Incremental real-account provider enablement**

- Description: The operator can use real Cloudflare DNS, Hetzner Cloud, Hetzner DNS, and GoDaddy accounts as credentials become available through environment configuration. Enablement priority is Cloudflare DNS → Hetzner Cloud → Hetzner DNS → GoDaddy (Q-11). Credentials and secret values never appear in this document.
- Priority: Must Have for each provider enabled under Q-11
- Workspace rule: Every `-001` and `-002` criterion operates through an active-workspace local binding with a stable provider-account key and remote resource id. A foreign or missing binding returns a non-disclosing not-found response with zero provider calls. Account identity mismatch blocks the operation; display-name matching never claims or transfers a resource.
- Safety rule: Provider discovery, claim, transfer, removal, and mutation follow the owner/member and reconciliation rules in §3.10. Removing a local binding or workspace never deletes the upstream resource.
- Acceptance Criteria:
  - **AC-REAL-CF-001**: Given a valid configured Cloudflare credential, When the operator opens Domains and its DNS views, Then the UI shows real zones and records from that Cloudflare account.
  - **AC-REAL-CF-002**: Given Cloudflare is enabled with a valid configured credential and a DNS record suitable for mutation, When the operator creates, updates, and deletes the record, Then every create, update, and delete operation reaches Cloudflare, and a subsequent provider reread after each operation confirms respectively that the record exists with the created values, reflects the updated values, and no longer exists.
  - **AC-REAL-CF-003**: Given a configured but invalid or revoked Cloudflare credential, When Domains loads, Then Cloudflare shows a provider-specific authentication error, data from healthy configured providers remains available, and the page does not crash.
  - **AC-REAL-CF-004**: Given Cloudflare real mode is configured or used, When application responses and logs are inspected, Then the Cloudflare credential value is absent.
  - **AC-REAL-HC-001**: Given a valid configured Hetzner Cloud credential, When the operator opens Servers, Then the UI shows real servers and their current states from that Hetzner Cloud account.
  - **AC-REAL-HC-002**: Given a valid configured Hetzner Cloud credential and a supported start, stop, or restart action, When the operator completes the action, Then Hetzner Cloud receives it and a subsequent provider poll confirms the resulting server state.
  - **AC-REAL-HC-003**: Given a configured but invalid or revoked Hetzner Cloud credential, When Servers loads, Then Hetzner Cloud shows a provider-specific authentication error, data from healthy configured providers remains available, and the page does not crash.
  - **AC-REAL-HC-004**: Given Hetzner Cloud real mode is configured or used, When application responses and logs are inspected, Then the Hetzner Cloud credential value is absent.
  - **AC-REAL-HD-001**: Given a valid configured Hetzner DNS credential, When the operator opens Domains and its DNS views, Then the UI shows real zones and records from that Hetzner DNS account.
  - **AC-REAL-HD-002**: Given Hetzner DNS is enabled with a valid configured credential and a DNS record suitable for mutation, When the operator creates, updates, and deletes the record, Then every create, update, and delete operation reaches Hetzner DNS, and a subsequent provider reread after each operation confirms respectively that the record exists with the created values, reflects the updated values, and no longer exists.
  - **AC-REAL-HD-003**: Given a configured but invalid or revoked Hetzner DNS credential, When Domains loads, Then Hetzner DNS shows a provider-specific authentication error, data from healthy configured providers remains available, and the page does not crash.
  - **AC-REAL-HD-004**: Given Hetzner DNS real mode is configured or used, When application responses and logs are inspected, Then the Hetzner DNS credential value is absent.
  - **AC-REAL-GD-001**: Given a valid configured GoDaddy credential, When the operator opens Domains and its DNS views, Then the UI shows real domains and records from that GoDaddy account.
  - **AC-REAL-GD-002**: Given GoDaddy is enabled with a valid configured credential and a DNS record suitable for mutation, When the operator creates, updates, and deletes the record, Then every create, update, and delete operation reaches GoDaddy, and a subsequent provider reread after each operation confirms respectively that the record exists with the created values, reflects the updated values, and no longer exists.
  - **AC-REAL-GD-003**: Given a configured but invalid or revoked GoDaddy credential, When Domains loads, Then GoDaddy shows a provider-specific authentication error, data from healthy configured providers remains available, and the page does not crash.
  - **AC-REAL-GD-004**: Given GoDaddy real mode is configured or used, When application responses and logs are inspected, Then the GoDaddy credential value is absent.

Each provider selects its mode independently under AC-PROV-001..002: an absent credential yields deterministic workspace-isolated mock data and zero external calls; a valid configured credential enables real mode only for resources exclusively bound to the active workspace; and an invalid or revoked credential yields that provider's authentication error without mock fallback. Switching workspace changes the visible and operable Domains/Servers set. Removing a binding or deleting a workspace deletes local state only and never deletes the upstream resource.

---

### 3.12 Optional demo data

**FR-DEMO-001: Optional production-separated demo seed**

- Description: An operator can choose the `db:seed:demo` outcome in a non-production environment to populate a representative, reusable demonstration without changing the default production seed (Q-12).
- Priority: Must Have
- Acceptance Criteria:
  - **AC-DEMO-001**: Given a fresh non-production installation, When the operator runs the optional `db:seed:demo` outcome, Then representative data becomes visible in all seven product sections: Bookmarks, Domains, Servers, Mail, Messages, Logs, and Alerts.
  - **AC-DEMO-002**: Given demo data already exists, When the operator runs the optional demo seed again, Then no duplicate demo records are created and existing demo identities remain stable.
  - **AC-DEMO-003**: Given a production environment or production dataset, When demo seeding is considered or requested, Then demo records are not added to or mixed with production data; the optional demo outcome remains separated in a non-production environment or explicitly designated demo workspace.

### 3.13 Workspace backup & restore

**FR-BCK-001: Encrypted workspace export by section**

- Description: A workspace owner exports selected sections of the active workspace into a single encrypted `.inspot-backup` file from `/settings/backup` (`POST /api/backup/export`). Any non-empty subset of the nine sections is selectable: bookmarks, messages, mail, logs, alerts, services, webhooks, providers, workspaceSettings. The archive is sealed with an operator-supplied passphrase (minimum 10 characters): AES-256-GCM over gzip(JSON), key derived with scrypt (format v1, `src/lib/backup/format.ts`). The payload carries a manifest (schemaVersion 1, exportedAt, appVersion, workspace metadata incl. hiddenSections, selected sections, per-model counts) plus per-model record arrays. Operators, memberships, sessions, external identities, webhook delivery attempts, and idempotency keys are never exported.
- Priority: Must Have (backup slice)
- Acceptance Criteria:
  - **AC-BCK-008**: Given an export with only a subset of sections selected (e.g. bookmarks only), When the archive is produced and later imported, Then the payload contains only the selected sections' model arrays; a replace import deletes only sections present in the archive (a pre-existing log entry survives a bookmarks-only replace); and a webhooks-only archive (without the messages section) imports channel-scoped tokens with `channelId` nulled out.

**FR-BCK-002: Import with replace/merge and id regeneration**

- Description: A workspace owner restores an archive into the active workspace (`POST /api/backup/import`, multipart `{file, passphrase, mode}`) in one of two modes. `merge` (default) adds the archive's records to existing content; `replace` first deletes the workspace rows of exactly the sections present in the archive (children first) and then imports. In both modes every id is regenerated with foreign-key remapping, and the whole import runs in a single interactive transaction (timeout `BACKUP_IMPORT_TX_TIMEOUT_MS`). Transient state is reset on import: mail account `syncStatus` → `IDLE` (next sync scheduled immediately), service `nextCheckAt` → now, provider binding `operationState` → `IDLE` with a cleared operation lease. Collision guards are global to the instance: a webhook token whose `tokenHash` already exists and a provider binding whose natural key `(provider, accountKey, resourceType, mode, remoteId)` already exists are skipped and counted; importing while the source workspace still exists on the same instance therefore skips those rows — the disaster-recovery path (source gone) imports them fully. An archive is memory-bound in v1 and limited by `BACKUP_MAX_IMPORT_BYTES` (413 over the limit).
- Priority: Must Have (backup slice)
- Acceptance Criteria:
  - **AC-BCK-001**: Given a workspace with content in every section exported with all nine sections, When the archive is merge-imported into a fresh workspace, Then a full copy of every exported model is created with newly generated ids and remapped relations (category parent/child hierarchy preserved), original `createdAt` timestamps, BigInt fields (e.g. mail folder `uidValidity`) and attachment bytes preserved exactly, an imported provider credential decrypts to the original secret under the local `CREDENTIAL_ENCRYPTION_KEY`, and the imported mail account's `syncStatus` is reset to `IDLE`.
  - **AC-BCK-002**: Given a workspace with pre-existing content, When an archive is imported in replace mode, Then the rows of every section present in the archive are wiped and replaced so per-model counts equal the archive's manifest counts exactly (no accumulation), pre-existing extra rows in those sections are removed, and the archive manifest's `hiddenSections` are applied to the workspace.
  - **AC-BCK-003**: Given the same workspace an archive was exported from, When the archive is merge-imported back into it, Then per-model counts double with newly generated ids (bookmarks and categories are never reused by name) and no unique-constraint violation occurs, except that an `AlertCategory` with the same name is reused instead of duplicated and colliding rows are skipped per AC-BCK-005.
  - **AC-BCK-004**: Given an import with a wrong passphrase, a file truncated below the 53-byte header, or a version byte other than 1, When the import is attempted, Then it is rejected with `BACKUP_PASSPHRASE_INVALID_OR_CORRUPT`, `BACKUP_INVALID_FILE`, or `BACKUP_UNSUPPORTED_VERSION` respectively (HTTP 400) and nothing is imported; a wrong passphrase and a tampered/corrupt ciphertext are intentionally indistinguishable (single AES-GCM authentication failure).
  - **AC-BCK-005**: Given an archive containing a webhook token whose `tokenHash` already exists on the instance (globally unique), When the archive is merge-imported, Then that token row is skipped and counted in the summary's `skipped` counter while the original token row continues to exist uniquely and keeps working; the same global skip rule applies to a `ProviderResourceBinding` whose natural key already exists.
  - **AC-BCK-006**: Given a merge import of an archive containing the system WEBHOOK mail account into a workspace that already has its own WEBHOOK account, When the import completes, Then no second WEBHOOK-kind account is created — the archive's account is remapped onto the existing one and its folders are reused by `path` — the archive's mail items land in the reused folder, and the source workspace's own webhook account and items are untouched.
  - **AC-BCK-007**: Given a workspace `MEMBER`, When they invoke export or import, Then the request is rejected (403, `requireWorkspaceOwner` at the service boundary) and nothing is exported or imported; Given the workspace `OWNER`, Then the same call is authorized.

**FR-BCK-003: Secret portability via the archive passphrase**

- Description: Encrypted-at-rest secrets (`MailAccount` passwords, `OutgoingWebhook` signing secrets, `ProviderCredential` payloads) are exported **decrypted** as `secretData` inside the sealed archive — the archive passphrase is the sole protection in transit — and re-encrypted with the target deployment's local `CREDENTIAL_ENCRYPTION_KEY` at import. This makes an archive portable across deployments with different encryption keys. A workspace secret that cannot be decrypted at export fails with `BACKUP_SECRET_DECRYPT_FAILED` (500); a deployment without `CREDENTIAL_ENCRYPTION_KEY` rejects export/import with 503.
- Priority: Must Have (backup slice)
- Acceptance Criteria: no additional IDs — the executable assertions are the secret round-trip inside AC-BCK-001 (imported credential decrypts to the original value under the local key) and the sealed-container guarantees of AC-BCK-004.

---

### 3.14 Agent surface (2026-08-23)

FR-MSG-004 and FR-CNT-006 opened Messages and Contacts to an API token. This section extends the same contract to the remaining operator-facing sections and states the limits that hold across all of them. Nothing here changes what an operator can do in the interface, and no requirement above is amended.

**FR-AGT-001: Agent surface across the operator-facing sections**

- Description: Every section an operator works in daily is reachable by an API token rather than a browser session, published twice over one service layer — as MCP tools on `POST /api/mcp` and as the REST family `/api/v1/**` — under the read/write scope pair of the section on the existing workspace token (FR-WH-002). Bookmarks (`bookmarks:*`), Kanban (`kanban:*`), Mail (`mail:*`) and monitored Services (`services:*`) join Messages (FR-MSG-004) and Contacts (FR-CNT-006); Alerts, Servers and Logs remain read-only. Both surfaces answer the same question the same way because the shared predicates live in the service layer, not in either adapter.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-AGT-001** (Scoped token access): Given a request to either surface, When it presents no token, an unknown or revoked token, a channel-scoped webhook token, or a token carrying no MCP scope, Then it is rejected with `401` and a bearer challenge; When the token's scopes lack the operation's requirement, Then it is rejected with `403` — and in both cases nothing is read or written.
  - **AC-AGT-002** (Workspace isolation): Given an identifier belonging to another workspace, When it is used against either surface, Then the response is a non-disclosing `404` (REST) or a tool error (MCP), and no record is read or modified in either workspace.
  - **AC-AGT-003** (Surface parity): Given an operation published on both surfaces, When it is invoked through MCP and through `/api/v1`, Then both reach the same service function and produce the same change, including the outgoing webhooks a kanban card write raises. **Carve-out (2026-12-12, FR-AGT-004):** the `apps:read` and `apps:write` tools are agent-only. They are published on neither surface, are not subject to this parity rule, and add no REST counterpart; FR-MGT-002 / AC-MGT-005 is the precedent for agent-only tools.
  - **AC-AGT-004** (Attribution): Given a write through the REST family, Then it is journalled in `Activity` under the token's id and name; Given a row that records its own author — a kanban comment or a message — Then it carries the token's id and name, and a message additionally carries `MessageOrigin.AGENT`.

**FR-AGT-002: What a token may not do**

- Description: Three classes of action are withheld from both surfaces. First, a delete that cascades into content the caller never saw: a kanban board or column, a bookmark category, a Messages category or channel, and a mail account — extending AC-MSG-018's rule to every section. Deleting a leaf (card, checklist item, comment, bookmark, label, message, service, contact) is allowed. Second, mail account credentials: creating, editing, deleting and testing an IMAP/SMTP account would carry a password through an assistant's context, so accounts stay an operator action in `/settings/mail` while reading, organizing, sending, filter rules and on-demand sync are published. Third, server power actions: `servers:read` has no write counterpart.
- Priority: Must Have
- Acceptance Criteria:
  - **AC-AGT-005** (No cascading delete): Given a token holding every scope, When it lists the available tools or the documented REST paths, Then no operation deletes a kanban board or column, a bookmark category, a Messages category or channel, or a mail account; and the guarantee is pinned by name so adding such an operation fails the suite first.
  - **AC-AGT-006** (No mail credentials): Given a token holding `mail:read` and `mail:write`, When it lists mail accounts, Then no password or password hint is returned, and no operation creates, edits, deletes or tests an account.
  - **AC-AGT-007** (Author-only comment deletion): Given a kanban comment written by an operator or by a different token, When a token attempts to delete it, Then the response is the same non-disclosing `404` a foreign id would produce and the comment remains.

**FR-AGT-003: One documented contract**

- Description: `specs/openapi.json` documents every `/api/v1` path and is rendered at `/settings/api-docs`. The inventory of paths and the methods allowed on each is pinned in exactly one place, `scripts/check-public-openapi.mjs`, which the full CI profile runs before the rest of the suite; the unit assertions and the api-docs end-to-end test read the specification rather than restating it. Shared auth, limit and error answers are declared once under `components.responses`.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-AGT-008** (Documented surface): Given the specification, When the contract gate runs, Then the declared paths and methods match the pinned inventory exactly, every operation carries a unique operation id and bearer security, and the rendered reference at `/settings/api-docs` shows those paths and no others.

**FR-AGT-004: In-app agents act in self-hosted apps (PLANNED, not yet implemented)**

- Description: An in-app agent (`/agents`) may read from, and in v1 write to, the self-hosted apps the operator connected under `/settings/integrations` (for example Seerr, Radarr, Sonarr, qBittorrent), through agent-only tools under the new `apps:read` and `apps:write` scopes. Every capability is off by default and passes three operator gates: (1) the connection exists; (2) the connection's **Assistant access** is Off, Read, or Read and write — default Off, and Read and write is offered only for an app that has write tools; (3) the agent holds the scope and lists the connection among its target apps — default no scope and an empty list. Writes are possible only for in-app agents through these gates, never through a bearer token (§10). The agent never holds a credential; the model sees only a connection id and label and narrowed upstream answers. Design: `docs/plans/agent-app-integrations-and-mcp-client.md` (§4-§6); architecture: `docs/architecture.md` §7I.11. Source: operator request 2026-12-12, decisions in D-25.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-AGT-009** (Read gating): Given a connection whose Assistant access is Off, or an agent without `apps:read`, or an agent whose target apps do not include the connection, When a run's toolset is built, Then it contains no tool of that connection.
  - **AC-AGT-010** (Write gating): Given a write tool, Then it is present in a run's toolset only when the connection's Assistant access is Read and write, the agent holds `apps:write`, the connection is one of the agent's targets, and the run's trigger is not `SCHEDULE`. Given a write about to execute, Then the connection's access is re-checked live, a revoked grant is refused, and no more than five writes execute in one run (the sixth is refused with a stable error code).
  - **AC-AGT-011** (Idempotent write): Given a write repeated by a retry of the same run, Then the upstream app receives at most one effect and the model is told it succeeded or that the earlier outcome is uncertain, never that it failed.

**FR-AGT-005: External MCP servers (PLANNED, not yet implemented)**

- Description: An operator may register external MCP servers (Streamable HTTP only; no stdio) under `/settings/integrations`, discover their tools on demand, and enable each tool individually as read or write. Enabled tools join the same gates and scopes as FR-AGT-004. No code specific to any one external server is written in Inspoter. Source: operator request 2026-12-12; decisions in D-25.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-AGT-012** (Allowlisted tools only): Given an external server, When a run's toolset is built, Then the model sees only the tools the operator enabled, with all tools disabled by default; Given an enabled tool whose name, description or input schema later changes, Then it is disabled with a "changed" state until the operator enables it again, and a run never exposes it in the meantime.

**FR-AGT-006: Visibility of app actions (PLANNED, not yet implemented)**

- Description: What an agent did in a connected app, and what it was allowed to reach, is visible to the operator after the fact.
- Priority: Should Have
- Acceptance Criteria:
  - **AC-AGT-013** (Write journal): Given an app or external-tool write performed by a run, Then an `Activity` row is recorded under the actor `agent:<runId>` naming the connection and the action.
  - **AC-AGT-014** (Run explainability): Given a run, When its detail is opened, Then it lists the connections the run could use and the access level of each, as captured at run creation, even if a connection was later changed or deleted.

**Known documentation gap:** Kanban and monitored Services have no feature requirements of their own in this document — they were built after v3.19 and were never written up. FR-AGT-001..003 describe only their agent surface. Writing the two feature sections is outstanding work, not a decision.

---

## 4. Non-Functional Requirements

**NFR-DEPLOY-001 (Self-hosted / Docker):** The application must be deployable as a self-hosted service via Docker on a single host, backed by PostgreSQL. _Verification:_ a documented `docker`-based startup brings up the app + database and serves the login screen. (Traces to Decisions log: self-hosted, single deploy, PostgreSQL + Prisma.)

**NFR-SEC-001 (Panel authentication):** All dashboard routes and browser data APIs require an authenticated session. The only session-free surfaces are the login route and the token-authenticated machine surfaces, each of which derives its workspace from the presented credential and never from a header: the webhook ingest API (FR-WH-001, FR-WH-003), server-metrics ingestion, `POST /api/mcp`, and the `/api/v1/**` agent API (FR-MSG-004, FR-CNT-006, FR-AGT-001..003). A token surface is reachable without a session but never without a credential. _Verification:_ AC-AUTH-001, AC-WH-001, AC-MSG-015, AC-AGT-001.

**NFR-SEC-002 (Provider/webhook secret handling):** Provider API keys and webhook token secrets must be sourced from environment variables or stored such that secret values are never returned in list/detail API responses or rendered in the UI after creation. Channel-webhook creation and public-delivery responses are non-cacheable; the UI keeps the returned URL only in transient dialog state and never in storage, RSC props, toast text, analytics, or logs. Because the channel webhook credential is embedded in the URL, reverse proxies **MUST redact the full request path for `/api/webhooks/channels/*`** in access and error logs. _Verification:_ inspect persistence and API responses for raw secret values (absent except the one-time creation response), inspect cache/referrer headers, close/reopen the dialog to prove non-reveal, and verify proxy-log fixtures contain no tokenized path.

**NFR-SEC-003 (Webhook abuse resistance):** The webhook ingest API must enforce token auth (AC-WH-001), payload validation (AC-WH-002), body-size/parse limits (AC-WH-011), and rate limiting (AC-WH-005) to resist unauthorized or abusive ingestion. Aligns with OWASP API Top 10 (broken auth, unrestricted resource consumption).

**NFR-SEC-004 (Workspace selector):** Every session-authenticated browser API request, including workspace list/create/admin/switch, must present the non-empty ASCII `X-Inspoter-Workspace` value (maximum 128 bytes) naming the active workspace of the tab (FR-WS-003). The server first authenticates the operator. It then validates the value and verifies, on every request, that the operator is a member of the named workspace. Both checks run before any business query, cache, write, binding lookup, or provider call; the request then acts in that workspace. Missing or malformed context returns `400 WORKSPACE_CONTEXT_REQUIRED`; an unknown workspace id and a workspace the operator does not belong to return the same `403 WORKSPACE_ACCESS_DENIED`. The header selects only among the operator's own memberships, never grants authority beyond them, and never changes the session's last-used workspace. The browser loads two read-only GET endpoints without custom headers: the indicator event stream and contact photos. They carry the same value in a `workspace` query parameter and pass the same checks. Login, logout, the operator-level `/api/workspaces/default`, public webhooks, the token-authenticated machine surfaces of NFR-SEC-001 (`/api/server-metrics`, `/api/mcp`, `/api/v1/**`), assets, and direct Server Component reads are excluded. A bearer token already names its own workspace, and Server Components resolve the workspace from the URL (FR-WS-003). A mutation is never retried automatically. (CURRENT since workspace-in-url Slices 3 and 4: the `409 WORKSPACE_CONTEXT_STALE` guard no longer exists.)

**NFR-PERF-001 (List pagination):** All potentially unbounded lists (Mail, Logs, Alerts, and Messages within a channel) must be paginated (server-side), returning a bounded page size (default target: 50 items/page, configurable) so a single request never loads the entire table; Mail historical-label application uses separately bounded 200-message batches. _Verification:_ AC-MAIL-005/036/045, AC-LOG-004, AC-ALR-006, AC-MSG-007; list response payload item count ≤ configured page size and each backfill batch ≤ 200 messages.

**NFR-PERF-002 (Interactive responsiveness):** Under nominal single-user self-hosted load with a warm database, list section reads (a single page) using **equality/range filters and sorted reads** should return in under 500ms server processing time for datasets up to 100k rows in the queried table, assuming appropriate B-tree indexing. **Substring/text-search filters (AC-MAIL-003, AC-LOG-002, and the text-query paths of AC-ALR-004) are excluded from the 500ms target unless** a trigram (`pg_trgm` GIN) or full-text index strategy is adopted; if such an index is not present, substring filters carry no numeric latency guarantee and MUST remain paginated (NFR-PERF-001) to bound work. _Verification:_ measured server timing on a seeded dataset for non-text filters; for text filters, verify either that the trigram/full-text index strategy exists OR that the pagination-only fallback is in place. _(Assumption on dataset scale — see A-3; index-strategy choice is an architecture decision.)_

**NFR-A11Y-001 (Accessibility baseline):** Interactive controls (navigation, forms, list actions) must be keyboard operable and have accessible names; status and label identity must not depend on color alone; dialogs must restore focus. The UI should meet WCAG 2.1 AA for color contrast and focus visibility on the shell and Bookmarks section at minimum. _Verification:_ automated accessibility checks (e.g., axe) pass with no critical violations on Slice 1 screens and no serious/critical violations on the Mail label flows; AC-MAIL-034/035/043 pass at desktop and 375px widths.

**NFR-I18N-001 (English default, Russian and Latvian fully supported):** The finite allowlist of operator-visible non-translated terms, unchanged regardless of the active English, Russian, or Latvian locale, is: `inspoter`, `Cloudflare`, `Hetzner Cloud`, `Hetzner DNS`, `GoDaddy`, `DNS`, `VPS`, `IP`, `URL`, `TTL`, `HTTP`, `HTTPS`, `API`, and `JSON`. Technical identifiers, environment-variable names, and API snippets are exempt only when rendered as code or monospace. All unlisted operator-visible navigation, headings, labels, actions, validation messages, errors, loading states, empty states, and notifications must be fully localized in the active locale (English by default, Russian or Latvian when selected via the top-bar language switcher). Legacy English visible copy in `specs/ui.md` is non-normative placeholder text and must be replaced with proper localized strings for all three supported languages. _Verification:_ an automated visible-string scan against this allowlist plus a browser walkthrough of every route, dialog, loading state, error, and empty state finds no unlocalized text in any supported locale (Q-1, superseded — see docs/design.md Changelog).

**NFR-THEME-001 (Light theme primary):** The product ships with the light theme as its primary and only required theme in this iteration. Dark theme and a theme switcher are deferred. _Verification:_ every product route renders and remains usable in the normative light-theme states; no dark-theme or switcher acceptance is required (Q-2).

**NFR-DESIGN-001 (Normative design conformance):** Visible layout, flows, interaction, and component behavior must conform to `specs/prototype/`, `specs/inspot-design/`, and `specs/ui.md`; the reviewed `specs/mail-label-filtering-plan.md` v0.3 supplies the additive Mail-label interaction contract. Q-3 makes those design properties normative, not legacy English strings, which remain subject to NFR-I18N-001. Q-13 confirms the all-content workspace switcher behavior; Q-4 supersedes only the read-only Messages statement. _Verification:_ the design audit checks every section, Mail label chips/rule dialog/sidebar/filter interaction, per-tab workspace independence, keyed remount on workspace change, loading/error/empty states, and the switcher's no-full-page-reload navigation to the other workspace's URL with no unexplained material delta.

**NFR-BROWSER-001 (Browser support):** The dashboard must function on current evergreen desktop browsers (latest Chrome, Firefox, Edge). Mobile browsers should render the shell without horizontal overflow (AC-SHELL-004) but full mobile optimization is not a goal.

**NFR-STACK-001 (Evidence-backed technology stack):** The product uses Next.js 16.2.10 (App Router) with TypeScript, Tailwind CSS, shadcn/ui, Next.js Route Handlers, Prisma ORM, and PostgreSQL. _Verification:_ `package.json` reports `next` and `eslint-config-next` version 16.2.10 and contains the named stack dependencies; downstream work does not rewrite the architecture in this PRD.

---

## 5. User Stories

- **US-1 (Bookmarks, Slice 1):** As a self-hosted operator, I want to organize my resource links into named categories with icons and descriptions, so that I have a single launchpad for the tools and services I use. → FR-BM-001..005
- **US-2 (Shell, Slice 1):** As an operator, I want one dashboard with a nav for all my ops sections, so that I stop switching between many tools. → FR-SHELL-001
- **US-3 (Auth, Slice 1):** As an operator, I want the dashboard to require login (a single operator seeded from env), so that my consolidated infrastructure view is not exposed publicly. → FR-AUTH-001
- **US-4 (Domains):** As an operator, I want to view my domains and edit their DNS records across Cloudflare/Hetzner/GoDaddy from one place, so that I don't log into three registrar consoles. → FR-DOM-001..002
- **US-5 (Servers):** As an operator, I want to see my Hetzner VPS statuses and start/stop/restart them, so that I can manage compute without the Hetzner console. → FR-SRV-001..002
- **US-6 (Mail):** As an operator, I want to view, filter, sort, and label incoming mail—and let account-scoped rules apply visible labels automatically—so that important messages stand out beside their subjects and remain easy to find. → FR-MAIL-001, FR-MAIL-008..009
- **US-7 (Messages):** As an operator, I want Discord-style categories and channels that both external systems and authenticated operators can post into, so that notifications and operator notes are organized by topic. → FR-MSG-001..003
- **US-7a (Messages, AI assistant):** As an operator, I want to hand an assistant a scoped token and have it build the categories, channels and webhooks it needs and post into them, so that setting up a new integration does not require me to click through the UI first — and I want to see at a glance which messages it wrote. → FR-MSG-004
- **US-8 (Logs):** As an operator, I want to browse, filter, and sort logs pushed from my systems, so that I can investigate incidents in one place. → FR-LOG-001..002
- **US-9 (Alerts):** As an operator, I want categorized alerts that I can filter and sort, fed by my monitoring systems, so that I can respond to problems quickly. → FR-ALR-001..003
- **US-10 (Webhook, external system):** As an external system, I want to POST mail/messages/logs/alerts to the dashboard with a token, so that my events show up in the operator's dashboard reliably — and **without duplicates when I supply an idempotency key** (delivery without a key is at-least-once and may duplicate, per AC-WH-010). → FR-WH-001..002
- **US-11 (Workspaces):** As an operator, I want to create workspaces to organize my infrastructure by project/team. → FR-WS-001
- **US-12 (Workspace invite):** As a workspace owner, I want to invite team members so they can access shared resources. → FR-WS-002
- **US-13 (Workspace switching):** As an operator with multiple workspaces, I want to switch between them seamlessly and keep different workspaces open in separate browser tabs. → FR-WS-003
- **US-14 (Real providers):** As an operator, I want valid provider credentials to show and change real DNS/server state, so that the dashboard replaces routine provider-console work. → FR-REAL-001
- **US-15 (Demo data):** As an operator evaluating the product, I want an optional, repeatable demo dataset separated from production, so that I can inspect every product section safely. → FR-DEMO-001
- **US-16 (Mail client, Q-14):** As an operator, I want to connect my IMAP/SMTP mailboxes and read, organize, and answer mail directly in the dashboard, so that I do not need a separate mail client for operational mailboxes. → FR-MAIL-003..007

---

## 6. Constraints, Assumptions & Uncertainties

### 6.1 Hard constraints (user-specified)

| ID    | Constraint                                                                                                                                                                                                                                                                                                                                                                         | Establishing source                                                                             |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| HC-1  | Stack: Next.js 16.2.10 (App Router) + TypeScript + Tailwind + shadcn/ui; Route Handlers for API/webhooks; Prisma + PostgreSQL.                                                                                                                                                                                                                                                     | `package.json`; progress.md stack decision                                                      |
| HC-2  | Self-hosted, single-user or small-team deployment.                                                                                                                                                                                                                                                                                                                                 | Brief Context                                                                                   |
| HC-3  | Provider modes are independent and environment-only: absent credential → deterministic mock with zero external calls; valid configured credential → real; configured invalid/revoked credential → provider-specific error with no mock fallback. Credentials arrive incrementally in Q-11 priority order.                                                                          | Q-11; progress.md Decisions log                                                                 |
| HC-4  | Delivery in vertical slices; Slice 1 = shell + minimal auth + Bookmarks.                                                                                                                                                                                                                                                                                                           | Brief Context / plan; progress.md line 3 + debate-cycle-1 decision                              |
| HC-5  | All visible UI defaults to English and is fully supported in Russian and Latvian via an operator-selectable language switcher, except the finite allowlist in NFR-I18N-001 (which applies to all three languages) and code/monospace technical exemptions.                                                                                                                         | Q-1                                                                                             |
| HC-6  | Seven sections exactly as named: Bookmarks, Domains, Servers, Mail, Messages, Logs, Alerts.                                                                                                                                                                                                                                                                                        | `docs/idea.md`                                                                                  |
| HC-7  | DNS providers: Cloudflare, Hetzner DNS, GoDaddy. Server provider: Hetzner Cloud.                                                                                                                                                                                                                                                                                                   | `docs/idea.md`; Q-11                                                                            |
| HC-8  | Mail, Messages, Logs, Alerts must each support webhook ingest from external systems.                                                                                                                                                                                                                                                                                               | `docs/idea.md`                                                                                  |
| HC-9  | Slice 1 bootstrap = single operator, env-seeded credentials; no self-service registration. Post-Slice-1, additional operators are added invite-only by a workspace owner (FR-WS-002); RBAC beyond the workspace `role` field is still out of scope.                                                                                                                                | Coordinator decision, debate cycle 1 (progress.md Decisions log); extended by workspaces (D-13) |
| HC-10 | Light theme is primary; dark theme and the switcher are deferred.                                                                                                                                                                                                                                                                                                                  | Q-2                                                                                             |
| HC-11 | Normative design inputs are `specs/prototype/`, `specs/inspot-design/`, and `specs/ui.md` for layouts, flows, and design; legacy English visible copy is non-normative and subject to translation.                                                                                                                                                                                 | Q-3                                                                                             |
| HC-12 | Authenticated operator posting to an existing Messages channel is in scope; missing channels never auto-create.                                                                                                                                                                                                                                                                    | Q-4; Q-8                                                                                        |
| HC-13 | ~~Mail is read-only~~ (superseded by Q-14, 2026-07-18 — Mail is a full multi-account client, §3.4); Servers excludes lifecycle; Alerts excludes acknowledge/resolve.                                                                                                                                                                                                               | Q-5 (superseded); Q-14; Q-6; Q-7                                                                |
| HC-14 | Optional demo data is idempotent, covers all seven sections, and remains separated from production.                                                                                                                                                                                                                                                                                | Q-12                                                                                            |
| HC-15 | Every visible/operable area is workspace-scoped, including Domains and Servers; provider credentials alone remain deployment-scoped secrets.                                                                                                                                                                                                                                       | Q-13                                                                                            |
| HC-16 | Mail labels are local, workspace-scoped Inspoter data; owners manage label definitions and automatic rules, while owners and members may manually assign labels and filter Mail. Rules target one account and incoming messages only, apply one label, support exact sender and subject substring with AND semantics, and never remove persisted assignments on lifecycle changes. | Q-15; verbatim Mail-label request; `specs/mail-label-filtering-plan.md` v0.3                    |

### 6.2 Assumptions & Uncertainties register

Confidence is categorical: `low` / `medium` / `high` / `unknown`.

| ID  | Assumption / Uncertainty                                                                                                                                                                                                                                                                                                                             | Source / Evidence                                                                                                                                                                                                                      | Impact                    | Confidence | Owner     | Validation method                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ---------- | --------- | ------------------------------------------------------------- |
| A-1 | Historical constraint, Mail portion superseded by Q-14 (2026-07-18): Mail is a full multi-account client (§3.4). Logs still supports view/filter/sort; Alerts supports view/organize/delete; alert acknowledge/resolve remains out.                                                                                                                  | Q-5 (superseded); Q-14; Q-7                                                                                                                                                                                                            | Scope of Mail/Logs/Alerts | high       | User      | Verify FR-MAIL-001..007/FR-LOG/FR-ALR against Q-14 scope      |
| A-2 | Bookmark "icon" is a reference (icon name/URL/emoji), not an uploaded image asset.                                                                                                                                                                                                                                                                   | Dashy/Homarr parallel; simplest interpretation. Favicon-suggest (A-6) populates this same reference-value field with a service URL; it does not change A-2's nature — the result is indistinguishable from a manually pasted icon URL. | Bookmarks data model      | medium     | Architect | Confirm at Slice 1 design                                     |
| A-3 | Data volumes are modest (self-hosted personal ops); tables in the low-100k-row range at most.                                                                                                                                                                                                                                                        | Persona is single-user/small-team.                                                                                                                                                                                                     | NFR-PERF-002 targets      | medium     | User      | Confirm expected retention/volume                             |
| A-4 | Q-9 remains binding only for legacy null-channel tokens. New channel webhooks are message-only capabilities bound to one channel; no legacy secret is migrated, rotated, or invalidated.                                                                                                                                                             | Q-9, superseded in part by the channel-webhook amendment (2026-07-18)                                                                                                                                                                  | FR-WH-002 scope           | high       | User      | Verify legacy isolation and channel-derived destination       |
| A-5 | Confirmed constraint: Mail, Messages, Logs, and Alerts have no automatic retention or expiry; records remain until an in-scope deletion occurs.                                                                                                                                                                                                      | Q-10                                                                                                                                                                                                                                   | Storage growth            | high       | User      | Verify no automatic deletion; accept R-5                      |
| A-6 | Favicon suggestion for Bookmarks is opt-in only: an explicit operator action fetches a suggestion from a fixed, hardcoded third-party service (Google's public favicon endpoint) keyed on the bookmark URL's hostname; there is no automatic/background fetching of the bookmark's own host (fallback per AC-BM-011/AC-BM-028 covers load failures). | Simplicity; explicit operator action only; not a background crawl.                                                                                                                                                                     | Bookmarks FR              | medium     | User      | Confirm at Slice 1                                            |
| A-7 | Confirmed constraint: Servers covers inventory/configuration viewing, status, start, stop, and restart; lifecycle operations are excluded.                                                                                                                                                                                                           | Q-6                                                                                                                                                                                                                                    | Servers scope             | high       | User      | Verify FR-SRV-001..002; confirm lifecycle controls are absent |
| A-8 | Confirmed Mail-label scope: optional historical application is unchecked by default and delivered only as a durable, bounded, resumable backfill; provider-side labels and private labels are not inferred.                                                                                                                                          | Q-15; verbatim Mail-label request; reviewed plan v0.3                                                                                                                                                                                  | Mail labels and rules     | high       | User      | Verify FR-MAIL-008..009 and AC-MAIL-031..045                  |

### 6.3 Third-party & stakeholder dependencies

- **Cloudflare API, Hetzner API (DNS + Cloud/servers), GoDaddy API** — external, credential-gated; abstracted with mock mode (availability not guaranteed). Dependency-failure behavior specified in Negative Scenarios.
- **PostgreSQL** — required datastore (HC-1).
- **Mail source** — mail enters through webhook ingest (FR-MAIL-002) into the system webhook mailbox, and, since Q-14, through IMAP synchronization of operator-connected accounts (FR-MAIL-004). Both incoming persistence paths apply local active rules (FR-MAIL-009); outbound mail uses the account's SMTP transport (FR-MAIL-006) and is not eligible for incoming rules.
- **Stakeholder:** the single operator is both admin and primary user; no conflicting multi-role approval flows.

---

## 7. Scope Alternatives & Trade-offs

### Alternative A — Full breadth first (all 7 sections shallow, then deepen)

Build thin versions of all seven sections simultaneously.

- Pros: early visual completeness.
- Cons: high integration risk up front (three DNS providers + Hetzner + webhooks all at once); no working vertical to validate the stack; contradicts the vertical-slice decision.

### Alternative B — Tracer bullet vertical slice (SELECTED)

Deliver Slice 1 = dashboard shell + minimal env-seeded auth + fully working Bookmarks (no external provider dependency), then add sections as later vertical slices, each provider-backed behind the mock-capable abstraction.

- Pros: proves the full stack (Next.js + Prisma + PostgreSQL + shadcn/ui + auth) end-to-end on the lowest-risk section; Bookmarks has zero external-provider dependency so Slice 1 needs no third-party credentials (only env-seeded operator creds); matches HC-4 and the Decisions log.
- Cons: operational sections (the differentiating value) arrive later.

**Decision:** Alternative B, per HC-4 and progress.md line 3 + debate-cycle-1 decision. **Traded away:** early breadth across operational sections in exchange for lower delivery risk and an early working, testable product increment.

### Sub-decision — Webhook ingest: unified vs per-section

Considered four independent per-section webhook endpoints vs one unified, typed ingest mechanism. **Selected: unified** (FR-WH-001) because the four sections share identical needs (token auth, payload validation, idempotency, size limits, rate limiting); one mechanism reduces duplicated security surface. **Traded away:** per-section bespoke payload ergonomics, mitigated by a `type` discriminator in the payload.

---

### Sub-decision — Real providers: all-at-once vs incremental

An all-at-once rollout would delay every provider until all credentials and account prerequisites are ready. **Selected:** incremental enablement in Q-11 order. Each provider independently uses deterministic mock mode with zero external calls when its credential is absent, real mode when its configured credential is valid, and a provider-specific error without mock fallback when its configured credential is invalid or revoked.

**Trade-off:** operators receive real value earlier and one unhealthy provider cannot block the rest; the product may contain a documented mix of mock, real, and provider-error modes until all intended credentials are valid.

## 8. Negative Scenarios

| #    | Scenario                                                                                                                                                                  | Expected behavior                                                                                                                                                                                                                                                                   | Affected AC-IDs                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| N-1  | DNS/server provider unreachable or returns 5xx.                                                                                                                           | Section renders with per-provider error indicator; healthy providers still shown; no crash.                                                                                                                                                                                         | AC-DOM-003, AC-SRV-003, AC-PROV-003                           |
| N-2  | Provider rejects a DNS/power mutation.                                                                                                                                    | Error surfaced to user; displayed state reflects actual provider (unchanged) state.                                                                                                                                                                                                 | AC-DOM-009, AC-SRV-008                                        |
| N-3  | Webhook request with missing/invalid/revoked token.                                                                                                                       | HTTP 401; nothing created.                                                                                                                                                                                                                                                          | AC-WH-001, AC-WH-009                                          |
| N-4  | Webhook payload fails schema validation.                                                                                                                                  | HTTP 400 with machine-readable error; nothing created.                                                                                                                                                                                                                              | AC-WH-002                                                     |
| N-5  | Duplicate webhook delivery WITH same idempotency key.                                                                                                                     | Exactly one entry created; second call returns existing entry.                                                                                                                                                                                                                      | AC-WH-004                                                     |
| N-5b | Retry/duplicate delivery WITHOUT an idempotency key.                                                                                                                      | Processed as new create; duplicate entry may result (at-least-once); no dedup guarantee.                                                                                                                                                                                            | AC-WH-010                                                     |
| N-6  | Webhook sender floods the endpoint.                                                                                                                                       | Excess requests get HTTP 429; no entries created for throttled calls.                                                                                                                                                                                                               | AC-WH-005, NFR-SEC-003                                        |
| N-7  | Webhook targets a non-existent channel (Messages).                                                                                                                        | HTTP 4xx; no message created (MVP: no auto-create).                                                                                                                                                                                                                                 | AC-MSG-006                                                    |
| N-8  | Unauthenticated user requests a dashboard route.                                                                                                                          | Redirect to login; no data returned.                                                                                                                                                                                                                                                | AC-AUTH-001                                                   |
| N-8b | Required auth env vars absent at startup.                                                                                                                                 | App fails fast / blocks login; never serves an unauthenticated dashboard.                                                                                                                                                                                                           | AC-AUTH-005                                                   |
| N-9  | Invalid bookmark input (empty name, bad URL).                                                                                                                             | Validation error; nothing persisted.                                                                                                                                                                                                                                                | AC-BM-007, AC-BM-008, AC-BM-005                               |
| N-10 | Deleting a category/channel/alert-category that contains children.                                                                                                        | Confirmed cascade or reassignment; no orphans remain.                                                                                                                                                                                                                               | AC-BM-004, AC-MSG-003, AC-ALR-002                             |
| N-11 | Bookmark icon missing or fails to load.                                                                                                                                   | Deterministic fallback rendered; no broken image.                                                                                                                                                                                                                                   | AC-BM-011                                                     |
| N-12 | Large list section (10k+ rows).                                                                                                                                           | Server-side pagination bounds each response; UI stays responsive.                                                                                                                                                                                                                   | AC-MAIL-005, AC-LOG-004, AC-ALR-006, AC-MSG-007, NFR-PERF-001 |
| N-13 | No real provider credentials configured.                                                                                                                                  | Each provider independently returns deterministic mock data, makes zero external calls, and remains fully exercisable.                                                                                                                                                              | AC-PROV-001, AC-DOM-002, AC-SRV-002                           |
| N-14 | Webhook body oversized or non-JSON/unparseable.                                                                                                                           | HTTP 413 (oversized) or HTTP 400 (unparseable); nothing created.                                                                                                                                                                                                                    | AC-WH-011, NFR-SEC-003                                        |
| N-15 | Operator submits empty or whitespace-only message content.                                                                                                                | Client error; no message record.                                                                                                                                                                                                                                                    | AC-MSG-012                                                    |
| N-16 | Operator posts to a missing channel.                                                                                                                                      | Client error; no message or channel; no auto-create.                                                                                                                                                                                                                                | AC-MSG-013; Q-8                                               |
| N-17 | Operator message persistence fails.                                                                                                                                       | Visible failure; no optimistic false success; confirmed feed state remains.                                                                                                                                                                                                         | AC-MSG-014                                                    |
| N-18 | One configured real-provider credential is invalid or revoked.                                                                                                            | That provider returns a provider-specific authentication error with no fallback to mock; unrelated providers retain their independent modes; no crash.                                                                                                                              | AC-PROV-002, AC-REAL-CF/HC/HD/GD-003                          |
| N-19 | One provider credential is absent.                                                                                                                                        | Only that provider uses deterministic mock mode and makes zero external calls; unrelated providers retain their independent modes.                                                                                                                                                  | AC-PROV-001; Q-11                                             |
| N-20 | Demo seed is repeated or requested against production.                                                                                                                    | Repeat creates no duplicates; production data is unchanged and remains separate.                                                                                                                                                                                                    | AC-DEMO-002..003                                              |
| N-21 | Two tabs of one session show different workspaces, or a tab names a workspace the operator does not belong to.                                                                                                       | Each tab reads and writes only its own workspace; an unknown or foreign workspace id returns `403 WORKSPACE_ACCESS_DENIED` and an unknown or foreign slug a non-disclosing 404, before business or provider work; no mutation is retried automatically.                                                                                                          | AC-WS-009..015, NFR-SEC-004                                   |
| N-22 | A local provider binding belongs to another workspace or is missing.                                                                                                      | Non-disclosing 404 before provider/network access; no account-name matching or implicit claim.                                                                                                                                                                                      | AC-DOM-004..009, AC-SRV-004..008, AC-PROV-002, AC-WS-011      |
| N-23 | A provider mutation times out after a possible upstream commit.                                                                                                           | Binding enters reconciliation-required state; reads may reconcile, while mutations, transfer, removal, and workspace deletion stay blocked until resolved.                                                                                                                          | AC-DOM-005..009, AC-SRV-004..008                              |
| N-24 | Workspace deletion includes provider bindings.                                                                                                                            | Idle local bindings and local content delete; upstream provider resources remain unchanged.                                                                                                                                                                                         | AC-WS-004                                                     |
| N-25 | A member attempts an owner-only workspace, membership, discovery, claim, removal, or transfer action.                                                                     | Request is denied without changing local or upstream state.                                                                                                                                                                                                                         | AC-WS-003..007                                                |
| N-26 | A label name duplicates after normalization, a concurrent create exceeds 100 labels, or delete targets a rule-referenced label.                                           | Return 409 `LABEL_NAME_CONFLICT`, `LABEL_LIMIT_REACHED`, or `LABEL_IN_USE` respectively; no duplicate/101st label or partial delete occurs, and an unreferenced delete alone cascades assignments.                                                                                  | AC-MAIL-031                                                   |
| N-27 | An operator without active-workspace membership attempts to create/edit/delete a label definition or automatic rule.                                                      | Request is rejected; no definition, rule, or assignment changes.                                                                                                                                                                                                                    | AC-MAIL-031, AC-MAIL-039                                      |
| N-28 | A label/rule/account/message id belongs to another workspace.                                                                                                             | Non-disclosing HTTP 404 before any write; no existence disclosure or cross-workspace mutation.                                                                                                                                                                                      | AC-MAIL-037                                                   |
| N-29 | Concurrent/retried ingestion, overlapping rules, or a concurrent rule mutation targets one eligible message.                                                              | Under the account lock, the post-lock active-rule snapshot includes mutations committed before it and excludes later commits; exactly one assignment exists and the message/assignments commit atomically.                                                                          | AC-MAIL-041..042                                              |
| N-30 | A filter rule is edited, disabled, or deleted after matching historical mail.                                                                                             | Existing assignments remain; only future evaluation changes.                                                                                                                                                                                                                        | AC-MAIL-044                                                   |
| N-31 | Historical application crashes before/after commit, overlaps live labeling, loses its five-minute lease, fails three consecutive worker attempts, or is manually retried. | Exclusive-cursor/inclusive-cutoff traversal resumes from the last atomic commit; post-cutoff mail stays live-only; the third consecutive failure sets `FAILED`; manual retry resets attempts while preserving committed snapshot/progress; no duplicate assignment or count occurs. | AC-MAIL-045                                                   |
| N-32 | Concurrent create/enable attempts exceed 100 active rules for one account.                                                                                                | Account-scoped transactional locking permits at most 100 active rules; excess operations return 409 `ACTIVE_RULE_LIMIT_REACHED`.                                                                                                                                                    | AC-MAIL-039                                                   |
| N-33 | A message is imported outside INBOX or an existing message is moved into INBOX.                                                                                           | No automatic rule evaluation occurs; only webhook/IMAP persistence or re-import in a folder with `specialUse = INBOX` is eligible.                                                                                                                                                  | AC-MAIL-041, AC-MAIL-045                                      |

---

## 9. Decisions & Residual Risks

### Decisions

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Source / Evidence                                                                                                  | Affected requirements                                                                   |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| D-1  | Deliver via vertical slices; Slice 1 = shell + minimal auth + Bookmarks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | progress.md line 3, 37; brief; debate-cycle-1 decision                                                             | All Slice 1 ACs                                                                         |
| D-2  | Provider modes are independent: absent credential means deterministic mock with zero external calls; valid configured credential means real mode; configured invalid/revoked credential means a provider-specific error with no mock fallback.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | progress.md Decisions log 2026-07-12; Q-11                                                                         | FR-PROV-001, Domains, Servers                                                           |
| D-3  | Unified webhook ingest with `type` discriminator, not four bespoke endpoints.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | §7 sub-decision                                                                                                    | FR-WH-001                                                                               |
| D-4  | Historical; the Mail read-only portion is **superseded by D-22/Q-14**. Logs retains view/filter/sort; Alerts retains view/organize/delete; alert acknowledge/resolve remains deferred.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Q-5 (superseded); Q-14; Q-7                                                                                        | FR-MAIL-001, FR-LOG-001, FR-ALR-001..002                                                |
| D-5  | Historical; **superseded by D-22/Q-14** for mailbox access: mail now also enters through IMAP synchronization of operator accounts, and outbound compose/send exists via SMTP. Webhook ingest is preserved unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Q-5 (superseded); Q-14; `docs/idea.md`                                                                             | FR-MAIL-002, FR-MAIL-004, FR-MAIL-006                                                   |
| D-6  | The evidence-backed stack includes Next.js 16.2.10; downstream agents do not redesign it in the PRD.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `package.json`; HC-1                                                                                               | NFR-STACK-001                                                                           |
| D-7  | Slice 1 auth = minimal single operator, env-seeded credentials; RBAC/user-mgmt out of scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Coordinator decision, debate cycle 1 (progress.md Decisions log)                                                   | FR-AUTH-001, AC-AUTH-002, AC-AUTH-005, HC-9                                             |
| D-8  | Webhook idempotency key is optional and scoped per token; dedup guaranteed only with a key; success = HTTP 201 synchronous create.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | CH-PRD-002 / CH-PRD-007 resolution; doc-review F-3                                                                 | AC-WH-003, AC-WH-004, AC-WH-010, US-10                                                  |
| D-9  | Server power-action success = provider 2xx AND polled status equals target within bound (30/30/60s).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | CH-PRD-003 resolution                                                                                              | AC-SRV-004, AC-SRV-005, AC-SRV-006                                                      |
| D-10 | Messages posts to a missing channel are rejected with a client error; auto-create remains inactive under Q-8, not gated by an open question.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Q-8                                                                                                                | AC-MSG-006, AC-MSG-008, AC-MSG-013                                                      |
| D-11 | Substring/text filters excluded from the 500ms perf target unless a trigram/full-text index is adopted; otherwise pagination-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | CH-PRD-010 resolution                                                                                              | NFR-PERF-002                                                                            |
| D-12 | Category/channel and alert-category deletion may cascade or reassign at implementation's discretion; only the no-orphan invariant is asserted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Doc-review F-2                                                                                                     | AC-MSG-003, AC-ALR-002                                                                  |
| D-13 | Workspaces are invite-only: beyond the first env-seeded operator, new operator accounts are created only by an existing workspace owner (via add-existing-member-by-username or create-new-operator-with-password); there is no self-service registration screen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Implementation decision, workspaces slice (post-Slice-1)                                                           | FR-WS-002, AC-WS-005..007, HC-9                                                         |
| D-14 | Visible UI defaults to English with Russian and Latvian fully supported via a language switcher, all three under the finite NFR-I18N-001 allowlist (Q-1 superseded — see docs/design.md Changelog); light theme is primary; Q-3 makes the three design inputs normative for layouts, flows, and design, not legacy English visible copy.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Q-1; Q-2; Q-3                                                                                                      | NFR-I18N-001, NFR-THEME-001, NFR-DESIGN-001                                             |
| D-15 | Authenticated operators may post messages to existing channels with persisted and visible operator-vs-webhook attribution.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Q-4                                                                                                                | FR-MSG-003, AC-MSG-009..014                                                             |
| D-16 | Servers is limited to inventory/status and start/stop/restart.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Q-6                                                                                                                | FR-SRV-001..002                                                                         |
| D-17 | Q-9 remains for legacy null-channel webhook tokens; each new channel webhook is scoped to exactly one channel. Automatic retention remains disabled and R-5 is accepted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Q-9, partially superseded 2026-07-18; Q-10                                                                         | FR-WH-002, A-4, A-5, R-5                                                                |
| D-18 | Real providers enable incrementally in Q-11 order. Release accounting is 167 unconditional active criteria + 16 conditionally applicable AC-REAL criteria + 1 inactive criterion = 184 unique criteria. Each AC-REAL is PASS when its provider is enabled or NOT_ENABLED/N/A when disabled. GoDaddy still requires AC-REAL-GD-001..004 PASS or evidenced account/API ineligibility plus a dated explicit user exclusion; missing credentials alone never qualify.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Q-11; `docs/remediation-plan.md` §5 task 3.4; Q-15                                                                 | FR-PROV-001, FR-REAL-001, FR-MAIL-008..009, FR-BCK-001..003, §12                        |
| D-19 | Optional demo data covers all seven sections, is idempotent, and remains separated from production.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Q-12                                                                                                               | FR-DEMO-001                                                                             |
| D-20 | **SUPERSEDED by D-21/Q-13.** Historical v3.0 limited workspace scope to database content and excluded Domains/Servers. It remains here only to preserve decision history and is non-normative.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Historical `docs/remediation-plan.md` task 3.5                                                                     | Superseded                                                                              |
| D-21 | Switching workspace changes every visible and operable content area, including Domains and Servers. Provider credentials remain deployment-scoped `.env` secrets; provider resources are exclusively assigned through local workspace bindings. Removing a binding or workspace never deletes the upstream resource.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Q-13 binding user decision, 2026-07-14                                                                             | FR-WS-001..003, FR-DOM-001..002, FR-SRV-001..002, FR-PROV-001, FR-REAL-001, NFR-SEC-004 |
| D-22 | **Q-14 (2026-07-18): Mail becomes a full multi-account IMAP/SMTP client** — accounts with app-passwords (no OAuth), folder/message sync, read/unread, delete/archive/move, attachments, compose/reply/forward. Q-5 and the Mail portions of D-4/D-5/HC-13/A-1 are superseded, not deleted. Webhook ingest keeps its contract via the system WEBHOOK mailbox. Rich-text compose, attachment forwarding, and OAuth remain out of scope; trade-offs recorded in §3.4 Known Limitations.                                                                                                                                                                                                                                                                                                                                                                                                                              | Q-14 binding user decision, 2026-07-18                                                                             | FR-MAIL-001..007, AC-MAIL-007..030, Out of Scope                                        |
| D-23 | **Q-15 (2026-07-20), authorization amended 2026-07-24: Mail gains local workspace labels and automatic label rules.** Labels never synchronize to Gmail `X-GM-LABELS` or IMAP keywords. Any active-workspace member may manage definitions/rules and manually assign/remove labels or filter the list. A rule targets one account, one label, and INBOX-special-use incoming/imported mail only; supported predicates are exact sender and subject substring with AND semantics. Applied assignments survive rule edit/disable/delete. **Apply to existing mail** is optional, initially unchecked, uses the same INBOX eligibility, and is delivered through the durable Phase-5 backfill. Limits are 100 labels/workspace and 100 active rules/account. Regex/OR, nested labels, body matching, non-label actions, provider sync, and private labels are deferred. No unresolved question gates implementation. | Verbatim user request; approved `specs/mail-label-filtering-plan.md` v0.3; user authorization amendment 2026-07-24 | FR-MAIL-008..009, AC-MAIL-031..045, HC-16, Out of Scope                                 |
| D-24 | **Q-16 (2026-10-12): the workspace of a browser tab lives in the URL.** The active workspace of a tab is the `/w/<slug>` path segment (slug, not id, after any locale prefix), and tabs are independent. Pages check membership and answer an unknown or foreign slug with a non-disclosing 404. `X-Inspoter-Workspace` becomes a membership-verified selector for browser APIs: `403 WORKSPACE_ACCESS_DENIED` for an unknown or foreign id, `400 WORKSPACE_CONTEXT_REQUIRED` when missing or malformed. It replaces the `409 WORKSPACE_CONTEXT_STALE` precondition. `Session.activeWorkspaceId` keeps only the last-used workspace. It is updated on every workspace page render and by `POST /api/workspaces/switch`, which remains. A URL without a prefix redirects by entity owner, then same-origin Referer, then last-used. The switcher opens the root of the same section in the other workspace. Help and API docs stay inside `/w`. (CURRENT since plan Slices 3 and 4: pages live under `/w/<slug>` and the `409 WORKSPACE_CONTEXT_STALE` guard is removed) | `docs/plans/workspace-in-url.md` v3 §11 (plan-local OQ-1…OQ-11, operator decisions 2026-10-12) | FR-WS-003, AC-WS-009..015, NFR-SEC-004, NFR-DESIGN-001, N-21 |
| D-25 | **Operator decisions 2026-12-12 for agent app actions (plan §10, all defaults accepted) — PLANNED, not yet implemented.** (1) `apps:*` is agent-only, not on `/api/mcp` or `/api/v1`; (2) targets are chosen per agent, an empty list means none; (3) `SCHEDULE` runs have no write tools; (4) a Seerr request is made under the connection's admin key, the UI warns, revisit after slice A0; (5) no direct Radarr/Sonarr add in v1; (6) untrusted-content scopes combined with an external write give a warning, not a block; (7) write cap is 5 per run, a constant; (8) no interactive confirmation before slice B2; (9) POD-Studio: the Streamable HTTP transport is added in its own repository. | `docs/plans/agent-app-integrations-and-mcp-client.md` §4, §10 | FR-AGT-004..006, AC-AGT-009..014 |

### Residual risks

| ID   | Residual risk                                                                                          | Mitigation / Verification / Acceptance                                                                                                                                                                                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-1  | Provider APIs differ in account eligibility and supported operations.                                  | Verify AC-PROV-003 and each enabled AC-REAL-* family. Dispose GoDaddy only through AC-REAL-GD-001..004 PASS or documented account/API ineligibility evidence plus a dated, explicit user exclusion decision in `docs/progress.md`.                                                                    |
| R-2  | Future requests could expand confirmed Mail, Servers, Alerts, or Messages boundaries.                  | Treat expansion as a new sourced FR/AC set (exercised by Q-14 → FR-MAIL-003..007/AC-MAIL-007..030); Q-4/Q-6…Q-8 and Q-14 are the accepted boundaries.                                                                                                                                                 |
| R-3  | Env-seeded single-operator auth (D-7): weak env values or leaked env could expose a self-hosted panel. | Verify AC-AUTH-001..005; architect selects secure hashing/session; operator responsible for env secret strength (accepted).                                                                                                                                                                           |
| R-4  | Webhook idempotency/rate-limit/size thresholds may need real-world calibration.                        | Accept configurable defaults; verify AC-WH-004/005/010/011 with tests; revisit thresholds post-launch.                                                                                                                                                                                                |
| R-5  | No automatic retention can grow the database without bound.                                            | Explicitly accepted by Q-10; operators delete in-scope records manually and any future retention policy requires a new decision.                                                                                                                                                                      |
| R-6  | Text-search latency (D-11) unbounded without a trigram/FTS index.                                      | Mitigate by pagination-only fallback (NFR-PERF-001); architect decides index strategy; accepted for MVP.                                                                                                                                                                                              |
| R-7  | Real-provider credentials may arrive late, be invalid, or prove ineligible.                            | Record each conditional AC-REAL as PASS when its provider is enabled or NOT_ENABLED/N/A when disabled; never fall back to mock for configured invalid/revoked credentials. Missing GoDaddy credentials alone neither prove ineligibility nor satisfy its release gate.                                |
| R-8  | Demo data could be mistaken for production data.                                                       | Verify AC-DEMO-003 and keep the optional demo outcome production-separated.                                                                                                                                                                                                                           |
| R-9  | Rule evaluation could diverge between live and historical paths or across database collations.         | Use one canonical TypeScript matcher with NFKC/trim/lowercase semantics for webhook, IMAP, and backfill; do not substitute database `ILIKE`; verify AC-MAIL-040..041/045.                                                                                                                             |
| R-10 | Rule mutation can race with message persistence or overlapping rules can duplicate assignments.        | Serialize account-scoped rule mutation and eligible persistence under one transaction advisory lock, load rules after locking, define visibility by commit-before-snapshot order, rely on unique pairs/atomic writes, and run controlled create/edit/disable/delete lock-order tests for AC-MAIL-042. |
| R-11 | Interrupted historical application can skip, repeat, miscount, or silently stall work.                 | Immutable account/INBOX/rule/label snapshot, inclusive cutoff/exclusive cursor, exact processed/matched meanings, 200-row atomic batches, five-minute lease takeover, three-failure ceiling, defined manual retry, and live-overlap tests under AC-MAIL-045.                                          |
| R-12 | UIDVALIDITY reset recreates local messages and can detach manual labels.                               | Reapply automatic rules on import; document manual-label loss and reject unsafe nullable/non-unique `Message-ID` guessing until a reliable identity exists.                                                                                                                                           |
| R-13 | After a workspace switch, a handler of the old page tree resuming after `await` can send one request with the new workspace id; after membership removal, an open indicator stream keeps sending counts until it reconnects (≤60 s in the background). | Accepted (plan §9, operator 2026-10-12); narrowed by keyed remount, header id seeded after commit (Slice 4), no automatic retry. Affects AC-WS-007/010/011, NFR-SEC-004. |

---

## 10. Out of Scope

Explicitly **not** part of this work (prevents scope creep):

- **Billing / payments / subscriptions.**
- **RBAC beyond the workspace `role` field.** Workspaces (§3.10) provide basic multi-user membership and an owner role for invite/remove/rename/delete actions, but there is no granular permission system, custom roles, or fine-grained access control.
- **Self-service registration.** MVP bootstrap is a single env-seeded operator (D-7); additional operators are created invite-only by a workspace owner (D-13, FR-WS-002), not via a public sign-up flow.
- **Native mobile applications** (iOS/Android). Responsive web shell only per AC-SHELL-004.
- **Rich-text (HTML) mail composition.** Compose/reply/forward are plain-text only under Q-14 (§3.4 Known Limitations).
- **Forwarding attachments.** Forward prefills the quoted text only; original attachments are not re-attached (Q-14).
- **OAuth mailbox authentication (Gmail/Google and similar).** Only IMAP/SMTP app-password credentials are supported under Q-14.
- **Mail account management and server power actions through an API token.** Creating, editing, deleting or testing an IMAP/SMTP account would carry a password through an assistant's context, and starting or stopping a VPS is not something an agent should reach; both stay operator actions in the dashboard (FR-AGT-002).
- **Cascading deletes through an API token.** A kanban board or column, a bookmark category, a Messages category or channel, and a mail account each take content the caller never saw; deleting them stays an operator decision (FR-AGT-002, generalizing AC-MSG-018).
- **Writes to third-party self-hosted apps through an API token.** Writes to connected apps (Seerr, Radarr, Sonarr and similar) and to external MCP servers are possible only for in-app agents, through the three operator gates of FR-AGT-004; a bearer token reaches none of them, because a leaked token must not gain LAN-app administration (D-25).
- Direct Radarr/Sonarr add, qBittorrent writes, Seerr delete/approve/decline, stdio MCP servers and interactive confirmation are not in v1 (plan §1, §10).
- **POP3 mailbox access.** Only IMAP is supported for inbound synchronization.
- **Provider-side mail labels.** Gmail `X-GM-LABELS`, IMAP keyword synchronization, and any remote mailbox mutation caused by an Inspoter label are excluded; labels are local workspace data.
- **Advanced or private label models.** Nested labels and per-user private labels are excluded.
- **Advanced filter expressions and actions.** Regex, arbitrary OR groups, body-content matching, forwarding, deletion, archiving, spam, and read-state rule actions are excluded; each rule only assigns one label.
- **Webhook channel auto-create**; AC-MSG-008 remains inactive under Q-8.
- **Discord parity beyond the channel/feed/settings subset:** reactions, attachments, threads, message editing, presence, voice/video calls, and realtime push delivery are excluded from v1. **Discord wire compatibility is no longer excluded** (FR-WH-003, 2026-08-02): Inspoter accepts Discord Execute Webhook payloads and delivers events in Discord's formats. The deliberate gaps inside that compatibility — stored-but-unrendered and accepted-but-ignored fields — are enumerated in `specs/discord-webhook-compatibility.md` §8 and are the authoritative list, not this bullet.
- **Channel-webhook secret recovery, re-reveal, automatic rotation/expiry, un-revoke, or hard-delete UI.** Rotation is create-new, sender cutover, then irreversible revoke-old.
- **VPS provisioning / resizing / rebuilding / snapshots / creating new servers.** Only list + status + start/stop/restart (HC-7, A-7).
- **Domain registration/transfer/purchase.** Only inventory + DNS record management for already-owned domains.
- **Dark theme and a theme switcher.** The light theme is required by Q-2. (Additional UI languages and a language switcher are no longer out of scope — Q-1 is superseded; English is now the default locale with Russian and Latvian fully supported. See docs/design.md Changelog for language and theme scope changes.)
- **Alert acknowledge/resolve, routing, escalation, on-call scheduling, or outbound delivery.** Alerts retain viewing, organization, filtering, sorting, and deletion under Q-7.
- **Analytics dashboards, uptime graphs, metrics time-series** beyond the listed sections.
- **Automatic retention or expiry** for Mail, Messages, Logs, and Alerts; R-5 is accepted under Q-10.
- **Demo records in production data or production environments** (AC-DEMO-003).
- **Real provider credentials in Slice 1** — Slice 1 (Bookmarks) has no provider dependency (only env-seeded operator creds).

---

## 11. Success Metrics

Measurable criteria the tester validates:

- **M-1 (Slice 1 completeness):** 100% of Slice 1 AC-IDs (AC-SHELL-001..004, AC-AUTH-001..005, AC-BM-001..034) pass automated/manual verification.
- **M-2 (Bookmarks CRUD correctness):** All bookmark and category create/read/update/delete operations persist across a page reload and satisfy their ACs, including validation rejections (AC-BM-005/007/008).
- **M-3 (Auth enforcement):** Zero dashboard routes are reachable unauthenticated (AC-AUTH-001) in a route-coverage test; the operator is bootstrapped from env (AC-AUTH-005); the webhook API is the only token-gated exception (AC-WH-001).
- **M-4 (Webhook reliability):** Duplicate deliveries with an idempotency key produce exactly one entry (AC-WH-004); deliveries without a key are documented at-least-once (AC-WH-010); over-rate deliveries are throttled with 429 (AC-WH-005); invalid tokens/payloads/oversized bodies never create entries (AC-WH-001/002/011).
- **M-5 (Provider mock parity):** Each provider whose credential is absent remains independently exercisable through deterministic active-workspace mock data with zero external network calls; two workspaces never share mutable mock state (AC-PROV-001, AC-DOM-002, AC-SRV-002).
- **M-6 (Pagination bound):** No list endpoint (including channel messages) returns more than the configured page size in a single response for a seeded large dataset (NFR-PERF-001, AC-MSG-007).
- **M-7 (Deployability):** The documented Docker startup brings up app + PostgreSQL and serves the login screen (NFR-DEPLOY-001).
- **M-8 (Accessibility baseline):** Slice 1 screens pass automated a11y checks with no critical violations (NFR-A11Y-001).
- **M-9 (Operator messaging):** AC-MSG-009..014 pass, including attribution, whitespace rejection, missing-channel rejection, and failure-state verification.
- **M-10 (Real-provider outcomes and accounting):** PRD v3.12 contains exactly 167 unconditional active criteria + 16 conditionally applicable AC-REAL criteria + 1 inactive criterion = 184 unique criteria. All 167 unconditional active criteria PASS. Each conditional AC-REAL is PASS when its provider is enabled or NOT_ENABLED/N/A when disabled. GoDaddy meets this metric only through AC-REAL-GD-001..004 PASS or evidenced account/API ineligibility plus a dated explicit user exclusion in `docs/progress.md`; missing credentials alone never qualify.
- **M-11 (Demo readiness):** AC-DEMO-001..003 pass on a fresh non-production environment and a repeat run.
- **M-12 (Product acceptance):** All gates in §12 pass; technical green checks alone do not constitute product acceptance.
- **M-13 (Workspace isolation):** R2.8 proves two workspaces and two members across Bookmarks, Domains/DNS, Servers, Mail, Messages, Logs, Alerts, Settings, and tokens; only then AC-WS-008/010/011 and the Workspaces family are recorded 11/11 PASS.
- **M-14 (Mail labels and filter rules):** AC-MAIL-031..045 pass through service/API/component/Playwright coverage, including normalization and 40/80/320/200-character boundaries; 100-label and 100-active-rule boundary/concurrent conflicts; owner/member role matrix; INBOX-only webhook/IMAP/UIDVALIDITY parity and excluded-folder/move negatives; controlled create/edit/disable/delete lock ordering; combined pagination; accessibility at 375px/1440px; and exact backfill cutoff/cursor/count/lease/retry/live-overlap recovery.

---

## 12. Product-ready MVP Definition of Done

The MVP is product-ready only when every gate below is complete:

1. All 167 unconditional active PRD v3.12 acceptance criteria are recorded as PASS in the current test plan; the sole inactive criterion, AC-MSG-008, is recorded as INACTIVE under Q-8. Workspace facets may advance independently through R2.7, but AC-WS-008/010/011 and the Workspaces family close only after R2.8.
2. All 16 conditionally applicable AC-REAL criteria are recorded per provider: each is PASS when its provider is enabled or NOT_ENABLED/N/A when disabled. GoDaddy clears the release gate only when AC-REAL-GD-001..004 PASS against an enabled, API-eligible real account, or evidenced account/API ineligibility is accompanied by a dated explicit user decision in `docs/progress.md` that excludes GoDaddy. Missing GoDaddy credentials alone never satisfy the gate or constitute exclusion evidence.
3. The operator's end-to-end real-account checklist is completed and signed, covering real DNS data and a confirmed create, update, and delete sequence for each enabled DNS provider, plus real server state and a confirmed power action when Hetzner Cloud is enabled.
4. The final user demo is completed and the user explicitly records acceptance; any requested corrections reopen this gate.
5. Mail-label delivery records AC-MAIL-031..045 as PASS only after the owner/member role matrix; normalization/delete/limit boundary and concurrent tests; INBOX eligibility and excluded-folder/move tests; controlled rule create/edit/disable/delete lock-order races; exact backfill cutoff/cursor/count/lease/three-failure/manual-retry/live-overlap recovery; workspace isolation; desktop/375px keyboard/accessibility review; migration replay; rollback rehearsal; and explicit user verification of each planned phase.

Passing lint, type checks, builds, automated tests, accessibility checks, or technical review alone does not satisfy product acceptance.

---

## Appendix A — Question dispositions

No v3.14 requirement is gated by an unresolved product question. Q-1…Q-13, Q-14, Q-15, and Q-16 are confirmed user decisions.

- **OQ-1 — RESOLVED by Q-5, then REVISED by Q-14 (2026-07-18):** Q-5's read-only disposition is superseded — Mail is a full multi-account IMAP/SMTP client with compose/send (§3.4, D-22). The Q-5 history is preserved, not deleted.
- **Q-14 — RESOLVED, BINDING (2026-07-18):** the operator connects multiple IMAP/SMTP accounts (app-passwords, no OAuth); Mail provides folders, sync, read/unread, delete/archive/move, attachments, and compose/reply/forward; the webhook mailbox remains a system account with an unchanged ingest contract.
- **Q-15 — RESOLVED, BINDING (2026-07-20; authorization amended 2026-07-24):** implement local workspace labels, member-managed label definitions/rules/manual assignments/filtering, one-account incoming rules with exact-sender and subject-substring AND semantics, one target label, persistent assignments across rule lifecycle, and optional initially-unchecked durable historical application. Provider label sync, regex/OR, nesting, body matching, non-label actions, and private labels remain deferred.
- **OQ-2 — RESOLVED by Q-4:** Authenticated operator compose is in scope via FR-MSG-003 and AC-MSG-009..014.
- **OQ-3 — RESOLVED by Q-6:** Servers includes inventory/status and start/stop/restart only; lifecycle is out.
- **OQ-4 — RESOLVED by Q-7:** Alerts retains view/organize/delete; acknowledge/resolve is out. Logs retains its existing view/filter/sort scope.
- **OQ-5 — RESOLVED before v3:** The env-seeded bootstrap operator remains the MVP auth mechanism; invite-only workspace membership remains FR-WS-002.
- **OQ-6 — RESOLVED by Q-8:** Missing-channel webhook posts return 4xx; AC-MSG-008 remains inactive and is not gated by an open question.
- **OQ-7 — RESOLVED by Q-9, PARTIALLY SUPERSEDED (2026-07-18):** legacy null-channel tokens remain workspace-wide and compatible; every newly created channel webhook is message-only and bound to one channel.
- **OQ-8 — OPEN, NON-GATING:** `docs/idea.md` requires a bookmark icon but does not decide reference value versus uploaded asset. v3 retains the stable reference-value behavior in FR-BM-002/AC-BM-011; uploaded assets require a future sourced requirement.
- **OQ-9 — RESOLVED by Q-10:** No automatic retention applies; R-5 is explicitly accepted.
- **Q-13 — RESOLVED, BINDING:** switching workspace changes every visible and operable content area, including Domains and Servers; deployment `.env` credentials are the only global provider state.
- **Q-16 — RESOLVED, BINDING (2026-10-12):** the workspace of a browser tab is the `/w/<slug>` URL segment and tabs are independent. The header selects among the operator's memberships after a membership check, and the session keeps only the last-used workspace (D-24, FR-WS-003, AC-WS-012..015). The question IDs OQ-1…OQ-11 in `docs/plans/workspace-in-url.md` §11 are local to that plan and are not PRD OQ-IDs.

---

## Appendix B — AC-ID index and source traceability

All IDs are stable and must not be renumbered, reused, or transferred. v3.21 has exactly **229 unconditional active criteria + 16 conditionally applicable AC-REAL criteria + 1 inactive criterion = 246 unique criteria** (v3.20's 237 plus AC-MAIL-046..054):

- Shell: AC-SHELL-001..004
- Dashboards: AC-DSH-001..018, added by the Dashboards amendment (boards 001..006, widgets 007..010, grid layout 011..014, data/refresh 015..016, responsive/keyboard 017..018)
- Auth: AC-AUTH-001..005
- Bookmarks: AC-BM-001..034
- Domains: AC-DOM-001..009
- Servers: AC-SRV-001..008
- Mail: AC-MAIL-001..054, with AC-MAIL-007..030 added by Q-14 (accounts 007..011, sync 012..017, actions 018..021, send 022..025, attachments 026..028, folders/switching 029..030), AC-MAIL-031..045 added by Q-15 (labels 031..038, automatic rules/backfill 039..045), and AC-MAIL-046..054 added by the mail AI amendment (summary 046, reply draft 047, rule suggestion and its confirmation 048..049, disabled layer 050, call limit 051, invalid answer 052, prompt truncation 053, active provider 054)
- Contacts: AC-CNT-001..016 (records 001..004, labels/search 005..007, import/export 008..011, duplicates and merge 012..013, mail integration 014, agent API 015..016)
- Messages: AC-MSG-001..021, with AC-MSG-008 INACTIVE under Q-8; AC-MSG-009..014 added by Q-4; AC-MSG-015..021 added by the agent-facing management API (scoped access 015, idempotent creation 016, agent origin 017, no destructive operations 018, webhook lifecycle 019, isolation 020, validation/limits 021)
- Agent surface: AC-AGT-001..014 added by §3.14 (scoped access 001, isolation 002, surface parity 003, attribution 004, no cascading delete 005, no mail credentials 006, author-only comment deletion 007, documented surface 008; 009..011 self-hosted apps, 012 external MCP tools, 013..014 visibility — 009..014 planned)
- Logs: AC-LOG-001..005
- Alerts: AC-ALR-001..010, with AC-ALR-008 added by Q-7 and AC-ALR-009..010 added alongside the category-provenance work (case-folded category names, operator reassignment)
- Webhook: AC-WH-001..011; Discord compatibility AC-WH-012..015
- Provider abstraction: AC-PROV-001..003
- Workspaces: AC-WS-001..015, with AC-WS-012..015 added by Q-16 (independent tabs 012, unknown or foreign slug 013, prefix-less URL redirect 014, header selector 015)
- Real providers: AC-REAL-CF-001..004, AC-REAL-HC-001..004, AC-REAL-HD-001..004, AC-REAL-GD-001..004
- Demo data: AC-DEMO-001..003
- Backup: AC-BCK-001..008, added by the workspace backup/restore amendment (round-trip 001, replace 002, merge 003, sealed-container rejects 004, global collision skips 005, WEBHOOK-mailbox merge 006, owner-only 007, partial export 008)

### Requirements traceability matrix

| Requirement / AC family             | Normative source                                                                                                                                                                                                                     | v3 disposition                                                                                                                                                                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-SHELL-001                        | `docs/idea.md`; `specs/ui.md` general shell                                                                                                                                                                                          | Active; seven-section navigation preserved                                                                                                                                                                                                                                   |
| FR-AUTH-001                         | `docs/progress.md` Decisions log 2026-07-12; `specs/ui.md` login                                                                                                                                                                     | Active; bootstrap and invite-only behavior preserved                                                                                                                                                                                                                         |
| FR-BM-001..005                      | `docs/idea.md` Bookmarks; `specs/ui.md` Bookmarks                                                                                                                                                                                    | Active                                                                                                                                                                                                                                                                       |
| FR-DOM-001..002                     | `docs/idea.md` Domains; `specs/ui.md` Domains/DNS; Q-13                                                                                                                                                                              | Unconditional active; active-workspace bindings only; foreign bindings make zero provider calls                                                                                                                                                                              |
| FR-SRV-001..002                     | `docs/idea.md` Servers; `specs/ui.md` Servers; Q-6; Q-13                                                                                                                                                                             | Unconditional active; lifecycle excluded; active-workspace bindings only                                                                                                                                                                                                     |
| FR-MAIL-001..002                    | `docs/idea.md` Mail; `specs/ui.md` Mail; Q-5 (superseded); Q-14                                                                                                                                                                      | Active; list/detail/filter/sort/pagination now inside the three-pane client; webhook ingest contract unchanged (system mailbox)                                                                                                                                              |
| FR-MAIL-003..007 / AC-MAIL-007..030 | Q-14; `specs/ui.md` Mail (rewritten); `specs/prototype/` mail                                                                                                                                                                        | Active; multi-account IMAP/SMTP client — accounts, sync, actions, send, attachments, folders/switching                                                                                                                                                                       |
| FR-MAIL-008..009 / AC-MAIL-031..045 | Verbatim Mail-label request; Q-15; reviewed `specs/mail-label-filtering-plan.md` v0.3                                                                                                                                                | Implemented and final-gate verified; migration/performance/rollback/restart/regression/review evidence is recorded in `docs/test-plan.md` and `docs/progress.md`; user verification remains                                                                                  |
| FR-MSG-001..002                     | `docs/idea.md` Messages; `specs/ui.md` Messages; Q-8                                                                                                                                                                                 | Active; AC-MSG-008 inactive                                                                                                                                                                                                                                                  |
| FR-MSG-003 / AC-MSG-009..014        | Q-4; Q-8                                                                                                                                                                                                                             | Active; supersedes only the read-only Messages statement in `specs/ui.md`                                                                                                                                                                                                    |
| FR-CNT-001..006 / AC-CNT-001..016   | User request 2026-08-12 («создать новый раздел контакты по такому же принципу как Google контакты и с поддержкой тех же форматов, а также самых популярных»); FR-WH-002 token model; `docs/architecture.md` §7C                      | Active; additive section, no existing contract changed. Trash with delayed purge, auto-collected "other contacts", contact-frequency ranking and CardDAV sync are out of scope (§10)                                                                                         |
| FR-AGT-001..003 / AC-AGT-001..008   | User request 2026-08-23 («необходимо чтобы эти слои покрывали полноценную работу с kanban, bookmarks, contacts, messages, mail, services»); extends FR-MSG-004 and FR-CNT-006 to the remaining sections; `docs/architecture.md` §6.6 | Active; additive. No existing contract changed: AC-MSG-018's no-destructive-operations rule is generalized rather than relaxed, mail account credentials and server power actions stay out of scope (§10)                                                                    |
| FR-AGT-004..006 / AC-AGT-009..014 | Operator request 2026-12-12 (agent actions in self-hosted apps and external MCP servers); D-25; `docs/plans/agent-app-integrations-and-mcp-client.md`; `docs/architecture.md` §7I.11 | PLANNED, not yet implemented. Additive; `apps:*` tools are agent-only, so AC-AGT-003 carries a carve-out and no token surface changes (§10) |
| FR-MSG-004 / AC-MSG-015..021        | User request 2026-08-05 (управление разделом Messages через API для ИИ-агента); FR-WH-002 token model; `docs/architecture.md` §6.6                                                                                                   | Active; extends FR-MSG-001..003 to a token-authenticated caller without changing any existing contract; deletion and channel auto-create stay excluded (AC-MSG-003, Q-8/AC-MSG-006)                                                                                          |
| FR-LOG-001..002                     | `docs/idea.md` Logs; `specs/ui.md` Logs                                                                                                                                                                                              | Active                                                                                                                                                                                                                                                                       |
| FR-ALR-001..003 / AC-ALR-008        | `docs/idea.md` Alerts; `specs/ui.md` Alerts; Q-7                                                                                                                                                                                     | Active; acknowledge/resolve excluded                                                                                                                                                                                                                                         |
| FR-WH-001..002                      | `docs/idea.md` webhook requirements; `docs/plan.md` §6; Q-9; channel-webhook amendment (2026-07-18)                                                                                                                                  | Active; legacy null-channel tokens remain workspace-wide, new channel webhooks are channel-scoped                                                                                                                                                                            |
| FR-WH-003                           | Discord compatibility request (2026-08-02); `specs/discord-webhook-compatibility.md`                                                                                                                                                 | Active; additive — FR-WH-001/002 contracts and the `INSPOT` outgoing format are unchanged                                                                                                                                                                                    |
| FR-PROV-001                         | `docs/progress.md` Decisions log; Q-11; Q-13                                                                                                                                                                                         | Unconditional active; independent modes, workspace-exclusive mock/binding state, no invalid-key mock fallback                                                                                                                                                                |
| FR-WS-001..003                      | `docs/idea.md` Workspaces; `specs/ui.md` workspace flows; Q-13; Q-16                                                                                                                                                                       | Unconditional active; every visible/operable area follows the active workspace of the tab (URL `/w/<slug>`); AC-WS-001..011 reach 11/11 only after R2.8; AC-WS-012..015 per Q-16 slices                                                                                                                                                                       |
| FR-REAL-001 / AC-REAL-CF-001..004   | `docs/idea.md` Domains; Q-11; `docs/remediation-plan.md` §5                                                                                                                                                                          | Conditionally applicable: PASS when Cloudflare is enabled; NOT_ENABLED/N/A when disabled                                                                                                                                                                                     |
| FR-REAL-001 / AC-REAL-HC-001..004   | `docs/idea.md` Servers; Q-11; `docs/remediation-plan.md` §5                                                                                                                                                                          | Conditionally applicable: PASS when Hetzner Cloud is enabled; NOT_ENABLED/N/A when disabled                                                                                                                                                                                  |
| FR-REAL-001 / AC-REAL-HD-001..004   | `docs/idea.md` Domains; Q-11; `docs/remediation-plan.md` §5                                                                                                                                                                          | Conditionally applicable: PASS when Hetzner DNS is enabled; NOT_ENABLED/N/A when disabled                                                                                                                                                                                    |
| FR-REAL-001 / AC-REAL-GD-001..004   | `docs/idea.md` Domains; Q-11; `docs/remediation-plan.md` §5 task 3.4                                                                                                                                                                 | Conditionally applicable; release gate requires PASS on an enabled eligible account or evidenced account/API ineligibility plus a dated explicit user exclusion; missing credentials alone never qualify                                                                     |
| FR-DEMO-001 / AC-DEMO-001..003      | Q-12; `docs/remediation-plan.md` §6                                                                                                                                                                                                  | Active; optional and production-separated                                                                                                                                                                                                                                    |
| FR-DSH-001..005 / AC-DSH-001..018   | Verbatim Dashboards request (Homarr-style boards); `docs/architecture.md` §7E; `docs/design.md` §5.0; `tests/unit/dashboards/**`; `tests/integration/{api,services}/dashboards.test.ts`; `e2e/dashboards*.spec.ts`                   | Active; workspace-shared boards, eleven widget kinds, edit-mode-gated 12-column grid; Management is the current product home and Dashboards remains a separate configurable section                                                                                          |
| FR-BCK-001..003 / AC-BCK-001..008   | Backup slice implementation; `docs/architecture.md` §7B; `tests/unit/services/backup.test.ts`; `tests/unit/backup/format.test.ts`                                                                                                    | Active; owner-only encrypted export/import of the active workspace with id regeneration and secret re-encryption                                                                                                                                                             |
| NFR-DEPLOY-001                      | `docs/progress.md` self-hosted decision; `docs/plan.md` §10                                                                                                                                                                          | Active                                                                                                                                                                                                                                                                       |
| NFR-SEC-001                         | FR-AUTH-001; `docs/plan.md` §10.1                                                                                                                                                                                                    | Active                                                                                                                                                                                                                                                                       |
| NFR-SEC-002                         | FR-WH-002; Q-11; AC-REAL-*-004                                                                                                                                                                                                       | Active                                                                                                                                                                                                                                                                       |
| NFR-SEC-003                         | FR-WH-001; `docs/plan.md` §6                                                                                                                                                                                                         | Active                                                                                                                                                                                                                                                                       |
| NFR-SEC-004                         | Q-13; Q-16; FR-WS-003                                                                                                                                                                                                                      | Active; membership-verified workspace selector for browser APIs; never authority beyond the operator's memberships (Q-16)                                                                                                                                                                                                       |
| NFR-PERF-001..002                   | `docs/plan.md` §§6, 10.1; stable v2 decisions D-9/D-11                                                                                                                                                                               | Active                                                                                                                                                                                                                                                                       |
| NFR-A11Y-001                        | `specs/ui.md` common interaction rules; `docs/plan.md` §10.1                                                                                                                                                                         | Active                                                                                                                                                                                                                                                                       |
| NFR-I18N-001                        | Q-1; finite allowlist in NFR-I18N-001                                                                                                                                                                                                | Active; English default with Russian and Latvian fully supported via a language switcher, all three under the finite allowlist, with code/monospace technical exemptions; legacy English `specs/ui.md` copy is non-normative (Q-1 superseded — see docs/design.md Changelog) |
| NFR-THEME-001                       | Q-2; `specs/inspot-design/`                                                                                                                                                                                                          | Active; dark theme deferred                                                                                                                                                                                                                                                  |
| NFR-DESIGN-001                      | Q-3; `specs/prototype/`; `specs/inspot-design/`; `specs/ui.md`                                                                                                                                                                       | Active for layouts, flows, and design; English visible copy remains subject to NFR-I18N-001 translation                                                                                                                                                                      |
| NFR-BROWSER-001                     | `specs/ui.md` responsive/mobile rules                                                                                                                                                                                                | Active                                                                                                                                                                                                                                                                       |
| NFR-STACK-001                       | `package.json`; `docs/progress.md` stack decision                                                                                                                                                                                    | Active at Next.js 16.2.10                                                                                                                                                                                                                                                    |

No active FR or NFR lacks a named source. The v2 English-only semantic of NFR-I18N-001 is explicitly retired by Q-1. AC-MSG-008 remains the sole inactive criterion under Q-8; no ID is deleted or reused.

---

## Appendix C — Changelog

### v3.25 — 2026-12-12 (agent app actions and external MCP servers, planned)

- Added §3.14 **FR-AGT-004..006** and **AC-AGT-009..014** (PLANNED, not yet implemented) from `docs/plans/agent-app-integrations-and-mcp-client.md`: in-app agents act in connected self-hosted apps and in external MCP servers through agent-only `apps:read` / `apps:write` scopes behind three operator gates, with a write journal and per-run explainability.
- Recorded D-25 (operator decisions 2026-12-12, plan §10 defaults accepted). Added two §10 Out of Scope bullets: writes to third-party apps through an API token, and the v1 exclusions.
- Added a carve-out to AC-AGT-003: `apps:*` tools are agent-only and exempt from surface parity.
- No existing FR/AC/NFR ID was renumbered, reused, or retired. This revision does not recompute the unique-criteria total in Appendix B.

### v3.24 — 2026-10-12 (workspace in the URL, independent tabs)

- Recorded Q-16/D-24 from the approved `docs/plans/workspace-in-url.md` v3 (operator decisions, §11). FR-WS-003 now defines the **active workspace of a tab** once, as the `/w/<slug>` URL segment. Every unqualified "active workspace" in this document means it.
- Reworded FR-WS-003 and AC-WS-009: the session keeps only the last-used workspace. Reworded AC-WS-010: the switcher navigates the tab to the same section root of the other workspace. Reworded NFR-SEC-004: the header is a membership-verified selector, and `403 WORKSPACE_ACCESS_DENIED` replaces `409 WORKSPACE_CONTEXT_STALE`. Also reworded NFR-DESIGN-001, N-21, US-13, the Q-13 paragraph in §3, and the FR-WS-001..003 and NFR-SEC-004 traceability rows.
- Added AC-WS-012..015. The R2.8 11/11 gate for AC-WS-001..011 is unchanged; the plan's slices verify AC-WS-012..015.
- Transition (complete): plan Slice 3 moved the pages to `/w/<slug>` and made the header guards a membership-verified selector. Slice 4 removed the `409 WORKSPACE_CONTEXT_STALE` guard (`WorkspaceContextStaleError`) and `requireAuth()`, seeds the per-tab header id on commit, and made contact photos carry `?workspace=` (AC-CNT-004).
- No existing FR/AC/NFR ID was renumbered, reused, or retired. This revision does not recompute the unique-criteria total in Appendix B.

### v3.23 — 2026-08-30 (idempotent structured contact import)

Expanded FR-CNT-006 and added AC-CNT-017..020 for atomic creation of up to 500 JSON contacts, caller-scoped idempotent replay, whole-batch label validation, deliberate preservation of matching email/phone/name records, and MCP contact-photo writes. File import keeps its existing duplicate strategies and remains a distinct path. No existing requirement id was renumbered or reused.

### v3.22 — 2026-08-25 (Latvian added as a third operator-selectable UI locale)

Added Latvian (`lv`) as a third operator-selectable UI locale via the existing language switcher; all 25 message namespaces translated. Updates HC-5, D-14, NFR-I18N-001, the §10 Out of Scope language/switcher bullet, and the NFR-I18N-001 traceability row to reflect three supported languages; the finite allowlist in NFR-I18N-001 is unchanged in content and now applies to all three locales. Q-1's superseded history (v3.9) is preserved, not rewritten. No FR/AC/Q/NFR ID was renumbered or reused.

### v3.21 — 2026-08-25 (Mail AI features)

Adds AC-MAIL-046..054 to §3.4 for the three model-assisted mail features: a reading-pane summary, a reply draft, and a filter-rule suggestion. The model only ever proposes: an existing deterministic path executes what the operator confirms, and none of the three writes anything by itself. Also specifies the disabled-layer, call-limit, invalid-answer and prompt-truncation paths, and how the active LLM provider is chosen. No existing AC ID was renumbered, reused, or retired.

### v3.20 — 2026-08-23 (agent surface across every section)

- Added §3.14 **FR-AGT-001..003** and **AC-AGT-001..008**: the agent surface FR-MSG-004 opened for Messages and FR-CNT-006 for Contacts now covers Bookmarks, Kanban, Mail and monitored Services as well — MCP tools on `POST /api/mcp` (44 → 109) and the REST family `/api/v1/**` (16 → 71 documented paths) over the same service layer, under one read and one write scope per section. Adds the `services:write` scope, bringing the token's scope set to 15.
- Recorded the three withheld classes of action as requirements rather than as implementation detail: cascading deletes (generalizing AC-MSG-018 to every section), mail account credentials, and server power actions. Added to §10.
- Recorded a **known documentation gap**: Kanban and monitored Services still have no feature requirements of their own — they were built after v3.19 and were never written up. §3.14 describes only their agent surface.

### v3.19 — 2026-08-12 (Contacts section)

- Added §3.5a **FR-CNT-001..006** and **AC-CNT-001..016**: a workspace address book modeled on Google Contacts — rich contact records with any number of labeled details and addresses, colored labels, URL-backed search and filtering, import and export of vCard 2.1/3.0/4.0, Google CSV, Outlook CSV and Thunderbird LDIF, duplicate detection with a union merge, recipient autocomplete and "add to contacts" in Mail, and an agent-facing surface (MCP tools plus `/api/v1/contacts/**`) under the new `contacts:read`/`contacts:write` scopes.
- Amended **NFR-SEC-001**: `/api/v1/**` now covers the Contacts family as well as Messages; the rule itself is unchanged.
- Amended **FR-BCK-001..002**: the export section list grows to eleven with `contacts`, carrying labels, contacts, their details, their addresses and their label assignments. Contact photos travel inside the archive; the derived display, sort and search columns are recomputed on import rather than restored.
- No existing AC ID was renumbered, reused, or retired.
- Out of scope for this version (§10): a trash with delayed purge, auto-collected "other contacts", a frequency-of-contact signal, and CardDAV synchronization.

### v3.18 — 2026-08-06 (messages widget on dashboards)

- Amended **FR-DSH-002**: the widget catalogue grows from ten kinds to eleven with a messages widget. Its options point the tile at a whole message category or at hand-picked channels of one, optionally narrowed to unread messages, with the item count and custom title every list-style kind already has.
- A row deep-links to `/messages?channel=…`, the same "hint, not command" contract AC-MAIL-030's mail deep link uses: an id that no longer resolves falls back to the section's usual default channel.
- No AC ID was added, renumbered, reused, or retired — AC-DSH-007..010 already govern any catalogue kind and its per-kind schema.

### v3.17 — 2026-08-05 (agent-facing Messages management API)

- Added **FR-MSG-004** and **AC-MSG-015..021**: a scoped API token can read the category/channel tree, create (get-or-create by name) and rename categories and channels, read a feed, post messages, and issue, list and revoke channel webhooks — published as MCP tools on `POST /api/mcp` and as the REST family `/api/v1/messages/**` over one service layer. Deleting categories and channels is deliberately not exposed, and Q-8's no-auto-create rule (AC-MSG-006) is unchanged.
- Messages written by a token carry the new `AGENT` origin, distinct from the operator and webhook origins of AC-MSG-010; the interaction contract now renders it as «Агент». No existing origin, contract, or route changed.
- **NFR-SEC-001** reworded: its session-free list was stale — it named only login and webhook ingest, while `/api/server-metrics` and `/api/mcp` had already joined them. It now enumerates every token surface, including `/api/v1/**`, and states the invariant that each derives its workspace from the credential. **NFR-SEC-004**'s exclusion list gains the same surfaces for the same reason.
- Added **US-7a**; the "External System" persona now names AI assistants explicitly.
- No AC ID was renumbered, reused, or retired. Appendix B's running total moves from 206 to 213 unique criteria.

### v3.16 — 2026-07-31 (dashboard interactions and default mailbox)

- Amended FR-DSH-002/003 and AC-DSH-012: calendar alert-day rows deep-link to a visible UTC-date filter in Alerts, and every widget kind may grow vertically to the shared 20-row limit independent of adjacent tile heights.
- Amended AC-MAIL-030: a workspace may persist exactly one default mailbox; Mail selects it unless a valid deep link overrides it, and deletion promotes a deterministic replacement.
- No AC ID was added, renumbered, reused, or retired.

### v3.15 — 2026-07-30 (Dashboards: named widget boards)

- Added §3.0a with FR-DSH-001..005 and AC-DSH-001..018: workspace-shared named boards, a fixed ten-kind widget catalogue with per-kind validated options, a 12-column grid whose drag and resize are gated behind an explicit edit mode, per-widget failure isolation with a single periodic refresh per board, and the responsive/keyboard contract.
- At this historical release Dashboards became the product home and replaced `/bookmarks` as the landing path. Executive Management later superseded this landing decision with `/management`; `/dashboards` remains available.
- Weather is recorded as the section's only outbound integration (Open-Meteo, no API key); every other widget reads workspace-local data. Dashboards are included in workspace backup/restore as their own section.
- No AC ID was renumbered, reused, or retired. Appendix B's running total moves from 184 to 202 unique criteria.

### v3.14 — 2026-07-24 (Mail labels and rules opened to all workspace members)

- Reversed the owner-only label-definition, rule-management, and backfill-control rules from AC-MAIL-031/039/043/044/045: any authenticated member of the active workspace may manage them.
- Workspace isolation remains mandatory; non-members receive no access and foreign resource identifiers keep the non-disclosing 404 contract.
- No AC ID was added, renumbered, or retired.

### v3.13 — 2026-07-24 (Mail account management opened to all workspace members)

- Reversed the owner-only account-mutation rule from FR-MAIL-003/AC-MAIL-007/009/010 (v3.7): any authenticated member of the active workspace may now create, edit, test, and delete IMAP/SMTP mail accounts, matching provider credentials' existing any-member access model (§6.1 HC-15). Reworded AC-MAIL-007/009/010 accordingly; AC-MAIL-008 was already role-agnostic and is unchanged.
- No AC ID was added, renumbered, or retired; the 176 unique-criteria accounting from v3.11 is unchanged.
- User decision recorded in `docs/progress.md` Decisions log, 2026-07-24.

### v3.10 — 2026-07-20 (workspace backup/restore amendment)

- Added §3.13 with **FR-BCK-001** (encrypted per-section export sealed with a passphrase: AES-256-GCM + scrypt + gzip, `.inspot-backup` format v1, manifest + per-model record arrays), **FR-BCK-002** (owner-only import in replace/merge modes with full id regeneration, single-transaction semantics, transient-state resets, and global collision skips for webhook tokens and provider bindings), and **FR-BCK-003** (secret portability: at-rest secrets travel decrypted inside the sealed archive and are re-encrypted with the local `CREDENTIAL_ENCRYPTION_KEY` at import) with **AC-BCK-001..008**. Accounting updated to 152 unconditional active + 16 conditional AC-REAL + 1 inactive = 169 unique criteria (D-18, §11 M-10, §12, Appendix B).
- No existing FR or AC ID was renumbered, reused, or retired.

### v3.12 — 2026-07-21 (Mail-label implementation reconciliation)

- Records the delivered local labels, manual assignments, label browsing,
  future webhook/IMAP rules, and durable optional historical application.
- Keeps AC-MAIL-031..045 unchanged and records guarded PASS evidence for the
  Phase 5 migration, performance, backup/restore, rollback, restart, regression,
  browser, and independent-review gates. User verification remains.
- Preserves the UIDVALIDITY limitation: automatic labels reapply on eligible
  re-import, while manual assignments may be lost; nullable/non-unique
  `Message-ID` values are never used to guess identity.

### v3.11 — 2026-07-20 (Mail labels and automatic label rules, Q-15)

- Recorded binding Q-15/D-23 from the verbatim request and reviewed `specs/mail-label-filtering-plan.md` v0.3: local workspace-scoped labels, owner-managed definitions/rules, member manual assignment/filtering, one-account incoming rules, exact-sender plus subject-substring AND matching, one target label, lifecycle-stable assignments, and optional initially-unchecked durable historical application.
- Added FR-MAIL-008/009 and exactly AC-MAIL-031..045 without renumbering AC-MAIL-001..030. Updated the Mail user story, affected NFR verification, hard constraints, assumptions/dependencies, negative scenarios, decisions, residual risks, out-of-scope boundaries, success metrics, Definition of Done, question disposition, AC index, and source traceability.
- Accounting is now 159 unconditional active + 16 conditionally applicable AC-REAL + 1 inactive = 176 unique criteria. Runtime PASS is not claimed; implementation and the new test evidence remain pending later phases.
- **v3.11 debate cycle 1 — CH-PRD-001: accepted_and_fixed.** §3.10 now makes owner-only label-definition/rule management and member manual assignment/removal/filtering part of the complete role matrix; AC-MAIL-031/032/039 and N-27 align on 403/no-write behavior.
- **v3.11 debate cycle 1 — CH-PRD-002: accepted_and_fixed.** AC-MAIL-041/045 and the eligibility contract define webhook/IMAP live and historical eligibility as persisted `specialUse = INBOX` only, exclude Archive/Junk/Trash/Drafts/Sent and moves, and treat UIDVALIDITY INBOX re-import as eligible.
- **v3.11 debate cycle 1 — CH-PRD-003: accepted_and_fixed.** AC-MAIL-042 defines the post-account-lock active-rule snapshot and commit-before/commit-after linearization boundary; M-14/DoD require controlled create/edit/disable/delete lock-order tests.
- **v3.11 debate cycle 1 — CH-PRD-004: accepted_and_fixed.** AC-MAIL-045 and the historical-run contract now fix account/INBOX/snapshot selection, inclusive cutoff/exclusive cursor traversal, count meanings, pre-labeled idempotency, atomic batches, five-minute lease, three-failure ceiling, manual retry, and live overlap.
- **v3.11 debate cycle 1 — CH-PRD-005: accepted_and_fixed.** AC-MAIL-031/039 and the transactional-limit contract now fix 100 labels/workspace, 100 active rules/account, 320/200 predicate limits, deterministic 409 outcomes, and boundary/concurrent verification.
- **v3.11 debate cycle 1 — CH-PRD-006: accepted_and_fixed.** FR/AC-MAIL-008/031 now define NFKC → trim → internal-whitespace collapse → lowercase normalization and 409 `LABEL_IN_USE` for any active/inactive rule reference; only unreferenced label deletion cascades assignments.

### v3.9 — 2026-07-20 (English default locale, Q-1 reversal)

- Recorded that Q-1's Russian-only disposition is superseded: English is now the default UI locale, with Russian fully supported and operator-selectable via a top-bar language switcher (implemented via `next-intl` locale routing; see docs/design.md Changelog for the activation decision). The finite NFR-I18N-001 allowlist now applies across both supported languages rather than solely as an exception to Russian.
- Updated HC-5, D-14, NFR-I18N-001, the §10 Out of Scope language/switcher bullet, and the NFR-I18N-001 traceability row to reflect the new scope. Q-1's history is preserved, not deleted; no FR/AC/Q/NFR ID was renumbered or reused.

### v3.8 — 2026-07-18 (channel-scoped incoming webhooks)

- Partially superseded Q-9 only for newly created channel webhooks; legacy null-channel tokens remain workspace-wide and compatible.
- Added channel management/public wire contracts, one-time token URL handling, exact payload/status/idempotency rules, Messages interaction behavior, v1 exclusions, and reverse-proxy full-path redaction as a deployment requirement. No runtime PASS is claimed.

### v3.7 — 2026-07-18 (Mail multi-account client amendment, Q-14)

- Recorded binding user decision **Q-14** (and decision **D-22**): the Q-5 "Mail is read-only" constraint is lifted. The Mail portions of D-4/D-5/HC-13/A-1 and OQ-1's disposition are marked superseded; their history is preserved, nothing is deleted.
- Rewrote §3.4: added **FR-MAIL-003** (IMAP/SMTP account management, owner-only, AES-256-GCM password encryption, MOCK/REAL driver modes), **FR-MAIL-004** (IMAP synchronization with scheduler, lease, UIDVALIDITY handling), **FR-MAIL-005** (read/trash-first delete/archive/move, server-first for IMAP), **FR-MAIL-006** (plain-text compose/reply/forward via SMTP with Sent append and per-workspace rate limit), **FR-MAIL-007** (attachments with lazy IMAP fetch and database cache) with **AC-MAIL-007..030** (accounts 007..011, sync 012..017, actions 018..021, send 022..025, attachments 026..028, folders/account switching 029..030). AC-MAIL-001..006 keep their IDs and semantics.
- Added a §3.4 **Known Limitations** subsection documenting seven accepted trade-offs (local-only `isAnswered` on reply, possible transient duplicate after move/trash, in-memory send rate limit, plain-text-only compose without attachment forwarding, no OAuth, deliberately allowed private-range IMAP hosts, webhook-mailbox compose fallback to the first IMAP account).
- Out of Scope updated: removed the superseded "no compose/send" and "no IMAP polling" bullets; added rich-text composition, attachment forwarding, OAuth, and POP3 as the remaining exclusions. Added US-16. Accounting updated to 144 unconditional active + 16 conditional AC-REAL + 1 inactive = 161 unique criteria (§11 M-10, §12, Appendix B).
- No existing FR or AC ID was renumbered, reused, or retired.

### v3.6 — 2026-07-15 (Bookmarks nested category groups amendment, Phase 4)

- Added FR-BM-007 and AC-BM-029..034 for one level of nested category grouping (group → subcategory → bookmarks), backed by an additive self-relation migration on `Category` (`parentCategoryId`/`parentCategoryWorkspaceId`, first self-referential relation in the schema), server-side depth-cap/self-reference/existing-children validation, and client-side mirroring of the same rules in the category form. Accounting updated to 120 unconditional active + 16 conditional AC-REAL + 1 inactive = 137 unique criteria.
- No existing FR or AC ID was renumbered, reused, or retired.

### v3.5 — 2026-07-15 (Bookmarks favicon-suggest amendment, Phase 3)

- Added FR-BM-006 and AC-BM-026..028 for an opt-in favicon suggestion sourced from a fixed third-party service, plus a broken-icon-URL fallback fix. Accounting updated to 114 unconditional active + 16 conditional AC-REAL + 1 inactive = 131 unique criteria.
- No existing FR or AC ID was renumbered, reused, or retired.

### v3.4 — 2026-07-15 (Bookmarks drag-and-drop reordering amendment, Phase 2)

- Added FR-BM-005 and AC-BM-022..025 for drag-and-drop reordering of categories and of bookmarks within/across categories, backed by two new API routes (`PATCH /api/categories/reorder`, `PATCH /api/bookmarks/reorder`) and two new workspace-scoped service functions; no schema change (position fields already existed). Accounting updated to 111 unconditional active + 16 conditional AC-REAL + 1 inactive = 128 unique criteria.
- No existing FR or AC ID was renumbered, reused, or retired.

### v3.3 — 2026-07-15 (Bookmarks search/filter amendment, Phase 1)

- Added FR-BM-004 and AC-BM-019..021 for a client-only, case-insensitive bookmark search over name/description/URL, its distinct no-results state with a clear-search action, and the no-search-input-when-empty rule. No API route, service function, or schema change was introduced. Accounting updated to 107 unconditional active + 16 conditional AC-REAL + 1 inactive = 124 unique criteria.
- No existing FR or AC ID was renumbered, reused, or retired.

### v3.2 — 2026-07-15 (Bookmarks accent-color amendment, Phase 0)

- Added AC-BM-015..018 under FR-BM-002 for an optional per-bookmark accent color (one of three brand tone tokens) applied to the icon tile, an accessible clear-to-fallback control, and non-color-only swatch names. Accounting updated to 104 unconditional active + 16 conditional AC-REAL + 1 inactive = 121 unique criteria.
- No existing FR or AC ID was renumbered, reused, or retired.

### v3.1 — 2026-07-14 (Q-13 all-content workspace amendment)

- Q-13 supersedes D-20: every user-visible and operable area, including Domains and Servers, now follows the active workspace; only provider credentials remain deployment-scoped.
- FR-DOM, FR-SRV, FR-PROV, FR-REAL, and FR-WS now require active-workspace local bindings, workspace-isolated mocks, non-disclosing foreign-id handling, and zero provider calls for foreign bindings.
- NFR-SEC-004 records the expected-workspace browser precondition and stale-tab response. Owner/member boundaries and last-owner/session fallback behavior are explicit without adding granular RBAC.
- AC-WS-008/010/011 remain stable and close by facet. R2.8 alone may record them and the Workspaces family as PASS/11-of-11.
- No FR or AC ID was renumbered, reused, added, or retired. The approved target remains unimplemented until the remediation slices and runtime gates pass.

### v3.0 — 2026-07-14 (remediation Phase 1 requirements synchronization)

- Applied confirmed decisions Q-1…Q-12 and removed every provisional/gated OQ dependency from active v3 scope.
- Replaced NFR-I18N-001's retired English-only semantic with executable Russian-only visible UI and a finite allowlist; added NFR-THEME-001 and NFR-DESIGN-001; updated NFR-STACK-001 to evidence-backed Next.js 16.2.10.
- Added FR-MSG-003 and AC-MSG-009..014 for authenticated operator posting, persisted/visible origin attribution, rejection cases, and confirmed failure state. AC-MSG-008 remains inactive under Q-8.
- Added AC-ALR-008 to preserve delete while excluding acknowledge/resolve under Q-7.
- Added §3.11 FR-REAL-001 with AC-REAL-CF-001..004, AC-REAL-HC-001..004, AC-REAL-HD-001..004, and AC-REAL-GD-001..004. Provider modes are independent and environment-only; enablement follows Q-11 priority.
- Added FR-DEMO-001 and AC-DEMO-001..003 for the optional, idempotent, production-separated `db:seed:demo` outcome covering all seven sections.
- Confirmed D-4/D-5 and A-1/A-4/A-5/A-7; resolved OQ-1..4/OQ-6/OQ-7/OQ-9 by Q-ID; preserved OQ-8 only as a non-gating material uncertainty.
- Debate cycle 1 — **CH-PRD-001: accepted_and_fixed**. Each DNS provider's `-002` criterion now requires create, update, and delete operations to reach the provider, with a reread confirming state after every operation.
- Debate cycle 1 — **CH-PRD-002: accepted_and_fixed**. The product-ready GoDaddy gate now requires AC-REAL-GD-001..004 PASS or account/API ineligibility evidence plus a dated, explicit user exclusion in `docs/progress.md`; missing credentials alone are insufficient.
- Added complete source traceability, negative cases, refreshed risks, and product-ready DoD requiring 100 unconditional active criteria to PASS, conditional AC-REAL dispositions per provider, a signed operator checklist, and explicit user demo acceptance.
- **Ordinary review rework (not a debate cycle):**
  - **DOC-PRD-001 — historical v3.0 fix, superseded by Q-13:** workspace scope was limited to database content and Domains/Servers were excluded. Only the separate upstream non-deletion safety rule remains normative in v3.1.
  - **DOC-PRD-002 — fixed:** accounting and gates now use 100 unconditional active + 16 conditional AC-REAL + 1 inactive = 117 unique criteria, while preserving the GoDaddy release rule.
  - **DOC-PRD-003 — fixed:** AC-PROV-001..003 now express independent provider modes, zero-call mock behavior, and no mock fallback for configured invalid/revoked credentials.
  - **DOC-PRD-004 — fixed:** NFR-I18N-001 defines a finite allowlist and makes legacy English `specs/ui.md` copy non-normative and translatable.
  - **DOC-PRD-005 — fixed:** the header status reflects adversarial CONSENSUS and ordinary doc-review PASS.
  - **DOC-PRD-006 — historical v3.0 fix, superseded by Q-13:** the former Domains/Servers exception is retained only as review history; the switcher layout and no-full-page-reload flow remain normative.

No stable FR/AC ID was renumbered, reused, or transferred. The English-only semantic was retired only because Q-1 explicitly replaced it; AC-MSG-008 remains present and inactive.

### v2.2 — 2026-07-13 (workspaces added post-Slice-1)

Documents the implemented workspaces feature (multi-user small-team collaboration on a single self-hosted deployment):

- **New §3.10 Workspaces:** Added **FR-WS-001** (workspace CRUD, default workspace on first registration), **FR-WS-002** (invite-only membership — add existing operator or create a new one), and **FR-WS-003** (workspace switching via session `activeWorkspaceId`). Added **AC-WS-001..011**.
- **§1 Product Overview:** "What we are building" now mentions workspace support; "Delivery approach" notes workspaces were added after Slice 1.
- **§2 Target Audience:** Persona updated from "single-user" to "single-user or small-team" with workspace collaboration; deployment model clarified as not a general-purpose multi-tenant SaaS.
- **FR-AUTH-001 (§3.0):** Reworded to state that, beyond the first env-seeded operator, additional operators are invite-only via a workspace owner (FR-WS-002); no self-service registration. AC-AUTH-001..005 unchanged — they still describe the bootstrap operator's auth behavior.
- **User Stories:** Added **US-11, US-12, US-13** for workspace creation, invite, and switching.
- **HC-9 (§6.1):** Reworded — Slice 1 bootstrap is still single-operator/env-seeded, but post-Slice-1 invite-only multi-user access is now in scope; RBAC beyond the workspace `role` field remains out of scope.
- **Decisions (§9):** Added **D-13** (invite-only workspace membership model).
- **Out of Scope (§10):** Removed "Multi-tenancy" (workspaces now provide it) and "User management / RBAC / multiple accounts" (invite is implemented); replaced with "RBAC beyond the workspace `role` field" and "Self-service registration" to precisely scope what remains excluded.
- **Appendix B:** Added Workspaces AC-WS-001..011 to the AC-ID index.

No AC-IDs renumbered, reused, or retired.

### v2.1 — 2026-07-12 (ordinary doc-review wording fixes; not a debate cycle)

Dispositions for doc-review findings F-1..F-4 (wording only; no AC-ID renumbered):

- **F-1 — fixed:** FR-MAIL-002, FR-LOG-002, FR-ALR-003 no longer call the sections a "channel type" (which collided with Messages channels). Now: Mail/Logs/Alerts each "uses the `mail`/`log`/`alert` webhook ingest `type`", matching AC-WH-003's supported-type wording.
- **F-2 — fixed:** AC-MSG-003 and AC-ALR-002 now state explicitly: "implementation may choose either strategy; the executable assertion is the no-orphan invariant only." Recorded as D-12.
- **F-3 — fixed:** AC-WH-004 now specifies idempotency-key scoping: "Idempotency keys are scoped per token: the same key presented under a different token creates a separate entry." D-8 updated accordingly.
- **F-4 — fixed:** Added the note "AC-IDs appear in logical, not numeric, order" beside the ID-stability rule in §3 and Appendix B. No AC-IDs renumbered.

### v2 — 2026-07-12 (adversarial debate cycle 1 resolutions)

Dispositions for challenge ledger CH-PRD-001..010:

- **CH-PRD-001 — accepted_and_fixed:** Added **AC-MSG-007** (server-side pagination of channel messages) under FR-MSG-001; NFR-PERF-001 verification list now cites AC-MSG-007; N-12 and M-6 updated.
- **CH-PRD-002 — accepted_and_fixed:** Idempotency key defined as **optional**. Added **AC-WH-010** (no-key = at-least-once, duplicates possible; dedup only with key). Reworded AC-WH-004 to require the key; clarified US-10; added N-5b; recorded D-8.
- **CH-PRD-003 — accepted_and_fixed:** Reworded **AC-SRV-004/005/006** to a single deterministic standard (provider 2xx AND polled status equals target within 30/30/60s); added mock-determinism note; recorded D-9.
- **CH-PRD-004 — accepted_and_fixed:** Added **AC-AUTH-005** (env-seeded first-credential provisioning + fail-fast when env absent); added N-8b; M-3 updated.
- **CH-PRD-005 — accepted_and_fixed:** Slice 1 redefined as "shell + minimal single-operator env-seeded auth + Bookmarks" in §1, §3 priorities, HC-4, HC-9, D-1/D-7, per coordinator decision.
- **CH-PRD-006 — accepted_and_fixed:** **AC-MSG-006** de-branched to a firm 4xx reject (no auto-create); auto-create moved to new inactive **AC-MSG-008** gated on OQ-6; recorded D-10.
- **CH-PRD-007 — accepted_and_fixed:** **AC-WH-003** fixed to synchronous create returning **HTTP 201** with identifier, consistent with AC-WH-004/007; recorded D-8.
- **CH-PRD-008 — accepted_and_fixed:** Added **AC-WH-011** (HTTP 413 oversized / 400 unparseable, nothing created); added N-14; NFR-SEC-003 and M-4 updated.
- **CH-PRD-009 — accepted_and_fixed:** **D-4** and **D-5** relabeled "provisional — pending OQ-1..OQ-4 / OQ-1" with unconfirmed-confidence notes; cross-referenced from the §3 cross-cutting note and R-2.
- **CH-PRD-010 — accepted_and_fixed:** **NFR-PERF-002** scoped: 500ms target applies to equality/range/sorted reads; substring/text filters excluded unless a trigram/full-text index is adopted, else pagination-only fallback; recorded D-11 and R-6.

No new challenge IDs created. No existing AC-IDs renumbered, reused, or retired.
