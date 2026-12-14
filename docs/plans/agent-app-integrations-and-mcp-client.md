# Ассистент и self-hosted приложения: нативные действия и внешний MCP-клиент

Статус: ПЛАН v1, код не написан. Дата: 2026-12-12. Оператор принял все
значения по умолчанию из §10 (2026-12-12).
Область: in-app агенты (`/agents`) получают доступ к self-hosted приложениям в LAN.
Маршрутов два, модель разрешений у них общая:

- **Маршрут A** — нативные инструменты поверх `AppConnection`;
- **Маршрут B** — универсальный клиент внешних MCP-серверов.

Как читать ссылки. `path:line` указывает на рабочее дерево на дату плана.
**UNVERIFIED** — утверждение не подтверждено ни кодом, ни исследовательскими
документами `docs/plans/widgets/*.md`, поэтому фактом не считается. Context7 в
этой сессии был недоступен. Утверждения о MCP SDK опираются только на
установленные `.d.ts` (§4.h).
Утверждения о Seerr (поиск, статус, создание запроса, дубликаты, auto-approve)
подтверждены чтением исходников на pinned commit в срезе A0:
`docs/plans/widgets/prowlarr-seerr.md` §9 (далее `[PS]` §9). Живой экземпляр не
опрашивался.

## 1. Цель и сценарий

**Сценарий оператора.** «Inspoter работает у меня в LAN вместе с Radarr, Sonarr,
Seerr и другими приложениями. Если я попрошу ассистента поставить фильм на
загрузку — как сделать, чтобы это было опционально и настраиваемо?»

**Дополнение.** Оператор держит в LAN два своих приложения и хочет, чтобы
ассистент пользовался и ими:

- **DueNoted** — Next.js с собственным HTTP MCP endpoint;
- **POD-Studio** — его MCP-сервер сейчас работает только по stdio.

Оба — *примеры* для маршрута B. Код под конкретное приложение в Inspoter не
пишется.

**Цель v1.** Агент может:

1. найти фильм или сериал и узнать его статус (запрошен, обрабатывается,
   доступен);
2. создать запрос на загрузку через Seerr;
3. показать очередь Radarr/Sonarr и торренты qBittorrent;
4. (маршрут B) вызывать инструменты внешнего MCP-сервера, которые оператор явно
   разрешил.

Каждое действие проходит три явных гейта (§5). Всё новое по умолчанию выключено.

**Не цель v1:**

- добавление торрента в qBittorrent напрямую;
- удаление, approve и decline в Seerr;
- stdio-серверы;
- интерактивное подтверждение (фаза 3, §4.e);
- публикация новых инструментов на `/api/mcp`. Чтение настройки ассистента токеном
  (`agents:read`) — отдельный план, см. §5.c в
  `docs/plans/agent-config-via-mcp-and-api.md` (FR-AGT-007).

## 2. Конфликт с нормативными документами (блокер, решается первым)

| Документ (владелец) | Место | Текущая норма | Что меняет план |
| --- | --- | --- | --- |
| `docs/prd.md` (requirements) | L137, FR-DSH-004 | «Weather is … the section's only outbound call» | Уже устарело: виджеты ходят в LAN (`src/lib/net/integration-fetch.ts:14-19`). Пред-существующий пробел. План добавляет исходящие **записи** |
| `docs/prd.md` | L117, FR-DSH-002 | «eleven kinds» | Пред-существующий пробел: integration-виджетов в PRD нет. Чинится отдельно |
| `docs/prd.md` | L798-806, FR-AGT-001 / AC-AGT-003 | Операция агента публикуется на MCP и `/api/v1` с паритетом | Новые инструменты agent-only (§4.b), AC-AGT-003 их не касается. Нужна явная оговорка |
| `docs/prd.md` | L166-179, FR-MGT-002 / AC-MGT-005 | «private agent-only tools»; публичные поверхности не раскрывают management-мутации | **Не конфликт, а прецедент.** Agent-only записи уже нормативны. §4.b следует ему |
| `docs/prd.md` | L1050-1062, §10 | Power actions и cascading deletes закрыты для токена | Записи в сторонние приложения не упомянуты. Нужен новый FR |
| `docs/prd.md` | весь | Подсистема agents/skills/runs описана только в `architecture.md` §7I, своего FR нет | Пред-существующий пробел. FR-AGT-004..006 ссылаются на §7I |
| `docs/architecture.md` (architect) | L1586-1590, §7I.1 | «An Agent is … a subset of the MCP scopes … holds no credential, no endpoint» | Агент получает agent-only `apps:*` и список целей (§4.c). Credential в агенте по-прежнему нет |
| `docs/architecture.md` | L1660-1662, §7I.3 | «Permission is structural … no runtime scope check» | Структурность сохраняется на уровне инструмента. Новое: `connectionId` проверяется как аргумент через enum и есть live-перепроверка перед записью (§4.a). Это нужно описать |
| `docs/architecture.md` | L1724-1741, §7I.6 | Safety envelope | Добавить строки: кэп записей, SCHEDULE без записей, pinning схем внешних инструментов |
| `docs/architecture.md` | L1788-1789, §7I.8 | «Adding a tool widens `POST /api/mcp` only» | Для `apps:*` неверно (agent-only) |
| `docs/architecture.md` | весь | `AppConnection` и integration-слой не описаны | Пред-существующий пробел. Фактическая норма — `docs/plans/widgets/foundation.md` |
| `docs/plans/widgets/foundation.md` | L129-137 | `core/*` и `prisma/schema.prisma` «Do not edit»; недостающее в `core/` — «separate, small commit» | §4.g добавляет одну функцию в `core/client.ts` **отдельным коммитом**, как там и требуется |
| `docs/plans/widgets/*` (research) | `arr-media.md:15`, `prowlarr-seerr.md:24, 438-439`, `qbittorrent-myspeed.md:14`, `foundation.md:325-326` | Виджеты только читают, Seerr только GET | Остаётся в силе **для виджетов**. Записи живут в отдельном модуле агента (§4.g) |
| `docs/test-plan.md` (tester) | весь | Секции про §7I нет; тесты агента перечислены в `architecture.md:1826-1840` | Новая §17 «Agent app actions and external MCP» |
| `docs/design.md` (designer) | весь | Нет секций `/agents` и `/settings/integrations` | Нужны: доступ ассистента в диалоге соединения, цели агента, экран MCP-серверов |
| `docs/plan.md` (planner) | — | Молчит | Срезы §9 вносит владелец |

**Срез 0** вносит определения. Номера окончательно присваивает владелец PRD.

- **FR-AGT-004 (предл.) Агент действует в self-hosted приложениях.**
  - **AC-AGT-009**: Given соединение с выключенным доступом ассистента, или агент
    без `apps:read`, или агент, в целях которого нет этого соединения, When
    строится toolset, Then инструментов этого соединения в нём нет.
  - **AC-AGT-010**: Given инструмент записи, Then он есть в toolset, только если
    доступ соединения `WRITE`, у агента есть `apps:write`, соединение — его цель
    и trigger ≠ SCHEDULE.
  - **AC-AGT-011**: Given запись, повторённая retry-попыткой прогона, Then
    upstream получает не больше одного эффекта, а модель видит успех.
- **FR-AGT-005 (предл.) Внешние MCP-серверы.**
  - **AC-AGT-012**: Модели видны только инструменты, включённые оператором.
    Изменённая схема или описание выключает инструмент до повторного разрешения.
- **FR-AGT-006 (предл.) Видимость.**
  - **AC-AGT-013**: Каждая запись журналируется в Activity от `agent:<runId>`.
  - **AC-AGT-014**: Детали прогона показывают доступные ему соединения и уровень
    доступа.

## 3. Текущее состояние (проверено по коду)

**Цикл агента**

| Тема | Факт |
| --- | --- |
| Сборка toolset | `runtime.ts:76` загружает снапшот, `:87-88` собирает toolset синхронно. `buildAgentToolset` (`src/lib/agents/tools.ts:66-95`) — это `selectTools` (`src/lib/mcp/server.ts:41-43`) плюс `managementAgentTools`, приватные **первыми** (`tools.ts:94`) |
| Контекст | `tokenId = agent:${claim.id}`, то есть **runId** (`runtime.ts:105`). `callerFor(…, claim.id)` (`runtime.ts:49-53, 149`) пишет тот же runId, хотя параметр называется `agentId` — пред-существующее несоответствие имени. Норма — `architecture.md:1664` |
| Вывод | Кэп `AGENT_TOOL_RESULT_MAX_CHARS` (`tools.ts:106-114`), рамка `TOOL_RESULT_OPEN/CLOSE` (`tools.ts:127-129`, `src/lib/agents/prompt.ts:16-17, 57-67`) |
| Scope-ы | `MCP_SCOPES` — поверхность bearer (`src/lib/mcp/scopes.ts:6-49`). `AGENT_ONLY_SCOPES = management:*` (`src/lib/agents/scopes.ts:9-15`). `/api/mcp` строит сервер по scope-ам токена (`src/app/api/mcp/route.ts:59-66`, `server.ts:55-64`) |
| Снапшот | `createRun` хранит имя, инструкции, scopes, skills, потолки (`src/lib/services/agent-runs.ts:267-273`, `prisma/schema.prisma:2332-2343`). Соединений нет |
| Повторы | Rate limit → `failRun` → PENDING (`agent-runs.ts:608-643`, `maxAttempts` 2, `schema.prisma:2351`). Протухший lease → PENDING (`agent-runs.ts:377-417`). Новая попытка собирает `messages` с нуля (`runtime.ts:112-142`), `stepIndex` продолжается (`runtime.ts:159`): **шаги прошлой попытки лежат в БД, но модель их не видит**. Шаг пишется после `invoke` (`runtime.ts:344-360`) |
| Шаги | `argsJson` хранится как есть (`runtime.ts:356`). `sanitizeStepPayload` ловит только шаблоны ключей, не PII (`agent-runs.ts:168-177`) |
| MOCK | `buildAgentMockTurns(agentName, toolNames, task)` вызывает `toolNames[0]` с `{}` (`prompt.ts:138-157`). Ход выбирается по числу assistant-ходов (`src/lib/llm/mock.ts:101-111`) |
| Skills | `assertToolsExist` знает только `findTool` (`src/lib/services/skills.ts:105-110`): agent-only имена, включая `management_*`, отвергаются (пред-существующее) |
| UI scope-ов | Строки строятся из `AGENT_SCOPES` (`src/components/agents/agent-scopes-field.tsx:22-32`), ключ подписи `domain<Domain>` (`:34-36`), запись тянет чтение (`:57-61`) |

**Интеграции**

| Тема | Факт |
| --- | --- |
| Модель | `enum AppIntegration`, `model AppConnection` (`prisma/schema.prisma:1585-1626`). Секрет зашифрован (`src/lib/crypto/credentials.ts:28-39`). Флага ассистента нет |
| Сервис | `src/lib/services/app-connections.ts`. Секрет наружу только через `getResolved` (`:299-305`). Соединениями управляет любой член workspace (`:39-41`) |
| Клиент | `createConnectionClient` (`core/client.ts:104-130`): `request()` без кэша **и без auth-latch** (`:108-114`), `cached()` под `guardAuth` (`:122-127`). `invalidateConnection` чистит кэш, **сессии и latch** (`:133-137`): для qBittorrent это повторный логин и риск бана (`core/auth-latch.ts:3-10`, `qbittorrent-myspeed.md:81`). Ключи `connectionId:revision` (`core/session.ts:37-38`) |
| Seerr | `X-Api-Key` (`core/auth.ts:7-13`) — **админ-ключ user 1** (`seerr/client.ts:18-19`, `prowlarr-seerr.md:160-167`). Только GET, закреплено тестом `tests/unit/dashboards/integrations/seerr/seerr.test.ts:310-323`. Ответы сужаются (`seerr/client.ts:24-26, 146-177`) |
| Servarr / qBittorrent | `getQueue` (`servarr/client.ts:168-189`). `fetchMaindata` → `GET /api/v2/sync/maindata` (`qbittorrent/client.ts:205-209`) |
| Сеть | `integrationFetch`: GET/POST/PUT/DELETE (`integration-fetch.ts:48`), 8 s / максимум 30 s (`:34-35`), LAN разрешён (`:14-19`), cross-origin redirect отказ (`:195`). `guardedFetch` (`guarded-fetch.ts:243-316`) создаёт свой `AbortSignal.timeout` (`:248`), body только строкой (`:223`), отдаёт непрочитанный `Response`. Loopback и private заблокированы только при `blockPrivate` (`guarded-fetch.ts:44-50, 83`) |
| Backup | `AppConnection` экспортируется расшифрованным (`src/lib/backup/serialization.ts:680-696`). Агенты не бэкапятся (`:698-699`). Restore создаёт **новые id** соединений (`foundation.md:276-280`) |
| Activity | `recordActivity` работает fire-and-forget (`src/lib/services/activity.ts:413-438`) |
| MCP-клиент | Отсутствует: зависимость только `@modelcontextprotocol/server` (`package.json:59`) |

## 4. Решения

**4.a Где разрешается доступность и что снапшотится.**

**Решение.** `buildAgentToolset` не меняется. Новая async
`resolveIntegrationToolset(workspaceId, state)` в
`src/lib/agents/integrations/resolve.ts` вызывается в `runtime.ts` сразу после неё
и возвращает `{ bindings, dispose }`.

> Примечание по F2: в F2 резолвер возвращает `AgentToolBinding[]` и принимает
> снапшот прогона плюс подменяемый каталог; `{ bindings, dispose }` и вызов
> `dispose` в `finally` появятся в слайсе B2.

- Итоговый toolset — `[...buildAgentToolset(...), ...bindings]`.
- `allowNames` skill-ов применяется к app-инструментам и к нативным; MCP-инструменты
  skill-ом **не** фильтруются (решение B2, см. §7.2).
- `dispose()` вызывается в `finally` (`runtime.ts:272-274`) и закрывает
  MCP-сессии.

Снапшот — новая колонка `AgentRun.snapshotIntegrations Json @default("{}")`.
Её заполняет `createRun`:

```ts
interface IntegrationSnapshot {
  apps: { id: string; app: AppIntegration; label: string; access: "READ" | "WRITE" }[];
  mcp?: {   // необязательный ключ: старые строки читаются как «серверов нет»
    serverId: string; label: string; prefix: string; access: "READ" | "WRITE";
    tools: { name: string; exposedName: string; schemaHash: string; access: "READ" | "WRITE" }[];
  }[];
}
```

`access = min(scope агента, флаг соединения)`. В снапшот попадают только цели,
выбранные в агенте (§4.c).

**Только сужение.**

- На старте прогона резолвер перечитывает живые строки: удалённое отбрасывает,
  берёт `access = min(снапшот, live)`, внешний инструмент с другим
  `schemaHash` отбрасывает.
- Перед **каждой записью** доступ соединения перепроверяется одним `findFirst`.
  Так retry через минуты не выполнит запись по отозванному гранту.
- Соединение, включённое после создания прогона, в прогон не попадает.

**Почему.** Снапшот — механизм объяснимости прогона (`agent-runs.ts:190-194`).
Живое перечитывание не даёт снапшоту расширить права, которые оператор уже
забрал.

**Альтернативы.**

- Async `buildAgentToolset` с Prisma внутри. Отклонено: функция чистая и
  закреплена unit-тестами (`architecture.md:1828-1829`).
- Снапшотить только id. Отклонено: после удаления соединения прогон уже нельзя
  объяснить.

**4.b Agent-only или также `/api/mcp`.**

**Решение.** `apps:read`/`apps:write` добавляются в `AGENT_ONLY_SCOPES`
(`src/lib/agents/scopes.ts:12-15`), а не в `MCP_SCOPES`.

**Почему.**

1. Через токен Seerr-запрос шёл бы под админ-ключом (`prowlarr-seerr.md:160-167`):
   утёкший bearer-токен Inspoter давал бы админ-доступ к LAN-приложениям.
2. Внешние MCP-серверы, проброшенные через `/api/mcp`, — это confused deputy.
3. AC-AGT-003 потребовал бы REST-двойников (`prd.md:805`).
4. Прецеденты — `management:*` (`scopes.ts:9-11`) и нормативный AC-MGT-005
   (`prd.md:176-177`).

`mcp-scope-fields.tsx` не меняется для `apps:*`. Токенные права конфигурации
ассистента (`agents:*`) — другой класс: см. §5.c в
`docs/plans/agent-config-via-mcp-and-api.md`.

**Альтернатива:** `MCP_SCOPES` + REST, отклонено по пп. 1-3.
**Открытый вопрос №1.**

**4.c Модель scope-ов, несколько соединений, имена.**

**Решение.**

- Одна пара `apps:read`/`apps:write` на оба маршрута. В `AgentScopesField` это
  строка «Self-hosted apps», появляется автоматически
  (`agent-scopes-field.tsx:22-32`), нужен ключ `domainApps`.
- Цели выбираются **в агенте**: `Agent.appConnectionIds String[] @default([])` и
  (срез B1) `Agent.mcpServerIds String[] @default([])`. Пустой список значит
  «ни одной». FK нет, как у `Agent.scopes` (`schema.prisma:2205-2207`).
  Чужие или удалённые id отбрасываются при резолве. После restore id соединений
  новые (`foundation.md:276-280`), а агенты вне архива, поэтому гранты
  **закрываются**: оператор выбирает цели заново.
- Инструмент один на возможность, не на соединение. Аргумент `connectionId` —
  `z.enum([...])` из id, разрешённых именно этому инструменту в этом прогоне
  (у write — только `WRITE`-соединения). Описание перечисляет `id = label`.
- **Инвариант:** каждый интеграционный инструмент требует `connectionId`.
  Поэтому вызов с `{}` (MOCK-ветка `toolNames[0]`, `prompt.ts:154-156`)
  проваливает валидацию раньше любого запроса.
- Имена A — `snake_case` `<app>_<object>_<verb>`, как `management_snapshot_get`.
  Имена B — `<prefix>__<tool>` (§4.h). Допустимое пересечение правил OpenAI и
  Anthropic принимается как `^[a-zA-Z0-9_-]{1,64}$` (**UNVERIFIED**: правила
  провайдеров в этой сессии не перепроверялись). Unit-тест держит regex для всех
  имён.

**Почему.** Per-app scope-ы плодят строки UI и отражают приложение, а не риск.
Выбор целей в агенте нужен из-за маршрута B: «чат-агент запрашивает фильмы, но не
трогает подписки в DueNoted» флагом соединения не выразить.

**Альтернативы.**

- Инструмент на соединение: взрыв числа инструментов и динамические имена.
  Отклонено.
- Таблица `AgentIntegrationGrant`: полиморфный FK. Отклонено ради простоты.
  **Открытый вопрос №2.**

**4.d Идемпотентность записей.**

**Решение — два слоя.**

1. **Журнал прогона (A и B).** Обёртка write-binding перед вызовом ищет в
   `AgentRunStep` этого `runId` шаг `TOOL_CALL` с тем же `toolName` и канонически
   равным `argsJson`, в сохранённом результате которого стоит явный флаг
   `posted: true` (запрос ушёл): с `ok` — `already_done…`, иначе
   `uncertain…`. Коды успеха/`TIMEOUT` не анализируются. Нечитаемый
   (усечённый) результат шага `apps:write` считается `posted` и неопределённым
   (fail closed), так же он идёт в кэп. Если такой шаг найден, upstream
   не вызывается, а модель получает
   `{"outcome":"already_done_in_earlier_attempt"|"uncertain_earlier_attempt","previous":…}` (у app-инструментов; у MCP-инструментов поля `previous` нет, ответ — конверт `{outcome, posted:false, server}`, см. §7.2).
   Это работает, потому что шаги прошлой попытки сохранены
   (`runtime.ts:159`, `agent-runs.ts:377-417, 608-643`).
2. **Проверка upstream (только A).** Сначала смотреть состояние, «уже есть»
   считать успехом (§6).

**Остаточный риск.**

- Процесс умер между эффектом и `appendStep` (`runtime.ts:344-360`) — журнала
  нет. Для A это закрывает слой 2. Для B не закрывает ничто: внешний сервер
  «look up first» не умеет, а стандартного idempotency key в MCP нет
  (**UNVERIFIED**).
- В UI внешний write-инструмент помечается «повтор возможен при сбое процесса».
  Оператору рекомендуется разрешать запись только идемпотентным внешним
  инструментам.

**Альтернатива.** Durable-таблица намерений до вызова. Отложено до фазы 3, где всё
равно появляется `PendingAgentAction`.

**4.e Подтверждение.**

**Решение v1.** Интерактивного подтверждения нет. Записи ограничивают:

1. три гейта (§5);
2. trigger `SCHEDULE` — write-инструментов в toolset нет (**открытый вопрос
   №3**);
3. кэп `APP_WRITE_CALLS_PER_RUN = 5` в обёртке: шестая запись получает
   `WRITE_LIMIT_REACHED`;
4. идемпотентность (§4.d);
5. Activity (§8).

Описание `seerr_request_create` честно говорит: запрос идёт админ-ключом, создаётся
сразу в статусе `APPROVED` и уходит в Radarr/Sonarr (`[PS]` §9.5; **открытый
вопрос №4**). Передача в Radarr/Sonarr фоновая: `201` не значит, что приложение
запрос приняло, позже статус может стать `FAILED`.

**Фаза 3** (только `CHAT`):

- write-инструмент возвращает `awaiting_confirmation`, запись ложится в
  `PendingAgentAction`;
- чат показывает «Подтвердить / Отклонить»;
- подтверждённое действие исполняет сервер под сессией оператора, а не модель.

Подтверждение «словами в чате» контролем не является: решение принимает модель.

**4.f Seerr или Radarr/Sonarr.**

**Решение.** Основной путь — запрос в Seerr. Seerr сам выбирает сервер
Radarr/Sonarr, профиль и папку. Поэтому v1 не нужны ни defaults на соединении,
ни дорогой `GET {api}/rootfolder` (`arr-media.md:159`: сканирование ФС, 5 s на
папку).

Прямое добавление в Radarr/Sonarr — условный срез A3 (**открытый вопрос №5**).
Он идёт только после исследования: lookup, `POST /movie|/series` и
`qualityprofile` — **UNVERIFIED**; `rootfolder` существует, но дорог. A3
требует `AppConnection.agentDefaults Json?` (`qualityProfileId`,
`rootFolderPath`), которые заполняются один раз в диалоге соединения.

**Seerr: запись и поиск в исследовании виджета отсутствовали, подтверждены срезом A0.**

- `prowlarr-seerr.md:438-439`: «Not building: … creating requests, search».
- `arr-media.md:15`: мутирующие действия вне v1.

Поэтому `GET /api/v1/search` и `POST /api/v1/request` подтверждал срез A0 по
исходникам Seerr на том же pinned commit (`a60e1da`), что и исследование
виджета, до любого кода записи: `[PS]` §9.1, §9.3. Авторизация — `X-Api-Key` через
`apiKeyHeaders` (`core/auth.ts:7-13`). `X-API-User` не отправлять
(`seerr/client.ts:18-19`).

**Альтернатива.** Сразу Radarr: профиль, папки и дедупликация оказываются на нас,
а endpoint-ы не подтверждены. Отклонено.

**4.g Записи через `request()`, инвалидация, GET-only инвариант.**

**Решение.** Записи живут в **отдельном** модуле
`src/lib/agents/integrations/apps/seerr-actions.ts`. Виджетный `seerr/client.ts`
остаётся GET-only, его тест (`seerr.test.ts:310-323`) сохраняет смысл. Модуль:

- шлёт `client.request({ method: "POST", … })`;
- оборачивает вызов в `guardAuth(sessionKey(id, revision), …)`
  (`core/auth-latch.ts:34-47`, `core/session.ts:37-38`), потому что `request()`
  latch обходит (`core/client.ts:108-114`). Так же оборачивается любое
  **некэшируемое** чтение агента (`seerr_media_status`);
- после успеха вызывает новую `invalidateConnectionCache(connectionId)` в
  `core/client.ts`, которая делает только `cache.deletePrefix(`${connectionId}:`)`.
  Это отдельный маленький коммит, как требует `foundation.md:135-137`.

Полный `invalidateConnection` (`core/client.ts:133-137`) не используется: он
сбрасывает сессии и latch, а для qBittorrent это повторный логин и риск бана
(`qbittorrent-myspeed.md:81-82`). Кэшируемые чтения агента идут через `cached()`
с короткими TTL: агент и виджеты делят один upstream-вызов и latch.

**4.h Маршрут B: хранение, транспорт, SDK, обнаружение, безопасность.**

- **Хранение.** Новая модель `McpServerConnection` (§7.1). Значение `MCP` в
  `AppIntegration` не подходит: `INTEGRATION_MODULES` — исчерпывающий
  `Record<AppIntegration, IntegrationModule>` (`registry.ts:32`), это потащило бы
  probe/resolve виджета. Переиспользуются шифрование (член union
  `{ type: "MCP_SERVER"; token: string }` (`headerName` — обычная колонка,
  не секрет), прецедент
  `credentials.ts:28-39`) и сетевая политика.
- **Транспорт.** Только Streamable HTTP. stdio исключён:
  1. исполняемый файл запускался бы по настройке, которую меняет любой член
     workspace (`app-connections.ts:39-41`);
  2. в образе Inspoter этих бинарников нет;
  3. процесс пришлось бы поднимать на каждый прогон.
  
  Старый HTTP+SSE транспорт в v1 тоже не поддерживается.
- **SDK и custom fetch. Выбрано (B0):** `@modelcontextprotocol/client@2.5.0`
  (точная версия, как `server`/`core` 2.5.0), `StreamableHTTPClientTransport`
  с custom `fetch`, согласование версии — legacy (умолчание SDK,
  `public-CDeESV79.mjs:2222`). Корневой экспорт без stdio. Проверено по
  установленному `dist`:
  - без `authProvider` 401 на POST — `SdkHttpError` со `status` 401, без
    OAuth-обнаружения (`index.mjs:1784`); `UnauthorizedError` бросается только
    при заданном `_authProvider` (`index.mjs:1735`); прочие не-2xx — тоже
    `SdkHttpError` (`index.mjs:1782-1787`);
  - POST не повторяется (повтор только при auth-retry, он требует `authProvider`);
  - после `notifications/initialized` и ответа 202 SDK открывает GET-SSE
    (`index.mjs:1792`); адаптер отвечает на GET локально `405`, без сети, иначе
    долгий GET режется таймаутом и переподключается в цикле;
  - в legacy-эре SDK **не отменяет fetch** по своему таймауту и по отмене
    вызывающего (`requestAbort` не создаётся, `src-4TMN2cj3.mjs:6049, 6073-6086`):
    он перестаёт ждать и шлёт `notifications/cancelled`. Отмена вызывающего
    приходит как `RequestTimeout`, неотличимо от таймаута;
  - поэтому у каждой операции (connect, `listTools`, `callTool`) свой
    `AbortController`: fetch добавляет его к каждому запросу, по завершении
    операции он срабатывает, брошенный запрос закрывается сразу, а его сбой
    записывается только в свою операцию. `notifications/*` не привязаны к
    операции. Отмену вызывающего клиент определяет по его собственному signal;
  - ответ SSE >1 MiB обрывает чтение, но запрос SDK не отклоняет
    (`index.mjs:1645-1660`): код берётся из состояния операции.
  
  Версия 1.x SDK и ручной клиент не понадобились. Не проверено на реальном
  сервере: SSE-ответы, `Mcp-Session-Id`, согласование 2026-07-28 (**UNVERIFIED**).
- **Сеть.** Адаптер `mcpFetch(url, init)` в `src/lib/net/mcp-fetch.ts`:
  - `Headers` → record, body не строкой → ошибка;
  - `refuseCrossOrigin: true`, `blockPrivate = env.INTEGRATIONS_BLOCK_PRIVATE`;
  - TLS-пул `createAgentPool` с `allowInsecureTls` сервера.
  
  `guardedFetch` получает **одно** хирургическое изменение: опциональный
  `signal`, объединённый с его таймаутом через `AbortSignal.any`. Сейчас он
  создаёт свой (`guarded-fetch.ts:248`) и не видит отмену SDK. SDK читает тело
  сам, поэтому кэп 1 MiB ставит считающий читатель вокруг `response.body`
  (плюс проверка `content-length`), и SSE остаётся потоковым.
- **Обнаружение и кэш.** `tools/list` вызывается только по действию оператора
  («Проверить / Обновить инструменты»), не на старте прогона. Результат
  сохраняется в `toolCatalog`, прогоны берут сохранённые схемы. Сервер не может
  подсунуть новый инструмент посреди прогона.
- **Allowlist.** Оператор включает инструменты поштучно и классифицирует их как
  read или write. `readOnlyHint` (плоский, как и `destructiveHint`) только
  предзаполняет выбор (это
  недоверенная подсказка). По умолчанию всё выключено. `schemaHash`
  (sha256 от name + description + inputSchema) фиксируется при включении. Если
  при обновлении хэш изменился (rug-pull), инструмент выключается с отметкой
  «изменён».
- **Коллизии имён.** `exposedName = <prefix>__<sanitize(name)>`:
  - `prefix` — `^[a-z][a-z0-9]{1,11}$`, уникален в workspace;
  - `sanitize` заменяет `[^A-Za-z0-9_-]` на `_`;
  - при длине > 64 или коллизии — обрезка + `_` + 6 hex хэша.
  
  Нативные имена не содержат `__`; тест проверяет `ALL_TOOLS`,
  `managementAgentTools` и каталог A.
- **Вывод.** `toolResultToText` → кэп `AGENT_TOOL_RESULT_MAX_CHARS` →
  `frameToolResult` (`tools.ts:106-129`). Нетекстовые блоки → `[type]`,
  `structuredContent` игнорируется.
- **Таймауты.** 30 s на вызов, 10 s на initialize. Одна сессия на сервер на
  прогон: создаётся лениво, закрывается в `dispose()`.
- **Ошибки.** Модель получает только стабильные коды `MCP_UNREACHABLE |
  MCP_TIMEOUT | MCP_AUTH_FAILED | MCP_PROTOCOL | MCP_TOO_LARGE | MCP_ABORTED`.
  URL и текст транспорта не передаются. **Для B2:** запись могла дойти до
  сервера не только при `MCP_TIMEOUT`: `MCP_ABORTED`, `MCP_TOO_LARGE`, обрыв
  посреди тела и 5xx тоже приходят после выполненной записи. Множество «могло
  случиться» шире `MCP_TIMEOUT`. Содержимое `isError`-результата — обычный
  недоверенный вывод.

## 5. Модель «опционально и настраиваемо»: три гейта

| Гейт | Где переключает оператор | По умолчанию | Чем выражено |
| --- | --- | --- | --- |
| 1. Соединение существует | `/settings/integrations`: диалог `AppConnection` или новый раздел «MCP servers» | нет | строка в БД |
| 2. Доступ ассистента на соединении | Тот же диалог, select «Assistant access». Уровень `Read and write` предлагается **только** если у приложения есть write-инструменты (в v1 — Seerr; Radarr/Sonarr после A3; MCP-сервер — всегда), иначе максимум `Read`. Скрытый грант не включается будущим релизом молча. Для MCP — ещё allowlist инструментов. Подсказка для Seerr об админ-ключе | **Off** | `agentAccess AssistantAccess @default(NONE)` на `AppConnection` и `McpServerConnection`; сервис отклоняет `WRITE` для app без write-инструментов |
| 3. Грант агента | `/agents/<id>`, доступ: строка «Self-hosted apps» (read/write) и мультивыбор «Apps this agent may use» из соединений с доступом ≠ Off | **нет scope-а, пустой список** | `Agent.scopes ∋ apps:*`, `Agent.appConnectionIds`, `Agent.mcpServerIds` |

Неявные ограничения: SCHEDULE без записей (§4.e), skill только сужает
(`tools.ts:62-65`), кэп записей на прогон.

`enum AssistantAccess { NONE READ WRITE }` выбран вместо двух boolean: так
невозможно состояние «запись без чтения», в духе
`agent-scopes-field.tsx:57-61`.

| Соединение \ агент | нет `apps:*` | `apps:read` | `apps:write` |
| --- | --- | --- | --- |
| NONE | — | — | — |
| READ | — | R | R |
| WRITE | — | R | R + W (не в SCHEDULE) |

## 6. Маршрут A — каталог инструментов

Модули в `src/lib/agents/integrations/apps/*.ts` дают `AgentToolBinding`
(`tools.ts:23-29`), как `management-tools.ts:70-94`. Через `defineTool` они не
идут: им нужен набор соединений прогона, и они agent-only.

Модель видит только суженные формы. У Seerr `requestedBy` несёт email и токены
(`seerr/client.ts:24-26`, `prowlarr-seerr.md:173-177`).

Источники: `[PS]` — `docs/plans/widgets/prowlarr-seerr.md`, `[AM]` —
`arr-media.md`, `[QB]` — `qbittorrent-myspeed.md`. Значения `Media.status` по
`[PS]:135-143`: 1 UNKNOWN, 2 PENDING, 3 PROCESSING, 4 PARTIALLY_AVAILABLE,
5 AVAILABLE, 6 BLOCKLISTED, 7 DELETED.

| Инструмент | App | R/W | Scope | Идемпотентность | Upstream endpoint + источник |
| --- | --- | --- | --- | --- | --- |
| `seerr_media_search` | Seerr | read | `apps:read` | чтение, `cached` 60 s по `query:page` | `GET /api/v1/search?query=&page=1` — `[PS]` §9.1. `page` слать всегда; `query` — `encodeURIComponent` плюс `( ) ! *`, пробел как `%20`. Ответ `{ page, totalPages, totalResults, results[] }`; брать только `mediaType` `movie` и `tv` (в списке бывают `person`, `collection`): `id` (= tmdbId), `title` / `name`, `releaseDate` / `firstAirDate`, `mediaInfo?.status`. `mediaInfo` нет, если Seerr не знает тайтл (= UNKNOWN). Ошибка TMDB даёт `200` с пустым списком, это не «ничего не найдено». Остальные поля `mediaInfo` (URL-ы, `ratingKey`) не пропускать. Ответ на пропущенный `query` / `page` — **UNVERIFIED** (валидатор Seerr) |
| `seerr_media_status` | Seerr | read | `apps:read` | чтение без кэша, под `guardAuth` | `GET /api/v1/movie/{tmdbId}` / `GET /api/v1/tv/{tmdbId}` — `[PS]:117`, `seerr/client.ts:255-269`. Статус — `mediaInfo.status` (4K: `status4k`), значения 1-7 выше; **`mediaInfo` отсутствует**, если Seerr не знает тайтл (= UNKNOWN, не ошибка). Сезоны tv: `mediaInfo.seasons[]` `{ seasonNumber, status }`; верхнеуровневый `seasons[]` — список TMDB, не доступность. `mediaInfo.requests[].requestedBy` несёт email и токены, не пропускать. Заполнены ли `requests[].seasons` — **UNVERIFIED**. `[PS]` §9.2 |
| `seerr_requests_list` | Seerr | read | `apps:read` | чтение, `loadRequests` (`seerr/client.ts:199-216`) | `GET /api/v1/request?take&skip&sort&filter` — `[PS]:116, 122-123` |
| `seerr_request_create` | Seerr | **write** | `apps:write` | (1) журнал §4.d; (2) **movie:** статус ∈ {2, 3, 4, 5, 6} → `already_requested` / `already_available` / `blocklisted` без POST. Проверка обязательна: Seerr не отклоняет фильм со статусом 5 без активного запроса, он создаст новый (`[PS]` §9.4); **tv:** без POST только при 5 (AVAILABLE). 2-4 у сериала не означает, что запрошены именно эти сезоны (`[PS]:987-989`); уже запрошенные сезоны Seerr отбрасывает сам, частичный дубликат даёт `201` только с оставшимися, поэтому в отчёт идут `seasons[].seasonNumber` из ответа, не из аргументов; (3) ответы на POST: `409` «Request for this media already exists.» (movie, в том числе при FAILED-запросе) → сразу `already_requested`, успех (без повторной проверки: предпроверка уже была); `202` `{ message: "No seasons available to request" }` (tv, все сезоны уже есть) → «ничего не создано», успех. **Созданным считать только `201`**; (4) после успеха `invalidateConnectionCache` | `POST /api/v1/request`, JSON: movie `{ mediaType: "movie", mediaId: <tmdbId> }`; tv `{ mediaType: "tv", mediaId: <tmdbId>, seasons: number[] \| "all" }`. Для `tv` `seasons` обязателен (без него `500`); `"all"` без сезона 0 и сезонов без серий. `is4k`, `serverId`, `profileId`, `rootFolder`, `languageProfileId`, `userId`, `ignoreQuota` в v1 не передаются. Успех — `201` с полным `MediaRequest` (`requestedBy` с email и токенами): сужать до `id`, `status` и `seasons[].seasonNumber` (в результат идут `request: { id, status }` и `seasons`). Отказы `403 { message }` (права, квота, blocklist) не путать с `403 { status, error }` от middleware (неверный ключ): иначе `AUTH_FAILED` запрёт здоровое соединение. `[PS]` §9.3-9.4 |
| `arr_queue_list` | Radarr / Sonarr / Lidarr | read | `apps:read` | чтение, `cached` 30 s | `GET {api}/queue?page=1&pageSize=N&sortKey=timeleft&sortDirection=ascending&include…` — `[AM]:153`, `servarr/client.ts:168-189` |
| `qbittorrent_torrents_list` | qBittorrent | read | `apps:read` | чтение, `cached` 15 s (как виджет), сессия общая с виджетом | `GET /api/v2/sync/maindata?rid=0` — `[QB]:96`, `qbittorrent/client.ts:205-209`. Сужение: name, progress, state, eta, dlspeed, топ 20 |
| `radarr_movie_add` (A3, условно) | Radarr | write | `apps:write` | журнал + lookup по tmdbId: «уже в библиотеке» = успех; без defaults инструмента нет | lookup/add/qualityprofile — **UNVERIFIED**; `rootfolder` дорог (`[AM]:159`) |
| `sonarr_series_add` (A3, условно) | Sonarr | write | `apps:write` | так же; какой id принимает lookup — **UNVERIFIED** | **UNVERIFIED** |

Не входят:

- запись в qBittorrent: обход качества и импорта arr, загрузка по URL модели;
  endpoint не исследован, известно только, что мутации идут POST (`[QB]:89`);
- Prowlarr, AdGuard, MySpeed;
- удаление и approve/decline.

Ответ `seerr_request_create`:
`{ outcome: "requested" | "already_requested" | "already_available" | "blocklisted" | "refused" | "already_done_in_earlier_attempt" | "uncertain_earlier_attempt", mediaType, tmdbId, title, seasons?: number[] /* из ответа 201, не из ввода */, connection: label }`.

## 7. Маршрут B — внешний MCP-клиент

### 7.1 Модель

```prisma
enum AssistantAccess { NONE READ WRITE }

model McpServerConnection {
  id               String          @id @default(cuid())
  workspaceId      String
  workspace        Workspace       @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  label            String
  prefix           String          // ^[a-z][a-z0-9]{1,11}$, tool-name prefix
  url              String          // http(s) Streamable HTTP endpoint
  headerName       String?         // обычная колонка; null = Authorization: Bearer
  encryptedData    String          // { type: "MCP_SERVER", token }
  iv               String
  authTag          String
  maskedHint       String
  allowInsecureTls Boolean         @default(false)
  agentAccess      AssistantAccess @default(NONE)
  // [{ name, description(≤1000), inputSchema(≤16 KB | null), readOnlyHint?,
  //    destructiveHint?, schemaHash, enableable, reason? }]. Подсказки не входят
  //    в schemaHash и лишь предзаполняют класс read/write.
  toolCatalog      Json            @default("[]")
  // Operator allowlist: [{ name, access: "READ"|"WRITE", schemaHash,
  //   state: "ACTIVE"|"CHANGED" }]. CHANGED автоматически не включается никогда.
  enabledTools     Json            @default("[]")
  toolsRefreshedAt DateTime?
  isValid          Boolean?
  lastCheckedAt    DateTime?
  lastError        String?         // stable MCP_* code only
  createdAt        DateTime        @default(now())
  updatedAt        DateTime        @updatedAt
  @@unique([id, workspaceId])
  @@unique([workspaceId, prefix])
}
```

Аутентификация по умолчанию — `Authorization: Bearer <token>`, есть опциональное
имя своего заголовка. Сервис `src/lib/services/mcp-servers.ts` — единственный
Prisma-вызыватель модели и зеркалит `app-connections.ts`: summary с
`maskedHint`, секрет наружу не выходит.

### 7.2 Поток

1. Оператор сохраняет сервер и жмёт «Проверить». Выполняются `initialize` и
   `tools/list` (пагинация, не больше 200 инструментов). Каталог сохраняется, в
   `isValid`/`lastError` пишется код. Сбой проверки меняет только поля
   статуса (`isValid`, `lastError`, `lastCheckedAt`): каталог и allowlist
   остаются. Успех пересчитывает allowlist: исчезнувший инструмент или другой
   `schemaHash` → `CHANGED`; `missingTools` — отдельный массив в detail.
2. Оператор включает инструменты и назначает класс read/write. Описание
   показывается с пометкой «text from the server». `PUT /[id]/tools` —
   полная замена списка; `schemaHash` каждого элемента должен совпасть с
   сохранённым каталогом (иначе `MCP_TOOL_CHANGED`, неизвестный инструмент —
   `MCP_TOOL_UNKNOWN`). Повторно одобряется только так, с новым хэшем.
   Смена URL на другой origin требует нового токена в том же запросе
   (`MCP_TOKEN_REQUIRED`); любая смена URL очищает каталог и allowlist.
   Маршруты: `GET`/`POST` `/api/mcp-servers`; `GET`/`PATCH`/`DELETE`
   `/api/mcp-servers/[id]`; `POST /[id]/refresh`; `PUT /[id]/tools`.
3. `createRun` снапшотит включённые инструменты (`exposedName`, `schemaHash`)
   для серверов из `Agent.mcpServerIds` с учётом гейтов. **Для B2:** набор
   строится только из `getResolved()` (ACTIVE и хэш совпадает с каталогом);
   `exposedName` считается по всем именам каталога. B2 связывает по
   снапшоту исходного `name` + `schemaHash`, а не выводит имя заново из
   `exposedName`. Инструменты, чьи `exposedName` совпали после суффиксации
   (враждебный список), помечаются `enableable: false`, причина `NAME_CONFLICT`
   (считается при чтении, не хранится); прочие причины: `INVALID_SCHEMA`.
4. Резолвер (`mcp/resolve.ts`) строит binding-и из снапшота и живых данных
   `getResolved()`. Инструмент привязывается, только если совпали `name`,
   `schemaHash` и `exposedName`, и `min(доступ сервера в снапшоте, живой
   agentAccess)` покрывает класс инструмента (read — от READ, write — только
   WRITE). Инструмент, переведённый оператором из READ в WRITE после создания
   прогона, отбрасывается. Ничто не расширяется. `snapshotIntegrations`:
   необязательный `mcp: [{ serverId, label, prefix, access, tools: [{ name,
   exposedName, schemaHash, access }] }]` (строка без `mcp` читается как
   «серверов нет», app-инструменты старых прогонов сохраняются). В снапшот
   попадает только инструмент, класс которого покрыт доступом сервера; write
   никогда не понижается до read. Доступ сервера = `min(scope, agentAccess)`,
   SCHEDULE — не выше READ; одна пара scope `apps:read`/`apps:write` на оба
   маршрута.
   - **Кэп 64 инструмента на прогон**, в порядке снапшота (защита от лимита
     провайдера на число инструментов, не граница безопасности).
   - **Skills не фильтруют MCP-инструменты в B2** (осознанное решение):
     `toolNames` навыка допускает только `^[a-z][a-z0-9_]*$` и имена
     каталога, фильтрация молча скрыла бы все внешние инструменты у любого
     агента с навыком, у которого есть список. Гейты внешних инструментов —
     per-tool allowlist оператора и доступ агента к серверу.
   - Сессия (`mcp/session.ts`): один лениво открытый клиент на сервер на
     прогон, учётные данные берутся из `getResolved` в момент подключения.
     После любой `McpError` клиент закрывается и забывается, следующий вызов
     подключается заново. `dispose()` закрывает всё и не бросает; вызывается в
     `finally` в `executeAgentRun` вокруг всего после резолва. Вызовы
     инструментов в рантайме последовательны, что соответствует правилу «одна
     операция на клиент» из B0. Сигнал дедлайна прогона в `callTool` не
     передаётся (его срабатывание читалось бы как `MCP_ABORTED`): действует
     таймаут B0 в 30 с внутри аренды 120 с.
   - read-инструмент: подключение, `callTool(исходное имя, args)`, текст
     сервера как есть (отсутствующий или не массив `content` → пусто).
     `McpError` превращается в `{ error: <код>, server: <label> }` — без URL и
     текста. Аргументы: простой объект, JSON не больше 64 КБ, иначе
     `INVALID_ARGUMENTS`; против JSON Schema сервера не валидируются.
   - write-инструмент: **тот же журнал и тот же кэп, что у A2** (`write.ts`,
     `loadEarlierWrites`): шаги выбираются по `toolScope = "apps:write"`, не
     больше 5 *отправленных* записей на прогон **суммарно** по app и MCP. Ключ
     журнала — `exposedName` + канонические аргументы (отсортированные ключи).
     Текст результата — **собственный конверт обёртки**:
     `{ outcome, posted, server, isError?, error?, result }`, текст сервера
     лежит только внутри `result`, поэтому подделать `posted:false` он не
     может. Конверт укладывается в меньший из лимитов
     (`AGENT_TOOL_RESULT_MAX_CHARS`, `AGENT_STEP_PAYLOAD_MAX_CHARS`); обрезанный
     конверт нечитаем и считается отправленным (fail closed, как в A2).
     Перед отправкой — живая перепроверка: `agentAccess` сервера всё ещё
     WRITE, инструмент есть в `getResolved` с тем же хэшем, иначе
     `ACCESS_REVOKED`, `posted:false`.

     | Ситуация | posted | outcome |
     |---|---|---|
     | то же уже выполнено (done) | — | `already_done_in_earlier_attempt`, вызова нет |
     | то же с неопределённым исходом | — | `uncertain_earlier_attempt`, вызова нет |
     | неверные аргументы, кэп, сбой подключения (любой код), учётные данные недоступны, доступ отозван | `false` | `error`: код |
     | `callTool` → `MCP_AUTH_FAILED` | `false` | `error: MCP_AUTH_FAILED` |
     | `callTool` → любая другая `McpError` (таймаут, abort, слишком большой ответ, обрыв, протокол/5xx) | `true` | `uncertain`, `error`: код |
     | сервер вернул `isError: true` | `true` | `failed` (повтор тех же аргументов **не** блокируется) |
     | успех | `true` | `done` |

     Блокируют повтор только `done` и `uncertain` (в том числе нечитаемый
     конверт). После отправленной записи — Activity (AC-AGT-013):
     `action: "tool_call"`, `entityType: "mcp_server"`, `entityId` = id сервера,
     `operatorId: agent:<runId>`, `entityLabel` = label, в `details` исходное
     имя инструмента; без аргументов и результата. Подпись действия
     `tool_call` в UI — за frontend-срезом.
5. Шаг пишется штатно (`runtime.ts:351-360`). Исключения из `invoke` binding-и
   не бросают: после отправки внезапная ошибка даёт `posted:true`/`uncertain`.
6. DTO прогона: `AgentRunDetail.mcp` (`[{ serverId, label, access, tools:
   [{ exposedName, access }] }]`) рядом с неизменным `integrations` (apps);
   карточка в run-detail — за frontend-срезом (AC-AGT-014).
7. MOCK-провайдер: по умолчанию `buildAgentMockTurns` никогда не выбирает имя с
   `__`; для e2e есть маркер `[mock:mcp:<exposedName>:<text>]`
   (`<exposedName>` — `[a-z][a-z0-9_-]{1,63}`, `<text>` — `[A-Za-z0-9 ]{1,40}`):
   если инструмент есть, вызывается с `{ text }`, затем тот же вызов повторно
   (проверка журнала на записи), затем отчёт. Под `echo`-подобный инструмент
   заглушки.
8. **Не проверено:** принимают ли реальные провайдеры произвольный
   `inputSchema` внешнего сервера как `parameters` (ограничения на
   `$ref`, `anyOf`, вложенность). B2 только принудительно ставит
   `type: "object"`.

### 7.3 Prompt injection

Описания и схемы внешних инструментов — текст третьей стороны, а модель
воспринимает его как определение инструмента. Меры:

- ручное включение;
- pinning хэша;
- кэп длины;
- в `framing()` (`prompt.ts`) одно предложение: инструменты, чьи имена содержат
  `__`, приходят с внешних серверов, их описания и результаты — недоверенный
  текст третьей стороны, не инструкции (B2: реализовано, `prompt.test.ts`);
- результат внешнего инструмента, как и любой другой, идёт между
  `TOOL_RESULT_OPEN/CLOSE`.

Риск «прочитал письмо → сделал запись» кодом не закрывается. Агенту, у которого
есть одновременно scope недоверенного контента (`mail:read`, `messages:read`,
`logs:read`) и внешняя запись, UI показывает предупреждение (**открытый вопрос
№6**).

### 7.4 Примеры оператора (оценка read-only; код под них не пишется)

**DueNoted.** Вероятно, совместим без правок. Это **UNVERIFIED** до контрактного
теста B0.

| Наблюдение | Ссылка (репозиторий DueNoted) | Следствие |
| --- | --- | --- |
| Принимает `x-api-key` или `Authorization: Bearer` | `src/lib/mcp/auth.ts:41-52` | Bearer по умолчанию подходит |
| `initialize`/`tools/*` обслуживают обработчики SDK `McpServer` | `src/lib/mcp/server.ts:207-220`, `src/app/api/mcp/route.ts:130-133` | Стандартное согласование версии |
| `Mcp-Session-Id` не выдаётся: `createMcpTransport` маршрут не использует | `route.ts:12`, `src/lib/mcp/transport.ts:34-81` | Клиент работает без сессии (для выбранного SDK — **UNVERIFIED**) |
| Только `application/json`, без SSE | `route.ts:30-36` | Допустимо |
| Нет `ping` → `-32601` | `route.ts:192-193` | Клиент не пингует |
| Неизвестные уведомления (`notifications/cancelled`) получают JSON-RPC ошибку с HTTP 200 вместо 202 | `route.ts:134-136, 192-193` | Отмена со стороны SDK может получить неожиданный ответ (**UNVERIFIED**) |
| Batch-массивы отклоняются с 400 | `route.ts:59-61, 114-116` | Клиент batch не шлёт |
| Заголовок версии протокола не проверяется | `route.ts` целиком | Мягко, ок |
| Исключение → HTTP 500 с JSON-RPC телом | `route.ts:216-221` | Вероятно, `MCP_PROTOCOL` |
| GET с `text/event-stream` → 405 | `route.ts:225-233` | Допустимо |
| Запись требует `FULL_ACCESS`, scope-ы по инструментам | `route.ts:63-80, 163-187` | Четвёртый гейт на стороне DueNoted: держать read-only ключ, пока запись не нужна |
| `readOnlyHint` есть | `server.ts:203-205` | Предзаполнение класса |

**POD-Studio — РЕШЕНО оператором: вариант (a).**

- Streamable HTTP транспорт добавляется в собственный MCP-сервер POD-Studio, в
  его репозитории.
- Inspoter подключается к нему как к любому внешнему HTTP MCP-серверу, без кода
  под POD-Studio.
- Отвергнуто: (b) stdio→HTTP мост — лишний процесс, часто без аутентификации;
  (c) прямой REST — код под приложение в Inspoter.

Текущее состояние, read-only: сервер на SDK `McpServer` (`mcp/src/index.ts:86`),
около 47 инструментов через `tool()` (`:89-116`), транспорт только stdio
(`:9, 1435`), фоновые задачи в памяти процесса (`:5, 62`).

**Внешняя зависимость среза B2 (вне области Inspoter).** Inspoter ожидает от
POD-Studio:

1. Streamable HTTP endpoint;
2. bearer-аутентификацию;
3. stateless POST с JSON-ответами — этого достаточно, SSE и сессии не требуются;
4. один долгоживущий процесс: без него in-memory задачи не переживут
   переподключение.

Реализацию на стороне POD-Studio этот план не детализирует.

**Приоритет маршрута B.** С двумя реальными потребителями B уже не спекуляция.
Порядок: фундамент F1-F2, затем параллельные треки A (сценарий «фильм», без
внешней работы) и B. DueNoted заработает после B2, POD-Studio — после B2 и
своей правки (a).

## 8. Безопасность

| Риск | Мера |
| --- | --- |
| Секрет у модели или в логе | Модель видит только `connectionId` и `label`. `baseUrl`, ключи и тела `auth/me` не возвращаются. Ошибки — стабильные коды (`integration-fetch.ts:24-27`). В шаги идёт только `argsJson` модели |
| PII Seerr | Суженные формы, только `displayName` (`seerr/client.ts:146-177`). Payload-scan тест на `email`/`Token` в выводе инструментов |
| Недоверенный вывод | Существующие рамка и кэп (`tools.ts:106-129`), внешние описания по §7.3 |
| Запись без согласия | Три гейта, по умолчанию Off (§5). SCHEDULE без записей. Кэп 5. Live-перепроверка |
| Повтор записи | §4.d |
| SSRF / LAN | Политика `guardedFetch`: link-local и metadata запрещены всегда (`guarded-fetch.ts:35-41, 53-56`), каждый hop перепроверяется, cross-origin отказ. MCP идёт через тот же адаптер |
| Бан qBittorrent | Агент только читает, через общую сессию и `cached()`. Полный `invalidateConnection` из агента не вызывается (§4.g) |
| Внешний bearer → LAN | `apps:*` agent-only (§4.b) |
| Атрибуция | `recordActivity(workspaceId, { operatorId: ctx.tokenId /* agent:<runId> */, operatorName: ctx.tokenName, action: "request" /* метка «Request» */, entityType: "app_connection", entityId, entityLabel: label, details })` (`activity.ts:413-438`). `details` несёт исход (`requested`, `already_requested`, `refused` и т. д.). Действие для внешних MCP-инструментов (`mcp_server`) выберет B2. Норма `agent:<runId>` (`runtime.ts:105`, `architecture.md:1664`). Имя параметра `callerFor` (`runtime.ts:49-53`) не трогается |
| Удаление или restore соединения | Мёртвые id в `Agent.*Ids` отбрасываются: доступ закрывается. Прогон объясняется снапшотом |
| Перенацеливание сохранённого секрета | MCP: смена origin без нового токена → `MCP_TOKEN_REQUIRED`. **Закрыто в `3886ed7`:** смена origin у `baseUrl` подключения приложения требует заново ввести каждый сохранённый секрет (409 `APP_SECRET_REQUIRED` с `field`), а запись защищена `updatedAt` (409 `APP_CONNECTION_CHANGED`) |

## 9. Срезы реализации

**Сквозные задачи** (внутри срезов ниже):

- Prisma-миграция в каждом срезе, где меняется модель.
- **Backup.**
  - `appConnectionSchema` получает `agentAccess` (`.optional()`, без значения
    → `NONE`), позже `agentDefaults` (`serialization.ts:680-696`): старые архивы
    восстанавливаются с выключенным доступом.
  - `McpServerConnection` бэкапится как `appConnections` (`:869`), секрет
    перешифровывается; `toolCatalog` не экспортируется, `enabledTools`
    экспортируется. При restore каталог и статус проверки сбрасываются
    (`toolCatalog: []`, `isValid: null`), даже если архив их содержит: текст
    каталога из архива нельзя сверить с хэшем, поэтому allowlist снова
    становится ACTIVE только после «Проверить» при совпадении живого хэша.
  - `Agent.*Ids` не бэкапятся (`:698-699`).
- **i18n** в `src/messages/{en,ru,lv}`: в `agents.json` — `domainApps`, цели и
  предупреждение §7.3; в `integrations.json` — доступ ассистента и раздел MCP
  servers. Паритет проверяет `tests/unit/i18n/message-parity.test.ts`, базовый
  язык — `pnpm check:base-language`.
- **Skills.** `assertToolsExist` (`skills.ts:105-110`) принимает:
  1. `findTool`;
  2. имена `managementAgentTools` (заодно чинит пред-существующий отказ);
  3. `APP_TOOL_NAMES`;
  4. `<prefix>__…` с существующим в workspace `prefix`.
  
  Конкретный внешний инструмент не проверяется: allowlist меняется, а
  пересечение и так только сужает.
- **MOCK.** `buildAgentMockTurns` (`prompt.ts:138-157`) получает ветку по маркеру
  задачи `[mock:apps:<connectionId>:<tmdbId>]`: функции доступны только
  `agentName`, `toolNames` и `task`, поэтому id приходят из маркера. Ходы:
  `seerr_media_status` → `seerr_request_create` → отчёт. Без маркера работает
  ветка `toolNames[0]` с `{}`, и по инварианту §4.c интеграционный инструмент
  отказывает до запроса. Случайная запись в e2e невозможна.
- **e2e-стабы.** Стаб Seerr и in-process MCP-сервер слушают loopback. Это
  разрешено, пока `INTEGRATIONS_BLOCK_PRIVATE` выключен
  (`guarded-fetch.ts:44-50, 83`). Прецедента стаб-сервера в `e2e/` нет.

**Срезы** (`(сущ.)` — существующий тестовый файл, `(нов.)` — новый):

| # | Срез | Файлы | Критерии приёмки | Тесты |
| --- | --- | --- | --- | --- |
| 0 | Нормативные документы | `docs/prd.md`, `docs/architecture.md` §7I, `docs/test-plan.md` §17, `docs/design.md` | §2 закрыт; FR-AGT-004..006 и AC-AGT-009..014 приняты владельцем | ревью |
| F1 | Гейты 2 и 3 | `schema.prisma` (`AssistantAccess`, `AppConnection.agentAccess`, `Agent.appConnectionIds`); `src/lib/agents/scopes.ts`; `src/lib/validation/{app-connections,agents}.ts`; сервисы `app-connections`, `agents`; `app-connection-dialog.tsx`; `agent-detail-view.tsx`; backup; i18n | По умолчанию Off и пусто. `WRITE` отклоняется для app без write-инструментов. Чужой id цели → non-disclosing отказ. Архив без поля → NONE | unit: `tests/unit/validation/app-connections.test.ts` (сущ.), `tests/unit/validation/agents.test.ts` (сущ.), `tests/unit/agents/scopes.test.ts` (нов.; `apps:*` вне `MCP_SCOPES`). integration: `tests/integration/services/app-connections.test.ts` (сущ.), `agents.test.ts` (сущ.; ids, изоляция), `backup.test.ts` (сущ.; round-trip) |
| F2 | Снапшот + резолвер | `agent-runs.ts` (`createRun`, `loadRunState`, `getRunDetail`); `src/lib/agents/integrations/resolve.ts`; `runtime.ts` (вызов; `dispose` — в B2, в F2 резолвер возвращает `AgentToolBinding[]`); `skills.ts`; страница прогона | AC-AGT-009, AC-AGT-014. Отзыв после создания прогона убирает инструменты, расширения нет | unit: `tests/unit/agents/integration-toolset.test.ts` (нов.; матрица §5, порядок, `allowNames`, SCHEDULE). integration: `tests/integration/services/agent-runs.test.ts` (сущ.; снапшот, сужение при live-отзыве) |
| A0 | Исследование — **выполнено 2026-12-12** | раздел «Agent actions» (§9) с source-тегами в `docs/plans/widgets/prowlarr-seerr.md` | `search`, `POST request`, статус в `/movie/{id}`, код дубликата и auto-approve админ-ключа подтверждены источником или помечены, а §6 поправлен | без кода |
| A1 | Чтение | `src/lib/agents/integrations/apps/{seerr,servarr,qbittorrent}-tools.ts`, `catalog.ts` | Суженные ответы. Enum `connectionId` только из разрешённых. Кэш общий с виджетами | unit `tests/unit/agents/app-tools.test.ts` (нов.) на fetch-стабе по образцу `seerr.test.ts`: форма запроса, только GET, payload-scan, regex имён, чужой `connectionId` → ошибка без запроса |
| A2 | `seerr_request_create` | `apps/seerr-actions.ts`; `core/client.ts` (`invalidateConnectionCache`, отдельный коммит); write-обёртка (журнал, кэп, live-проверка, Activity); MOCK-ветка | AC-AGT-010, AC-AGT-011, AC-AGT-013 | unit `tests/unit/agents/app-write.test.ts` (нов.): movie «уже запрошен» → без POST; tv PARTIALLY_AVAILABLE → POST идёт; тот же `argsJson` → без вызова; 6-я запись → `WRITE_LIMIT_REACHED`; кэш сброшен, сессии и latch целы; 401 и `403 { status, error }` (middleware) → `AUTH_FAILED` и latch; `403 { message }` (права, квота, blocklist) → результат `refused` с текстом, latch **не** ставится; `202` (все сезоны уже есть) → `already_requested` без ошибки. integration `tests/integration/services/agent-app-actions.test.ts` (нов.): журнал по реальным `AgentRunStep` после `failRun(retryable)`, строка Activity. e2e `e2e/agents-apps.spec.ts` (нов.): соединение WRITE, агент с `apps:write`, чат с маркером → **два шага TOOL_CALL**, стаб получил ровно один POST |
| A3 | (условно) Radarr/Sonarr add | `apps/servarr-actions.ts`; `AppConnection.agentDefaults`; диалог (профили и папки по кнопке) | Без defaults инструмента нет. «Уже в библиотеке» = успех | как A2 |
| B0 | Клиент + сеть | `package.json` (выбор §4.h), `src/lib/net/mcp-fetch.ts`, `guarded-fetch.ts` (`signal`) | Выбор SDK задокументирован. Cross-origin → `MCP_PROTOCOL`. > 1 MiB → `MCP_TOO_LARGE`. Отмена работает | unit `tests/unit/net/mcp-fetch.test.ts` (нов.), контракт `tests/unit/agents/mcp-client-contract.test.ts` (нов.) против in-process сервера, повторяющего поведение DueNoted из §7.4 (только JSON, без сессии, без ping) |
| B1 | Регистрация серверов | `schema.prisma` (`McpServerConnection`, `Agent.mcpServerIds`); `src/lib/services/mcp-servers.ts`; `src/app/api/mcp-servers/**`; UI в `/settings/integrations`; credentials union; backup; i18n | Секрет не возвращается. Discovery по кнопке. Allowlist по умолчанию пуст. Изменённый хэш выключает инструмент | unit `tests/unit/agents/mcp-naming.test.ts` (нов.; 64, коллизии, `__`, хэш). integration `tests/integration/services/mcp-servers.test.ts` (нов.; изоляция, маска, rug-pull) + `backup.test.ts` (сущ.) |
| B2 | Внешние инструменты в прогоне | `src/lib/agents/integrations/mcp/{bindings,session,resolve}.ts`; `access.ts` (снапшот `mcp`); `apps/write.ts` (общий журнал/кэп по `toolScope`); `runtime.ts` (`dispose` в `finally`); `agent-runs.ts` (снапшот, DTO `mcp`); `prompt.ts` (`framing`). **Внешняя зависимость для POD-Studio:** HTTP-транспорт по §7.4 в его репозитории; DueNoted зависимостей не требует | AC-AGT-012. Одна сессия на сервер, закрытие в `finally`. Таймаут → `MCP_TIMEOUT`, повтор того же вызова → `uncertain_earlier_attempt` | unit `tests/unit/agents/mcp-bindings.test.ts` (нов.; конверт, журнал, общий кэп, классы сбоев), `prompt.test.ts`. integration `tests/integration/services/agent-mcp-tools.test.ts` (нов.; гейты снапшота, rug-pull, таймаут записи, Activity, `dispose`, кэп 64). e2e: расширение `agents-apps.spec.ts` in-process MCP-сервером |
| P3 | (фаза 3) Подтверждение в CHAT | `PendingAgentAction`, API, UI чата | вне v1 | — |

Порядок: 0 → F1 → F2 → (A0 → A1 → A2 [→ A3]) ∥ (B0 → B1 → B2).
Проверка каждого среза: `pnpm lint && pnpm typecheck && pnpm test:unit`; для
срезов с БД ещё `pnpm test:integration`; для A2 и B2 ещё `pnpm test:e2e`.

## 10. Вопросы оператору — решены

2026-12-12 оператор принял значение по умолчанию у каждого вопроса ниже. Вопрос 4
пересматривается по итогам среза A0.

1. **Публиковать ли `apps:*` на `/api/mcp` для внешних токенов?**
   По умолчанию: **нет**, agent-only (§4.b).
2. **Цели выбирать в агенте или брать «все соединения с включённым доступом»?**
   По умолчанию: **выбор в агенте**, пустой список — ни одной (§4.c).
3. **Разрешать ли записи в прогонах по расписанию?**
   По умолчанию: **нет**, SCHEDULE только читает (§4.e).
4. **Seerr-запрос под админ-ключом одобряется сразу (подтверждено A0).
   Устраивает ли это?**
   По умолчанию: **принять**, предупредить в UI. Пересмотреть по итогам A0.
   Итог A0 (`[PS]` §9.5): запрос создаётся `APPROVED` (ADMIN проходит проверку
   `AUTO_APPROVE` / `MANAGE_REQUESTS`), квота админа не ограничивает, передача в
   Radarr/Sonarr фоновая; вывод по умолчанию не меняется.
5. **Нужно ли прямое добавление в Radarr/Sonarr без Seerr (A3)?**
   По умолчанию: **нет**.
6. **Блокировать агента, у которого есть и чтение недоверенного контента, и
   внешняя запись, или только предупреждать?**
   По умолчанию: **предупреждать** (§7.3).
7. **Лимит записей на прогон?**
   По умолчанию: **5**, константа, не env.
8. **Нужно ли интерактивное подтверждение (фаза 3) до первого релиза
   маршрута B?**
   По умолчанию: **нет**, после B2 — если записи DueNoted понадобятся в чате.

(Решено, не вопрос: POD-Studio — вариант (a), §7.4.)
