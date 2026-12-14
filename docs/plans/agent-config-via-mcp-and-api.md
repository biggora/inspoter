# Конфигурация ассистента через MCP и `/api/v1`: агенты, MCP-серверы, подключения приложений

Статус: ПЛАН v1.4; срезы C0, C1 и C2 выполнены 2026-12-14; C3 и C4 условные и не построены. C0 (нормативные документы): FR-AGT-007, AC-AGT-015..021, D-26 в PRD v3.26 и правки architecture, test-plan, design; ссылка на §5.c в `agent-app-integrations-and-mcp-client.md` (§7.1) внесена; коммит `188ee87`. C1 (чтение, `agents:read`): `b1e1160`, `88ae9fc`, `66b5198`, `e86fc99`, `fbba29a`, `ae27201`. C2 (запись, `agents:write`, флаг проверки): `e332f52` (колонки флага, правила делегирования), `7617642`, `63fd83f` (создание и правка токеном), `565bd27` (слияние `origin/main`), `d805b34` (проверка правок оператором), `081e643` (интерфейс), `5cee3dd` (правки по обзору безопасности SEC-C2). Два отличия от текста плана, внесённые в PRD (AC-AGT-019) и architecture §6.6: (а) запрос с bearer-токеном без сессии на `POST /api/agents/{id}/token-review` получает `307` на `/login`, а не `401`, потому что так отвечает общий прокси, и ничего не записывается; (б) `PATCH /api/agents/{id}` панели принимает необязательное `baseTokenPromptEditAt`: пропущенное значение пометку не снимает, несовпадение даёт `409` и ничего не записывает. Дата: 2026-12-14. Базовый коммит: `main`
1b12c41 (v0.8.0). Оператор принял все значения по умолчанию из §12 (OQ-CFG-1..7 = (а), 2026-12-14). Каждый
срез ждёт только свои вопросы (§8). v1.1 добавила §7 (документация), v1.2
ответила на CH-PLAN-001..014, v1.3 — на второй цикл (CH-PLAN-002, 015-020),
v1.4 — на третий (CH-PLAN-021..025).

Область: внешний клиент с API-токеном (`WebhookToken.scopes`) — Claude Code,
Cursor, скрипт — читает и меняет конфигурацию in-app агентов, а внешние
MCP-серверы и подключения приложений только читает. Поверхности:
собственный MCP-сервер Inspoter (`POST /api/mcp`) и REST-семейство
`/api/v1/**`.

`path:line` — ссылка на рабочее дерево на коммите 1b12c41. **UNVERIFIED** —
утверждение не подтверждено кодом. «По ревьюеру» — ссылка из CH-PLAN, которую
план не перепроверял. `[AAI]` — `docs/plans/agent-app-integrations-and-mcp-client.md`,
откуда унаследованы формат и решения. UC-ID: N/A, потому что
`docs/use-cases.md` нет. `OQ-CFG-n` — локальные номера этого плана, не OQ-ID
PRD (PRD использует OQ-1..9, `prd.md:1147-1157`; тот же приём —
`prd.md:1159`).

## Изменения

**v1.2** (CH-PLAN-001..014, все приняты):

| CH | Что сделано |
| --- | --- |
| 001 | `isActive` можно только выключить, `reportOnCompletion` недоступен |
| 002 | След токена; в v1.3 переделан |
| 003 | Явный allowlist схем (проверено: `zod@4.6.7`, `v4/core/util.cjs:513`) |
| 004 | Чтение только через select |
| 005 | Сравнение с origin отклонено (`env.ts:19`, `settings/webhooks/page.tsx:14`); вместо него барьер 3 |
| 006 | §1 прямо говорит, что серверы и подключения через токен только читаются |
| 007 | Введены OQ-CFG; старые Q1→6, Q2→3, Q3→2, Q4→1, Q5→5 |
| 008 | `logWarn` на отказ |
| 009 | Лимит на токен |
| 010 | Сырые строки scope-ов |
| 011 | `TOKEN_ONLY_SCOPES` вне `MCP_SCOPES` |
| 012 | Пути 65/65; `inspoter.mjs` без правок |
| 013 | write требует read |
| 014 | Повтор при `AGENT_CHANGED` |

**v1.3** (второй цикл; всё проверено по коду, отклонённых пунктов нет):

| CH | Что изменилось |
| --- | --- |
| 002a | Подтверждено: `agent-dialog.tsx:134-145` всегда шлёт полный payload с `instructions`. Поэтому `changedFields` сервер считает сам, сравнивая со строкой в БД. `tokenPromptEditPending` снимают только реально изменённые оператором инструкции или «Mark reviewed» (строки en/ru/lv). Тест — с реальным payload диалога (§5.f) |
| 002b | Флаг хранится в `Agent` (аддитивная миграция C2), а не выводится из Activity: журнал теряет строки (`activity.ts:439`). Сервер требует `acknowledgeTokenEdit: true` по образцу `acknowledgeScopeDowngrade` (`agent-conversations.ts:324-329`), иначе 409 `AGENT_TOKEN_EDIT_UNREVIEWED` |
| 002c | Тот же ack нужен, чтобы создать или включить расписание (`schedule-dialog.tsx:146-161`, `agent-schedules.ts:77-87, 112`) и снять паузу (`agent-dialog.tsx:142`) |
| 002d | Правило 6: пока флаг стоит, расширение scope-ов любым токеном даёт 409. Добавлено `AgentView.tokenPromptEdit = { tokenId, at, pending }` |
| 016 | `hasActiveSchedule` — хотя бы один `AgentSchedule.isActive = true`, независимо от `Agent.isActive` (`agent-schedules.ts:203-204`). Совет «сначала на паузу» удалён из OQ-CFG-4. `maxSteps`, `maxTokens`, `timeoutSeconds` входят в правило 4 как автономный LLM-бюджет (§5.g) |
| 015a | Новый OQ-CFG-7, `Confirm before: C1`. По умолчанию запрещён только секрет, который сейчас является токеном Inspoter с `agents:*`. Бывшая ветка §11 стала умолчанием и удалена |
| 015b | Update проверяет только новый секрет. Сохранённый проверяется при снапшоте во всех вариантах, потому что restore вставляет строки напрямую (`backup.ts:2838`) |
| 015c | Поиск глобальный (`auth.ts:32`); пин-тест: токен workspace B в workspace A |
| 015d | Префикс `x-inspoter-` зарезервирован (`validation/mcp-servers.ts:22-38`); маркер ставится после заголовка авторизации и проверяется по наличию |
| 015e | AC-AGT-015 сужен до прямой петли. Сторонний прокси или мост — остаточный риск (§11); на `/api/v1` маркера нет |
| 017 | `TokenOnlyToolDefinition`/`defineTokenOnlyTool` (`tool.ts:32-52`); `requireApiToken(…, TokenScope)` (`token-auth.ts:51`); оба файла — в C1 |
| 018 | `readSecret` приватен (`app-connections.ts:150`); тесты мокают `decrypt` из `@/lib/crypto/credentials` (`:8-13`) |
| 019 | Ротация создаёт новую строку без ссылки на прежнюю (`webhookTokens.ts:170-178`). Принято: при ротации лимит и список агентов токена сбрасываются, это задокументировано (§5.b) |
| 020 | `scopeArraySchema` с тем же `.max` и refine дубликатов (`validation/agents.ts:57-62`) |

**v1.4** (третий цикл, CH-PLAN-021..025; все приняты, утверждения проверены
по коду):

| CH | Что изменилось |
| --- | --- |
| 021 | Ack и «Mark reviewed» несут `expectedTokenPromptEditAt` — дату правки, которую показал UI. Сервер ставит её в `where` блокировки §5.b. Если токен переписал инструкции после загрузки страницы — 409 `AGENT_TOKEN_EDIT_UNREVIEWED`, ничего не меняется, UI перезагружается (§5.f, AC-AGT-019). Интеграционные тесты на ack и на просмотр (C2) |
| 022 | Подтверждено: `createSchedule` читает агента и создаёт строку вне транзакции (`agent-schedules.ts:83-109`), `updateSchedule` пишет на `:140`. Создание и включение расписания и cookie `updateAgent` открывают `db.$transaction` блокировкой `agent.updateMany` по `id`, `workspaceId` и прочитанным значениям флага со сдвигом `updatedAt`; `count === 0` → 409. Неверное «расписание правило 4 не поймает» заменено (§5.b). Тест гонки в обе стороны (C2) |
| 023 | Подтверждено: `isActive` расписания необязателен (`validation/agents.ts:244`) и по умолчанию `true` (`schema.prisma:2348`). Ack требуется при `input.isActive !== false`; тест с опущенным полем (§5.f, C2) |
| 024.1 | Подтверждено: `api/mcp/route.ts:59-66` не передаёт запрос в `buildMcpServer`. Маркер читает маршрут и передаёт `loopback`. Не `authenticateApiToken`: её вызывает и `/api/v1` (`token-auth.ts:53`). Маршрут добавлен в файлы C1 и в зону backend-dev (§5.a, §8) |
| 024.2 | Подтверждено: `McpToolContext.scopes` — `readonly McpScope[]` (`tool.ts:15-17`). Token-only инструменты получают новый `TokenToolContext` со `scopes: readonly TokenScope[]`; агентский контекст не меняется (§5.a, §10) |
| 024.3 | Маршрут просмотра аутентифицируется через `requireAuthWithWorkspaceHeader` (`dal.ts:227`), как `api/agents/[id]/route.ts:14, 29, 63`; тест: bearer без сессии → 401 (§5.f, C2) |
| 024.4 | В 400-кейсы токен-схем добавлены `acknowledgeTokenEdit`, `expectedTokenPromptEditAt` и три колонки флага (§5.b) |
| 025 | Баннер непросмотренной правки в `chats-view.tsx` — для нового чата и открытой беседы, в том числе после смены агента. Данные — `AgentSummary` из `listAgents`, который страницы чатов уже передают (`chats/page.tsx:20`, `chats/[id]/page.tsx:18`); строки en/ru/lv; тест `ui/chats-view.test.tsx` (§5.f, §7.2, C2) |

## 1. Цель и сценарий

**Вопрос оператора:** «Мы добавили возможность подключения MCP серверов и
конфигурацию агентов через MCP и API?» Ответ — нет. Сейчас всё
настраивается только в UI через cookie-маршруты
(`src/app/api/agents/route.ts:23-50`, `src/app/api/mcp-servers/route.ts:23-53`,
`src/lib/auth/dal.ts:227-252`). Оператор попросил план и обновление
документации вместе с кодом (§7).

**Чего план не даёт.** При умолчаниях §12 подключить, изменить или удалить
MCP-сервер или подключение через токен **нельзя** — их можно только читать
(§5.c, §5.d). Буквальная половина запроса («подключение MCP-серверов через
API») не выполняется. Каждая такая запись несёт секрет или открывает доступ к
LAN, а это запрещает PRD (`prd.md:1053, 1086-1088`). Изменить это могут
только ответы на OQ-CFG-2 или OQ-CFG-6.

**Цель.** Оператор или ИИ-клиент с токеном:

1. читает агентов, MCP-серверы (каталог, allowlist) и подключения своего
   workspace — без секретов, масок, адресов и логинов;
2. создаёт и меняет агента: имя, описание, инструкции, потолки, scope-ы
   данных в пределах своих прав (§5.b), паузу;
3. оставляет след каждой записи в журнале и флаг непросмотренной правки на
   агенте. Перед автономным или расширенным запуском такого текста нужно
   подтверждение оператора (§5.f);
4. находит каждую возможность в документации (§7).

**Не цель v1** (§5.g): гранты LAN-класса, секреты, снятие паузы, прогоны,
чаты, навыки, расписания, удаление агента, WebMCP.

## 2. Допущения

1. «Через MCP и API» — это обе токен-поверхности (`architecture.md:553`).
   WebMCP работает под сессией браузера (`:1519`) и в план не входит.
2. Токен — не оператор и не член workspace (`architecture.md:559`).
   Действуют D-25 и §10 (`prd.md:1053, 1086-1088`).
3. Токены выдают ИИ-клиентам, поэтому любой вызов могла сделать модель под
   инъекцией.
4. Без документации срез не проходит гейт DoD (§8).

## 3. Конфликт с нормативными документами (блокер, решается срезом C0)

| Документ (владелец) | Место | Текущая норма | Что меняет план |
| --- | --- | --- | --- |
| `docs/prd.md` (requirements) | L1053 D-25(1); L1088 §10 | `apps:*` только для агента; «a leaked token must not gain LAN-app administration» | При OQ-CFG-6 (а) конфликта нет; в §10 нужна строка «настройка этих гейтов токеном — вне области». (б)/(в) требуют поправить D-25 |
| `docs/prd.md` | L1086 §10; L810-814 FR-AGT-002 | Учётные данные почты не идут через токен ни по одной поверхности | Прецедент §5.d; строка в §10. OQ-CFG-2 (б) требует поправки |
| `docs/prd.md` | L176-177 AC-MGT-005 | Публичные поверхности не публикуют management-мутации | Агент брифов (`executive-briefs.ts:200-208`) токену недоступен (§5.b) |
| `docs/prd.md` | L803-806 AC-AGT-001..004 | 401/403, изоляция, паритет, атрибуция | Действуют для новых операций; AC-AGT-004 распространяется на MCP |
| `docs/prd.md` | L819-822 AC-AGT-008 | Инвентарь путей | +5 путей, AC-AGT-021 |
| `docs/prd.md` | L824-846 | FR-AGT-004..006 «PLANNED» | Старый пробел (**UNVERIFIED** по `docs/progress.md`) |
| `docs/architecture.md` (architect) | L567; L1586-1590; L1769-1772; L1819-1825; L553 | MCP не журналируется; агент — подмножество MCP scopes; список недостижимого; «tool widens `/api/mcp` only»; 121/71 | Журнал конфигурации; абзац о `TOKEN_SCOPES`; в список недостижимого — конфигурация, прямая петля, флаг; token-only инструменты — зеркало `apps:*`; счётчики |
| `prisma/schema.prisma` | Agent L2245-2282 | `instructions` — «Trusted input» | Три колонки флага, комментарий об инструкциях от токена (C2) |
| `docs/test-plan.md`, `docs/design.md` (tester, designer) | —; L200-202 | Секции нет; `/settings/webhooks` | Новая секция; группа scope-ов, флаг, подтверждения |
| `docs/plan.md` (planner) | — | Q-15 v1.7 | Срезы ведутся здесь, как в `[AAI]` §9 |
| `help-articles.ts` | L96-99 | «no management API» | Исправляется в C1 |

**FR-AGT-007 (предл.) Конфигурация ассистента через API-токен.** Номера
присваивает владелец PRD.

- **AC-AGT-015** (только токен):
  - `agents:*` вне `MCP_SCOPES` и `AGENT_SCOPES`: в агенте их не сохранить
    (400), снапшот их отбрасывает;
  - в toolset прогона нет инструментов конфигурации, в том числе через
    **прямую** петлю: внешний MCP-сервер этого Inspoter с токеном Inspoter в
    роли секрета.
- **AC-AGT-016** (чтение без секретов): ровно ключи §5.d; путь чтения не
  вызывает `decrypt`; на чужой id — 404.
- **AC-AGT-017** (потолок): запись проходит только по правилам 1-6 §5.b,
  иначе отказ без изменений. Проверка атомарна с записью.
- **AC-AGT-018** (недостижимо):
  - токен не выставляет `apps:*`, `management:*`, цели, `agentAccess`,
    `enabledTools`, `allowInsecureTls`, `reportOnCompletion`, `isActive: true`;
  - не меняет адрес и секрет, не удаляет, не делает исходящих вызовов;
  - всё это закреплено пинами по именам.
- **AC-AGT-019** (журнал и просмотр):
  - запись даёт строку Activity без текста инструкций;
  - правка промпта ставит `tokenPromptEditPending`;
  - пока флаг стоит, расширение scope-ов и целей, снятие паузы, создание
    расписания (в том числе без поля `isActive`) или его включение требуют
    `acknowledgeTokenEdit`;
  - ack и «Mark reviewed» несут `expectedTokenPromptEditAt`; если токен
    переписал инструкции после загрузки страницы — 409 без изменений;
  - проверка флага и операторская запись атомарны относительно записи
    токена (§5.b);
  - баннер виден на карточке агента и в чате;
  - отказ пишет Logs, но не Activity.
- **AC-AGT-020** (снапшот): ранний прогон исполняется со своим снапшотом.
  `reportOnCompletion` читается вживую (`agent-runs.ts:811, 816`), поэтому
  токену недоступен.
- **AC-AGT-021** (документировано):
  - каждый инструмент, token-scope и путь есть в README, skill и OpenAPI;
  - справка — на en/ru/lv;
  - тест падает на недокументированном.

## 4. Текущее состояние (проверено по коду)

| Тема | Факт |
| --- | --- |
| Scope-ы токена | 20 `MCP_SCOPES` (`mcp/scopes.ts:6-49`), неизвестное отбрасывается (`:53-63`). Используются в `validation/webhookTokens.ts:10`, `auth.ts:37`, `services/webhookTokens.ts:88`, `requireApiToken(…, scope: McpScope)` (`token-auth.ts:51`), `webhook-tokens-view.tsx:52, 81` |
| Аутентификация | `webhookToken.findUnique({ tokenHash })` без фильтра по workspace (`auth.ts:27-38`). `authenticateApiToken` вызывают и `/api/mcp` (`api/mcp/route.ts:37`), и `/api/v1` (`token-auth.ts:53`) |
| Ротация | Новая строка без ссылки на прежнюю (`services/webhookTokens.ts:150-181`) |
| Каталог | `ALL_TOOLS`/`selectTools` (`mcp/server.ts:26-64`); `scope: McpScope` (`tool.ts:32-52`); `McpToolContext.scopes: readonly McpScope[]` (`tool.ts:15-17`); `/api/mcp` передаёт в `buildMcpServer` только поля токена, без запроса (`api/mcp/route.ts:59-66`); в `EXPECTED_ERRORS` (`mcp/errors.ts:104-158`) нет not-found для агента и сервера |
| `/api/v1` | 401 → 403 → 429 (`token-auth.ts:49-84`); образец — `api/v1/services/**`; 6 + 65 = 71 путь (`check-public-openapi.mjs:115-187`), 65 файлов маршрутов v1 |
| Агентские scope-ы | `AGENT_SCOPES = [...MCP_SCOPES, ...AGENT_ONLY_SCOPES]` (`agents/scopes.ts:9-23`) — **новый член `MCP_SCOPES` сразу становится агентским**. `scopesSchema`: `.max` и refine дубликатов (`validation/agents.ts:57-62`) |
| Toolset, промпт | `selectTools(toMcpScopes(...))` (`agents/tools.ts:66-95`) плюс внешние MCP из снапшота с расшифровкой (`agent-runs.ts:220-257`). Промпт — `You are "${agentName}"` и инструкции (`agents/prompt.ts:29-45`) |
| Исходящий MCP | `headers.set(authName, authValue)` после SDK-заголовков (`net/mcp-fetch.ts:235-236`); только свой origin (`:228-233`); `INTEGRATIONS_BLOCK_PRIVATE` по умолчанию `"false"` (`env.ts:159-161`); `RESERVED_HEADERS` (`validation/mcp-servers.ts:22-38`) |
| Сервис агентов | DTO `agents.ts:93-116`; `systemKey` не выбирается (`:118-148`); `updateAgent` пишет без чтения и без `updatedAt` (`:322-374`), цели (`appConnectionIds`, `mcpServerIds`) меняются только им (`:346-350`); `AGENT_LIMIT = 100` (`:21`); `agentUpdateSchema` — `.strict().refine` (`validation/agents.ts:115-132`) |
| UI агента | Полный payload с `instructions` и `isActive` (`agent-dialog.tsx:134-145`); `saveScopes` (`agent-detail-view.tsx:100-118`); `isActive` расписания (`schedule-dialog.tsx:146-161`). Чат получает `AgentSummary[]` из `listAgents` (`chats-view.tsx:42, 62`; `agents/page.tsx:17`, `chats/page.tsx:20`, `chats/[id]/page.tsx:18`), агент выбирается на `:106`, беседа переназначается на `:165-168`, namespace `agents` (`:101`) |
| Расписания, прогон | `createSchedule` читает агента (`agent-schedules.ts:83-87`) и создаёт строку (`:93-109`) вне транзакции; `isActive` необязателен (`validation/agents.ts:244`), по умолчанию `true` (`schema.prisma:2348`); `updateSchedule` читает и пишет без транзакции (`:118-140`); расписания фильтруются только по `AgentSchedule.isActive` (`:203-204`); неактивного агента отсекает `createRun` (`agent-runs.ts:313-314`); `reportOnCompletion` читается вживую (`:794-837`); `touchAgentLastRun` двигает `updatedAt` (`:841-854`); история чата не фильтруется (`chat-context.ts:65-177`) |
| Ack-прецедент | `acknowledgeScopeDowngrade` (`agent-conversations.ts:324-329`) |
| Activity, Logs | `recordActivity` асинхронный и глотает ошибки (`activity.ts:413-439`); индекс по `operatorId` (`schema.prisma:1122-1140`); `logError`/`logInfo` (`logs.ts:72-104`); `level` — `info\|warn\|error` (`schema.prisma:1147`) |
| Серверы, подключения | Строки читаются целиком (`mcp-servers.ts:277-294`); summary с `url`, `maskedHint`, кодом в `lastError` (`:101-125`); `list` → приватный `readSecret` → `decrypt` (`app-connections.ts:8-13, 150-155, 200-238`); `listOptions` select-only (`mcp-servers.ts:297-305`, `app-connections.ts:241-249`). Restore вставляет серверы через `createMany` (`backup.ts:2838`); агентов в бэкапе нет |
| UI токена | `SCOPE_GROUPS` не экспортирован (`mcp-scope-fields.tsx:18-107`); тест считает по `MCP_SCOPES.length` (`:17`); диалоги прав и отзыва (`webhook-tokens-view.tsx:84-92, 168-197`) |
| Тесты-перечни | `mcp/scopes.test.ts:48-50, 85-104, 110-135`; `mcp/server.test.ts:20`; `api/mcp.test.ts:297-316`; `mcp/catalog.test.ts:14-26, 55-63`; `agents/scopes.test.ts:12-25`; `ui/help-webhook-docs.test.ts:67-75, 89-113, 138-147`. Тестов «каталог ↔ README» и «маршрут ↔ спека» нет |

## 5. Решения

**5.a Самоэскалация: три барьера.**

1. **Scope-ы.** В `mcp/scopes.ts` появляются:
   - `TOKEN_ONLY_SCOPES = ["agents:read", "agents:write"]` — **вне**
     `MCP_SCOPES`;
   - `TOKEN_SCOPES = [...MCP_SCOPES, ...TOKEN_ONLY_SCOPES]`;
   - типы `TokenOnlyScope`/`TokenScope` и функция `parseTokenScopes`.

   На них переходят только места токена из §4. `AGENT_SCOPES` и `toMcpScopes`
   не меняются, поэтому по умолчанию доступ закрыт.
2. **Инструменты.** `TOKEN_ONLY_TOOLS` (`mcp/tools/agent-config.ts`) создаются
   через `defineTokenOnlyTool` с типом `TokenOnlyToolDefinition`
   (`scope: TokenOnlyScope`). Typecheck не пустит их в
   `ALL_TOOLS: McpToolDefinition[]`. `buildMcpServer` регистрирует
   `selectTools(mcpScopes) + selectTokenOnlyTools(scopes, { loopback })`, а
   агент, `findTool` и навыки видят только `ALL_TOOLS`.
   - **Контекст.** `McpToolContext.scopes` остаётся `readonly McpScope[]`
     (`tool.ts:15-17`), поэтому путь агента не меняется. Обработчики
     token-only инструментов получают новый `TokenToolContext` — те же поля,
     но `scopes: readonly TokenScope[]`; правило 5 §5.b читает `agents:read`
     оттуда. `buildMcpServer` принимает `TokenScope[]`, а в `selectTools` и
     `McpToolContext` передаёт только члены `MCP_SCOPES` (`mcpScopes`).
3. **Прямая самопетля** — внешний MCP-сервер, у которого секрет — токен
   Inspoter.
   - **Поиск.** `findApiTokenBySecret(secret)` (`services/webhookTokens.ts`)
     снимает `Bearer `, считает sha256 и ищет глобально, как `auth.ts:32`.
   - **Что опасно.** По OQ-CFG-7 (а) — неотозванный токен, который
     **сейчас** держит `agents:*`.
   - **Create и update с новым секретом** отвечают 400
     `MCP_TOKEN_IS_INSPOTER_TOKEN`. Update без нового секрета не
     проверяется.
   - **Снапшот.** `snapshotMcpServers` при каждом прогоне проверяет
     расшифрованный сохранённый секрет. При совпадении сервер выпадает из
     снапшота, пишется `logWarn`. Это ловит restore (`backup.ts:2838`),
     старые строки и `agents:*`, выданные позже.
   - **Маркер.** `mcpFetch` ставит `x-inspoter-mcp-client` **после**
     заголовка авторизации (`mcp-fetch.ts:236`). Запрос в `buildMcpServer`
     сейчас не попадает (`api/mcp/route.ts:59-66`), поэтому маршрут сам
     читает `request.headers.has("x-inspoter-mcp-client")` и передаёт
     `loopback`; при `loopback` `selectTokenOnlyTools` возвращает `[]`.
     Маркер читается не в `authenticateApiToken` (`mcp/auth.ts:20-22`): её
     вызывает и `/api/v1` (`token-auth.ts:53`), а там маркер не действует.
     `isValidMcpHeaderName` отвергает имена с префиксом `x-inspoter-`.

```ts
// Bearer-only. These configure the assistant itself, so an agent holding one
// could widen its own or a sibling's grants after a prompt injection. They are
// not MCP_SCOPES (which AGENT_SCOPES spreads), and their tools never enter
// ALL_TOOLS, the catalogue an agent run selects from.
```

**Тесты.**

- `agents/scopes.test.ts`: token-only scope-а нет в `AGENT_SCOPES`; парсер
  его отбрасывает; схема даёт 400; в toolset его нет.
- `mcp/scopes.test.ts`:
  - `TOKEN_ONLY_SCOPES ∩ MCP_SCOPES = ∅`;
  - точный отсортированный список имён `selectTokenOnlyTools(TOKEN_SCOPES)`:
    пять в C1, семь в C2, по образцу `:85-104`;
  - ни одно из этих имён не входит в `ALL_TOOLS`.

**5.b Confused deputy: потолок делегирования.**

Агент исполняет инструкции со своими scope-ами. Если токен без `mail:write`
правит инструкции агента с `mail:write`, он фактически получает `mail:write`.

**Правила.** Пусть `D = scope-ы токена ∩ MCP_SCOPES`. Запись разрешена, только
если выполнено всё:

1. при update каждая **сырая** строка `Agent.scopes` входит в `D`;
   неизвестное значение — отказ, а не отбрасывание;
2. итоговые scope-ы ⊆ `D`;
3. у агента нет `systemKey`;
4. при OQ-CFG-4 (а) и `hasActiveSchedule` меняются только `description` и
   `isActive: false`, иначе 409 `AGENT_SCHEDULED`:
   - `hasActiveSchedule` — любой `AgentSchedule.isActive = true`
     **независимо** от `Agent.isActive`. Иначе цепочка «пауза → правка →
     снятие паузы» запустит текст токена (`agent-schedules.ts:203-204`);
   - закрыты промпт (`name`, `instructions`; `prompt.ts:45`), `scopes` и
     автономный бюджет (`maxSteps`, `maxTokens`, `timeoutSeconds`; §5.g);
5. у токена есть `agents:read`, иначе 403;
6. пока стоит `tokenPromptEditPending` (§5.f), **любой** токен получает 409
   `AGENT_TOKEN_EDIT_UNREVIEWED` на расширение scope-ов. Иначе токен A
   подкладывает текст, а токен B с бо́льшими правами даёт ему ход.

`getAgentGuard(workspaceId, id)` в `agents.ts` возвращает
`{ scopes: string[], systemKey, updatedAt, hasActiveSchedule, name,
instructions, tokenPromptEditPending }`.

**Токен-схемы** (`validation/agents.ts`) задаются явным allowlist, без
`.omit`. `scopesSchema` становится фабрикой `scopeArraySchema(values)` с тем
же `.max` и refine дубликатов:

```ts
// Keys a token may write. Spelt out, not derived from agentUpdateSchema, so a
// field added to the dashboard schema never reaches a token by default.
export const agentTokenUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema.optional(),
    instructions: instructionsSchema.optional(),
    scopes: scopeArraySchema(MCP_SCOPES).optional(),
    maxSteps: maxStepsSchema.optional(),
    maxTokens: maxTokensSchema.optional(),
    timeoutSeconds: timeoutSecondsSchema.optional(),
    isActive: z.literal(false).optional(), // pausing only: resuming restarts
  })                                        // the operator's schedules
  .strict()
  .refine((input) => Object.keys(input).length > 0, {
    error: () => M.updateFieldsRequired,
  });
```

- `agentTokenCreateSchema` — те же ключи без `isActive`; `name` и
  `instructions` в нём обязательны.
- Нигде нет целей, `isActive: true` и `reportOnCompletion` (флаг вживую шлёт
  итоги, `agent-runs.ts:811-816`).
- Поля переносятся поимённо. При OQ-CFG-3 (б) `scopes` удаляется.

**Следствия:**

- агента с `apps:*` или `management:*` токен только читает;
- «непокрытого» агента сужают только в UI;
- отказ — 403 `AGENT_EXCEEDS_TOKEN` со списком недостающих scope-ов.

**Атомарность и повтор.**

- Токен-путь пишет через `updateMany({ where: { id, workspaceId, updatedAt } })`.
  При `count === 0` — 409 `AGENT_CHANGED`, как в `app-connections.ts:340-376`.
- Прогон тоже двигает `updatedAt` (`agent-runs.ts:841-854`). Поэтому обёртка
  один раз перечитывает guard, заново проверяет правила 1-6 и пишет. Второй
  409 уходит клиенту; код документирован как повторяемый.
- **Блокировка строки агента на операторской стороне.** Действия, которые
  решают по флагу, — cookie `updateAgent`, `createSchedule` при
  `input.isActive !== false` и `updateSchedule` false → true
  (`agent-schedules.ts:83-109, 140`), — выполняются в `db.$transaction`.
  Первая инструкция в ней:
  `agent.updateMany({ where: { id, workspaceId, tokenPromptEditPending,
  tokenPromptEditAt }, data: { updatedAt: now } })`. Значения флага в
  `where` — те, по которым принято решение: при ack — присланные (§5.f),
  иначе — прочитанные до транзакции. Блокировка ставится всегда, даже при
  снятом флаге: гонка начинается именно с этого состояния.
- `count === 0` — 409 `AGENT_TOKEN_EDIT_UNREVIEWED` (если агента уже нет —
  404); ничего не пишется, UI перезагружает данные. Сервер не повторяет.
- Почему это закрывает гонку. Запись токена, закоммиченная до блокировки,
  меняет флаг или его дату, и `where` оператора не совпадает. Запись
  токена, начатая после блокировки, ждёт коммита; в Postgres при READ
  COMMITTED ожидающий `UPDATE` перепроверяет `where` на новой версии
  строки, видит другой `updatedAt` и получает `AGENT_CHANGED`. Её повтор
  перечитывает guard, видит активное расписание и при OQ-CFG-4 (а)
  отвечает `AGENT_SCHEDULED`. Утверждение v1.3 «расписание, созданное между
  чтением и записью, правило 4 не поймает» было неверным и заменено.
- Побочный эффект: создание или включение расписания сдвигает `updatedAt`
  агента. Принято.

**Лимит на токен.**

- Перед `createAgent` считаются ещё существующие агенты из Activity
  `{ operatorId: tokenId, entityType: "agent", action: "create" }`. От 20 и
  выше — 409 `TOKEN_AGENT_LIMIT_REACHED`; удаление в UI освобождает место.
- Лимит best-effort: журнал теряет строки, параллельные create могут его
  превысить. Жёсткий предел — `AGENT_LIMIT`.
- Ротация даёт новый id, и лимит со списком сбрасываются. Это принято:
  ротирует оператор в UI, сам токен этого не может. Справка об этом говорит.

**История чата** не гейтится (`chat-context.ts:65-177`): инструкции токена
могут переложить прошлые реплики в write-scope из `D`. Меры — журнал, флаг,
ack и OQ-CFG-4.

**Где живёт.**

- Предикат `checkTokenDelegation` — в `agents/delegation.ts`.
- Обёртка `services/agent-config-token.ts` (`createAgentAsToken`,
  `updateAgentAsToken`): guard → предикат → лимит → запись →
  `await recordActivity`; при отказе — `logWarn`.
- MCP и REST вызывают только обёртку (AC-AGT-003).

**Тесты.**

`delegation.test.ts`:

- проходят: create в пределах прав; сужение при флаге;
- отказ:
  - `mail:write` сверх прав;
  - правка инструкций агента с `mail:write`;
  - агент с `apps:read` или `management:*`;
  - `"future:x"` в сырых scope-ах;
  - `systemKey`;
  - нет `agents:read`;
  - флаг плюс расширение → `AGENT_TOKEN_EDIT_UNREVIEWED`;
- агент на паузе с активным расписанием: `instructions`, `name`, `maxTokens`
  → `AGENT_SCHEDULED`, а `description` и пауза проходят.

`validation/agents.test.ts`: точный набор ключей токен-схем; 400 на
`isActive: true`, `reportOnCompletion`, цели, `agents:read`, дубликат и
список длиннее `MCP_SCOPES`, а также на `acknowledgeTokenEdit`,
`expectedTokenPromptEditAt`, `tokenPromptEditAt`, `tokenPromptEditTokenId` и
`tokenPromptEditPending`. В схемах дашборда `acknowledgeTokenEdit: true` без
`expectedTokenPromptEditAt` → 400.

**5.c Гранты — отдельный класс.**

| Грант | Что открывает | Кто может держать сам |
| --- | --- | --- |
| `Agent.scopes` данных | инструменты Inspoter | токен — тот же scope |
| `apps:*`, `appConnectionIds`, `mcpServerIds` | LAN-приложения, внешние MCP | только агент (D-25) |
| `agentAccess`, `enabledTools`, `allowInsecureTls` | гейт 2 для всех агентов, ослабление TLS | никто (UI) |

Гранты LAN-класса дают, например, админ-ключ Seerr каждому агенту
workspace. Токен сам их держать не может, поэтому потолка у них нет. Утёкший
токен с таким грантом — это «LAN-app administration», которую запрещает D-25.
Варианты — OQ-CFG-6; по умолчанию только UI, C3 не делается.

**5.d Секреты и DTO чтения.**

Через токен недоступны:

- create сервера и подключения;
- update с `token`, `apiKey`, `password`, `proxyPassword`, `proxyToken`;
- смена `url`/`baseUrl` — она перенацеливает секрет (`mcp-servers.ts:408-414`);
- `allowInsecureTls`, refresh и test.

Прецедент — FR-AGT-002 на обеих поверхностях (`prd.md:810, 1086`). Варианты
— OQ-CFG-2.

**Чтение без расшифровки.**

- `mcp-servers.ts`: новые select-only функции `listTokenViews` и
  `getTokenView` — без колонок секрета и `url`.
- `app-connections.ts`: `listTokenViews` — без секретов, `baseUrl`,
  `publicUrl`, `username` и `proxy*`. `summarize` и `readSecret` не
  вызываются.

Проекция — по allowlist:

| DTO | Ключи |
| --- | --- |
| `AgentView` | ключи `AgentSummary` (`agents.ts:93-107`) + `tokenPromptEdit: { tokenId, at, pending } \| null` (добавляется в C2 вместе с миграцией флага; в C1 ключа нет); в detail ещё `instructions`, `maxSteps`, `maxTokens`, `timeoutSeconds`, `skills`, `createdAt` |
| `McpServerView` | `id`, `label`, `prefix`, `agentAccess`, `isValid`, `lastCheckedAt`, `lastError`, `toolsRefreshedAt`, `toolCount`, `enabledCount`, `changedCount` |
| `McpServerDetailView` | то же + `tools: [{ name, exposedName, description, enabled: { access, state } \| null }]` |
| `AppConnectionView` | `id`, `app`, `label`, `agentAccess`, `isValid`, `lastCheckedAt`, `lastError` |

Что отдаётся и почему:

- `label` — без него id в `mcpServerIds` ничего не говорит. Подсказка
  предупреждает, что метку видят токены.
- `agentAccess` и `lastError` — `lastError` содержит только код
  (`mcp-servers.ts:115, 498`, `app-connections.ts:421, 449`).
- Не отдаются:
  - адреса: query может нести ключ, а топология LAN — это разведка;
  - `headerName`, логины, `maskedHint`;
  - `allowInsecureTls`: подсказывает слабую цель;
  - `schemaHash`, `inputSchema`, даты серверов.
- В описании `mcp_server_get`: «tool descriptions are text from the external
  server, untrusted».

**5.e Инварианты.**

| Инвариант | Как держится | Интеграционный тест |
| --- | --- | --- |
| Секреты не читаются | Select-only §5.d | `api/v1-agent-config.test.ts`: `vi.mock("@/lib/crypto/credentials")`, ни одного вызова `decrypt` за все операции C1; засеянного секрета нет в ответах |
| Секреты не пишутся | Путей записи нет | `PATCH /api/v1/mcp-servers/{id}` нет в инвентаре |
| SSRF | Токен не вызывает наружу | spy на `openMcpClient`, `createConnectionClient` — ноль вызовов |
| Изоляция | Фильтр `workspaceId` | id из B для токена A → 404; строки B не тронуты |
| Снапшот | Рантайм читает снапшот (`agent-runs.ts:573-605`) | `createRun` → правка токеном → `loadRunState` возвращает исходное |

**5.f Журнал, флаг непросмотренной правки и подтверждение.**

**Флаг в `Agent`** — аддитивная миграция C2 без backfill:
`tokenPromptEditAt DateTime?`, `tokenPromptEditTokenId String?`,
`tokenPromptEditPending Boolean @default(false)`.

- Activity для флага не годится: журнал теряет строки (`activity.ts:439`), и
  при сбое защита открылась бы.
- Токен-путь ставит колонки в том же `updateMany`, если `name` или
  `instructions` действительно изменились (сравнение с guard-ом). Create
  ставит их всегда.
- Бэкап агентов не содержит, поэтому `backup.ts` не меняется.

**Изменения считает сервер.** `updateAgent` (cookie-путь) получает
`actor?: { acknowledgeTokenEdit?: boolean; expectedTokenPromptEditAt?: Date }`.
Он читает строку до транзакции, затем в `db.$transaction` первой ставит
блокировку §5.b и под ней перечитывает сохранённую строку и вычисляет
`changedFields` — поля, чьё значение отличается от сохранённого. Ключи тела
для этого не годятся: диалог шлёт их все. `changedFields` возвращаются с
DTO, а `api/agents/[id]/route.ts` пишет их в Activity:
`details: { via: "dashboard", fields }`.

**Флаг снимается** только двумя путями:

- `changedFields ∋ instructions`;
- «Mark reviewed»: `POST /api/agents/[id]/token-review` с телом
  `{ expectedTokenPromptEditAt }` → `markTokenEditReviewed`:
  `updateMany({ where: { id, workspaceId, tokenPromptEditPending: true,
  tokenPromptEditAt: expected } })`, Activity `update` с
  `details.reviewedTokenEdit`. Аутентификация — только сессия через
  `requireAuthWithWorkspaceHeader` (`dal.ts:227`), как в
  `api/agents/[id]/route.ts:14, 29, 63`; bearer-токен без сессии получает
  401.

Переименование, пауза, потолки и сохранение без изменений флаг не снимают.

**Ack на сервере** (образец — `agent-conversations.ts:324-329`). Пока стоит
флаг, без `acknowledgeTokenEdit: true` сервисы отвечают 409
`AGENT_TOKEN_EDIT_UNREVIEWED` на:

- расширение `scopes`, `appConnectionIds`, `mcpServerIds`;
- `isActive` false → true (`agent-dialog.tsx:142`);
- `createSchedule`, если `input.isActive !== false`: поле необязательно, а
  расписание по умолчанию активно (`validation/agents.ts:244`,
  `schema.prisma:2348`). Чтение агента в `createSchedule`
  (`agent-schedules.ts:83-87`) расширяется колонками флага;
- `updateSchedule` false → true (`agent-schedules.ts:118-140`).

Ack разовый и флаг не снимает. UI ловит код, показывает `AlertDialog` и
повторяет запрос с флагом. Ручной запуск и чат ack не требуют: при них
присутствует оператор, а баннер виден на карточке и в чате.

**Привязка к правке.** Ack и просмотр подтверждают именно ту правку, которую
видел оператор:

- запрос с `acknowledgeTokenEdit: true` и `POST .../token-review` обязаны
  нести `expectedTokenPromptEditAt` — `tokenPromptEdit.at`, показанный UI.
  Без него — 400. Поле есть только в схемах дашборда; в токен-схемах — 400;
- сервер подставляет это значение в `where` блокировки §5.b (для просмотра —
  в `where` самого `updateMany`). Если токен после загрузки страницы снова
  переписал инструкции, флаг стоит, но дата другая: `count === 0` → 409
  `AGENT_TOKEN_EDIT_UNREVIEWED`, ничего не меняется;
- UI на этот 409 показывает toast `tokenEditChangedReload`, перезагружает
  данные агента (`router.refresh()`) и показывает баннер с новой датой.

**Журнал.**

```ts
await recordActivity(workspaceId, {
  operatorId: tokenId,
  operatorName: tokenName,
  action,
  entityType: "agent",
  entityId,
  entityLabel,
  details: { via: "token", surface, fields, scopesAdded, scopesRemoved },
});
```

- `details` сериализуется в JSON без текста инструкций.
- `await` лишь гарантирует, что вставка случится до ответа.
- Отказ: `logWarn(workspaceId, "agent-config-token", "Token write refused",
  { tokenId, agentId, missingScopes, reason, surface })` — новая
  fire-and-forget функция в `logs.ts`. Activity при отказе не пишется.
- `listAgentsEditedByToken` в `activity.ts` читает по индексу `operatorId`.
  Это только отображение, поэтому потеря строки допустима.

**UI.**

- Баннер на карточке агента: «Instructions changed by token {name} on
  {date}, not reviewed», рядом кнопка «Mark reviewed».
- Баннер в чате (`chats-view.tsx`) — для агента, выбранного для нового чата
  (`:106`), и для агента открытой беседы, в том числе после смены агента в
  выборе и переназначения беседы (`:165-168`). Данные —
  `AgentSummary.tokenPromptEdit`: SUMMARY-select (`agents.ts:118-148`)
  расширяется, а страницы чатов уже передают `listAgents`
  (`chats/page.tsx:20`, `chats/[id]/page.tsx:18`, `agents/page.tsx:17`).
- Подтверждение на 409 в диалогах агента, Access и расписания.
- Список агентов, которых менял токен, — в диалогах прав и отзыва токена
  (`webhook-tokens-view.tsx:84-92, 168-197`).

**5.g Объём работ.**

| Не входит | Почему |
| --- | --- |
| Запуск прогона, чат | Агент с `apps:*` — запись в LAN через токен (D-25), плюс бюджет LLM. OQ-CFG-5 |
| Снятие паузы | Возобновляет расписания оператора (`agent-schedules.ts:203-204`) |
| `reportOnCompletion` | Шлёт итоги в исходящие webhooks |
| Навыки | Тело навыка попадает в промпт каждого агента с этим навыком |
| Расписания | Автономный запуск без оператора |
| Удаление агента | Каскад расписаний и привязок (`schema.prisma:2315, 2333`); вместо удаления — пауза |

**5.h Поверхности.** Обе — в каждом срезе (OQ-CFG-1 (а)).

- MCP, C1: `agents_list`, `agent_get`, `mcp_servers_list`, `mcp_server_get`,
  `app_connections_list`.
- MCP, C2: `agent_create`, `agent_update`.
- REST:
  - `/api/v1/agents` — GET (C1), POST (C2);
  - `/api/v1/agents/{agentId}` — GET (C1), PATCH (C2);
  - `/api/v1/mcp-servers`, `/api/v1/mcp-servers/{serverId}`,
    `/api/v1/app-connections` — GET.

  Итого +5 путей (71 → 76).
- WebMCP — вне области (`architecture.md:1519, 1571, 1575`).

## 6. Безопасность

| Риск | Мера |
| --- | --- |
| Агент расширяет себе права | Token-only scope-ы и тип инструментов; против прямой петли — барьер 3 |
| `agents:write` → чужой scope | Правила 1-2 по сырому состоянию, атомарно |
| Текст токена исполняется без оператора | Флаг в `Agent`; ack на расширение, снятие паузы и создание или включение расписания (в том числе без поля `isActive`); правило 4; баннер на карточке и в чате |
| Ack или просмотр устаревшей правки | `expectedTokenPromptEditAt` в `where`; несовпадение — 409, UI перезагружается (§5.f) |
| Гонка проверки флага и записи токена | Блокировка строки агента первой инструкцией транзакции (§5.b) |
| Токен A подкладывает текст, токен B его расширяет | Правило 6 |
| Снятие паузы; итоги в webhooks | `isActive` только `false`; `reportOnCompletion` недоступен |
| История чата | Флаг, журнал, OQ-CFG-4 |
| Утёкший токен открывает LAN | Гранты LAN-класса только в UI |
| Секрет в контексте LLM или в документации | Нет записи, чтения и `decrypt`; в примерах — `YOUR_TOKEN` |
| Инъекция через каталог | Пометка «untrusted», без схем |
| Исходящий вызов, системный агент | refresh/test недоступны; `systemKey`, `management:*` |
| Заполнение агентами, перебор, тихий отказ | 20 на токен, `AGENT_LIMIT`; лимит токена (`token-auth.ts:71-81`); Logs `warn` |

## 7. Документация (проект и UI)

Документация обновляется **в том же срезе**, что код. Строки UI пишутся в
`src/messages/en` и переводятся на `ru` и `lv` (`AGENTS.md`). Английский
текст здесь — черновик, его утверждает designer в C0.

### 7.1 Документы проекта

| Файл | Место | Обновление | Срез |
| --- | --- | --- | --- |
| `README.md` | L16; L358-386 | Возможность в списке; «121 на 20» → 126/21 (C1), 128/22 (C2); права конфигурации агенту не выдаются | C1, C2 |
| `README.md` | L388-409; L411-417 | Строки `agents:read` (5), `agents:write` (2). «Чего агент не может»: гранты, секреты, адреса, проверка, удаление, снятие паузы, флаг отчёта — только в UI; токен делегирует только свои права | C1, C2 |
| `README.md` | L437-471 | 71 → 76 путей; семейства; curl GET (C1), `PATCH {"isActive":false}` (C2). Коды: 403 `AGENT_EXCEEDS_TOKEN`; 409 `AGENT_CHANGED` (повторяемый), `AGENT_SCHEDULED`, `AGENT_TOKEN_EDIT_UNREVIEWED`, `TOKEN_AGENT_LIMIT_REACHED`; 400 `MCP_TOKEN_IS_INSPOTER_TOKEN`. Журнал MCP — «кроме конфигурации агентов»; описание флага | C1, C2 |
| `docs/prd.md` | §3.14 после L846; §10 L1086-1088; L803-806; L1176, L1202; ~L1238 | FR-AGT-007, AC-AGT-015..021, строки §10, AC-AGT-004, D-26 (ответы OQ-CFG) | C0 |
| `docs/architecture.md` | L22; L553, L561-567; §7I.1; §7I.6; §7I.8 | Норма в C0; счётчики — architect в конце C1 и C2 | C0-C2 |
| `docs/test-plan.md` | после §13 | «Assistant configuration via token» | C0 |
| `docs/design.md` | L200-202 | Группа scope-ов, подсказки, баннер на карточке и в чате, «Mark reviewed», подтверждения, перезагрузка при устаревшей правке, список в диалогах токена | C0 |
| `docs/plans/agent-app-integrations-and-mcp-client.md` | L53, L181-198 | Ссылка на §5.c | C0 |
| `skills/inspoter/SKILL.md`, `references/{mcp-tools,rest-api,recipes}.md` | права, каталог, пути, рецепты | Права и пределы; 7 инструментов с ошибками; 5 путей; повтор при `AGENT_CHANGED`; правка промпта ждёт просмотра; ротация сбрасывает лимит; рецепты «агент-дайджест» и «к каким серверам у агента есть доступ» (C2) | C1, C2 |
| `prisma/schema.prisma`, `prisma/migrations/**` | Agent L2245-2282 | Три колонки, комментарии | C2 |
| `skills/inspoter/scripts/inspoter.mjs`, `AGENTS.md`, `docs/progress.md` | — | Без изменений | — |

Прочие документы `docs/` (`idea.md`, `mail-original-download.md`,
`remediation-plan.md`, `progress-ui-audit.md`, `plans/widgets/*`,
`plans/workspace-in-url.md`, `plans/2026-08-30-contact-bulk-create-design.md`)
не описывают токены и агентов как контракт, поэтому не меняются.

### 7.2 Документация в UI

| Где | Источник | Обновление | Срез |
| --- | --- | --- | --- |
| Настройки → API docs | `specs/openapi.json` (`settings/api-docs/page.tsx:2, 29-36`) | Тег «Assistant configuration»; 5 путей с `WebhookBearer`. Схемы: `AgentSummary` (поле `tokenPromptEdit` — в C2), `AgentDetail`, `McpServerView`, `McpServerDetailView`, `AppConnectionView` (C1), `AgentTokenCreate`, `AgentTokenUpdate` (C2). В описаниях: «Requires the agents:read scope» / «agents:write (and agents:read)», «within the token's own scopes», «apps, MCP servers and their access stay in the dashboard», «prompt edits wait for operator review». У 409 `AGENT_CHANGED` — «retry once». В описание `/api/mcp` (`openapi.json:584`) — фраза о token-only правах | C1, C2 |
| Webhooks → «MCP endpoint» | `settings.json:131-133` | `mcpDescription`: «…and, with the Assistant configuration permissions, read and edit its agents» | C1 |
| Диалог токена | `mcp-scope-fields.tsx`, `settings.json:134-150` | `scopeGroupAgents` (en «Assistant configuration», ru «Конфигурация ассистента», lv «Asistenta konfigurācija»), `scopeAccessRead`, `scopeAccessConfigureAgents` («Create and edit agents within this token's permissions»), `scopeGroupAgentsHint` («Never given to an in-app agent. Editing requires read. Apps, MCP servers and their access are changed only here.»). Отметка write ставит и read | C1, C2 |
| Диалоги прав и отзыва | `webhook-tokens-view.tsx:84-92, 168-197` | `tokenEditedAgents`: «Agents this token has changed: {list}. Revoking the token does not undo those changes. Rotating starts a new list.» | C2 |
| Справка → «AI Assistant» | `help-articles.ts:90-100`, `help-article-body.tsx:113-136`, `help.json:73-87` | `managementApi`: `GET` (C1), `GET\|POST` (C2) `/api/v1/agents`; curl с `YOUR_TOKEN`. `agentsManagementApiIntro`/`Fields`: каждый `agents:*`; «only the permissions the token holds»; «pausing only; resuming, reports, apps, MCP servers, runs, skills and schedules stay in the dashboard»; «a scheduled agent's prompt and limits are changed only here»; «prompt edits wait for your review before the agent runs on its own»; «AGENT_CHANGED: retry once». Комментарий `:96-99` заменяется | C1, C2 |
| Агент → карточка, диалоги | `agents.json:65-72`, `agent-detail-view.tsx`, `agent-dialog.tsx`, `schedule-dialog.tsx` | `accessTokenNote`; `tokenEditBanner` («Instructions changed by token {name} on {date}, not reviewed»); `markTokenEditReviewed` (en «Mark reviewed», ru «Отметить как просмотренное», lv «Atzīmēt kā pārskatītu»); `confirmTokenEditTitle`/`Body` («This agent runs instructions an API token wrote. Review them before letting it run with more access or on its own.»); `tokenEditChangedReload` («The token changed this agent again. The latest version is loaded; review it before confirming.») | C2 |
| Агенты → чат | `chats-view.tsx`, `agents.json` | `chatTokenEditBanner` («This agent runs instructions an API token changed on {date}. They have not been reviewed.»), `chatTokenEditOpenAgent` («Open agent») — ссылка на карточку | C2 |
| Integrations | `integrations.json:28-29, 604-606`, `app-connections-view.tsx:140`, `mcp-servers-view.tsx:151` | `apiNote`/`mcp.apiNote`: «API tokens see these with their labels and access, never addresses or credentials. Adding and editing happen only here.» Для серверов ещё «untrusted text» и ошибки `MCP_TOKEN_IS_INSPOTER_TOKEN` и префикса `x-inspoter-` | C1 |

Переводы на lv проверит носитель языка (**UNVERIFIED** до ревью). В справке
разрешены только rich-теги `tokens`, `apiDocs` и `outgoing`
(`help-webhook-docs.test.ts:30`).

### 7.3 Проверка документации

| Проверка | Что ловит | Срез |
| --- | --- | --- |
| `check-public-openapi.mjs` | путь или метод не совпал с пином | C1, C2 |
| `openapi/public-openapi.test.ts` | `operationId`, `security`, «Requires the agents:… scope» | C1, C2 |
| **`openapi/v1-route-coverage.test.ts` (нов.)** | маршрут и методы v1 ↔ спека в обе стороны; пути 65/65, методы — по ревьюеру; без исключений | C1 |
| **`docs/agent-surface-docs.test.ts` (нов.)** | каждый инструмент — в README и `mcp-tools.md`; каждый `TOKEN_SCOPES` — в README; каждый v1-путь — в `rest-api.md` | C1 |
| `ui/mcp-scope-fields.test.tsx` | `TOKEN_SCOPES.length`; группа и подсказка отрисованы; write ставит read | C1, C2 |
| `ui/help-webhook-docs.test.ts`, `i18n/message-parity.test.ts`, `pnpm check:base-language` | локали, теги, curl без токена, назван каждый `agents:*`, паритет ключей | C1, C2 |
| `e2e/api-docs.spec.ts`, `e2e/settings-webhooks-copy.spec.ts` (или нов. `settings-token-scopes.spec.ts`) | тег виден, в том числе на `/ru`; группа в диалоге токена; список в диалоге отзыва | C1, C2 |
| Ревью текстов | формулировки, lv | C1, C2 |

## 8. Срезы реализации

**Local stack.** Новых внешних зависимостей нет. Нужна тестовая Postgres на
3833 (`AGENTS.md`). Единственная миграция аддитивная, она в C2; её применяет
`pnpm test:db:prepare`. **CI/CD:** N/A — `check-public-openapi.mjs` уже в
CI-профиле (`prd.md:819`).

**Гейт DoD и демо.** Срез N+1 начинается, когда:

1. зелёные `pnpm lint && pnpm typecheck && pnpm test:unit &&
   pnpm test:integration`, а для C1 и C2 ещё и `pnpm test:e2e`;
2. проверки §7.3 зелёные, а строки §7.1/§7.2 внесены;
3. code review вернул DONE;
4. оператор видел демо.

Отступление от гейта решает оператор, долг закрывает отдельный срез.

**Общие правила:**

- тесты пишутся первыми;
- новые ошибки добавляются в `EXPECTED_ERRORS` и в
  `src/app/api/v1/agents/errors.ts` (по образцу `services/errors.ts:16-34`);
- `pnpm check:base-language` проходит.

### Срез C0 — нормативные документы

- **Гейт:** OQ-CFG-1, OQ-CFG-2; приём FR-AGT-007 и строк §10 владельцем PRD.
- **Local stack:** не нужен.
- **Файлы:** документы §7.1 с отметкой C0.
- **Владельцы:** requirements, architect, tester, designer.
- **Готово, когда:** §3 закрыт, AC приняты, D-26 записан, тексты §7.2
  утверждены.

### Срез C1 — чтение конфигурации (read-only, tracer bullet)

Срез проходит все слои: scope → select-only сервис → MCP → REST → OpenAPI →
чекбокс → справка → тесты документации.

- **AC:** AC-AGT-015 (`agents:read`, барьеры 1-3), AC-AGT-016, AC-AGT-018
  (пины), AC-AGT-021, AC-AGT-001/002/003/008.
- **Гейт:** OQ-CFG-7.
- **Local stack:** Postgres 3833 — `v1-agent-config.test.ts`, `mcp.test.ts`,
  `mcp-servers.test.ts`; e2e-сервер профиля.

**Шаг 0 (devops-engineer, бывший T0; AC не закрывает).**

- `pnpm test:db:up && pnpm test:db:prepare` с `ALLOW_TEST_DB_RESET=1` и
  `TEST_DATABASE_MARKER=inspoter-e2e` поднимают Postgres на 3833 с
  health-check и повторяемым сбросом.
- Два прогона `pnpm test:integration` на `main` подряд дают одинаковый
  результат.
- `.env` и файлы репозитория не трогаются.

**Код (backend-dev):**

- `src/lib/mcp/{scopes,tool,auth,server,errors}.ts` и
  `src/lib/mcp/tools/agent-config.ts` (нов.);
- `src/app/api/mcp/route.ts` — чтение маркера и `loopback` в
  `buildMcpServer` (§5.a);
- `src/lib/api/token-auth.ts`;
- `src/lib/validation/{webhookTokens,mcp-servers}.ts`;
- `src/lib/services/{webhookTokens,mcp-servers,app-connections,agent-runs,logs}.ts`
  и `src/lib/services/agent-config-token.ts` (нов.);
- `src/lib/net/mcp-fetch.ts`;
- GET-маршруты: `src/app/api/v1/agents/{route,[agentId]/route,errors}.ts`,
  `src/app/api/v1/mcp-servers/{route,[serverId]/route}.ts`,
  `src/app/api/v1/app-connections/route.ts`.

**UI и документация:**

- `src/components/settings/{mcp-scope-fields,webhook-tokens-view,app-connections-view,mcp-servers-view}.tsx`;
- `src/messages/{en,ru,lv}/{settings,help,integrations}.json`;
- `help-articles.ts`;
- `specs/openapi.json`, `scripts/check-public-openapi.mjs`;
- `README.md`,
  `skills/inspoter/{SKILL.md,references/mcp-tools.md,references/rest-api.md}`;
- счётчики `docs/architecture.md`.

**Тесты (tester, первыми).**

Unit:

- `agents/scopes.test.ts`, `mcp/scopes.test.ts` — пины §5.a. Запрещённые
  имена по `ALL_TOOLS ∪ TOKEN_ONLY_TOOLS`: `agent_delete`, `agent_run_start`,
  `mcp_server_{create,update,delete,refresh,tools_set}`,
  `app_connection_{create,update,delete,test}`, `skill_create`,
  `agent_schedule_create`;
- `mcp/server.test.ts` — пять новых инструментов при `agents:read`; при
  `loopback: true` — ни одного; обработчик token-only инструмента получает
  `TokenToolContext` с `agents:read`, а `McpToolContext` — только
  `MCP_SCOPES`;
- `net/mcp-fetch.test.ts` — маркер ставится, даже если SDK передал свой;
- `validation/mcp-servers.test.ts` — `X-Inspoter-Foo` отвергается;
- `mcp/agent-config-tools.test.ts` — точные ключи §5.d; в ответе нет
  секрета, `****`, `http` и логина;
- проверки §7.3.

Integration:

- `api/v1-agent-config.test.ts` (нов.) — 401/403/429, изоляция, ни одного
  `decrypt`, SSRF-spy;
- `api/mcp.test.ts` — `:297-316` ожидает `ALL_TOOLS ∪ TOKEN_ONLY_TOOLS`;
  запрос с `x-inspoter-mcp-client` (любое значение, в том числе пустое) —
  в `tools/list` нет token-only инструментов; паритет MCP и REST;
- `services/mcp-servers.test.ts`:
  - новый секрет, равный токену с `agents:*`, → 400;
  - токен без `agents:*` проходит, а после выдачи `agents:*` сервер выпадает
    из снапшота с Logs `warn` (`vi.waitFor`);
  - токен workspace B в workspace A → 400 и выпадение;
  - строка, вставленная напрямую, выпадает;
  - update без нового секрета не проверяется.

E2E: API docs и диалог токена.

**Готово, когда:**

- токен с `agents:read` видит ровно ключи §5.d;
- коды 401/403/404 — по AC;
- `decrypt` не вызывается;
- агент не получает `agents:read` ни напрямую, ни через прямую петлю;
- инвентарь, покрытие маршрутов, README и skill зелёные;
- справка на en/ru/lv; счётчики 126/21/76.

### Срез C2 — изменение агентов и просмотр правок

- **AC:** AC-AGT-015 (`agents:write`), AC-AGT-017..021, AC-AGT-003/004.
- **Гейт:**
  - OQ-CFG-3 — при (б) `scopes` убирается;
  - OQ-CFG-4 — при (б) снимается правило 4;
  - OQ-CFG-5 — подтвердить, что прогонов нет.
- **Local stack:** Postgres 3833 с миграцией — `agent-config-token.test.ts`,
  `agents.test.ts`, `agent-schedules.test.ts`, `v1-agent-config.test.ts`,
  `agent-token-review.test.ts`; e2e.

**Код (backend-dev):**

- `prisma/schema.prisma`, `prisma/migrations/<ts>_agent_token_prompt_edit/`;
- `src/lib/mcp/{scopes,errors}.ts`, `src/lib/mcp/tools/agent-config.ts`;
- `src/lib/validation/{webhookTokens,agents}.ts` — токен-схемы;
  `expectedTokenPromptEditAt` в схемах дашборда и в схеме просмотра;
- `src/lib/agents/delegation.ts` (нов.);
- `src/lib/services/agents.ts` — `getAgentGuard`; токен-запись с `updatedAt`;
  `updateAgent` с блокировкой §5.b, `changedFields`, ack и снятием флага;
  `markTokenEditReviewed` с `expectedTokenPromptEditAt`; колонки в
  SUMMARY-select и `DETAIL_SELECT`;
- `src/lib/services/{agent-schedules,agent-config-token,activity}.ts` —
  в `agent-schedules.ts` блокировка §5.b и ack при `input.isActive !== false`
  и при включении;
- `src/app/api/v1/agents/**`;
- `src/app/api/agents/[id]/route.ts`,
  `src/app/api/agents/[id]/token-review/route.ts` (нов.,
  `requireAuthWithWorkspaceHeader`),
  `src/app/api/agents/[id]/schedules/{route,[scheduleId]/route}.ts`;
- `settings/webhooks/page.tsx` и страница агента.

**UI и документация:**

- `src/components/agents/{agent-detail-view,agent-dialog,schedule-dialog,chats-view}.tsx`;
- `src/components/settings/{mcp-scope-fields,webhook-tokens-view}.tsx`;
- `src/messages/{en,ru,lv}/{settings,help,agents}.json`;
- `help-articles.ts`;
- `specs/openapi.json`, `scripts/check-public-openapi.mjs`;
- `README.md`, `skills/inspoter/**`;
- счётчики `docs/architecture.md`.

**Тесты (первыми).**

Unit:

- `delegation.test.ts`, `validation/agents.test.ts`,
  `validation/webhookTokens.test.ts` (write без read → 400);
- `ui/agent-dialog.test.tsx`, `ui/schedule-dialog.test.tsx` — на 409
  открывается диалог, повтор идёт с `acknowledgeTokenEdit` и
  `expectedTokenPromptEditAt`; на 409 после повтора — toast
  `tokenEditChangedReload` и перезагрузка;
- `ui/agent-detail-view.test.tsx` — баннер и «Mark reviewed» (с датой
  правки в теле);
- `ui/chats-view.test.tsx` (нов.) — баннер для агента с флагом в новом чате
  и в открытой беседе; без флага баннера нет; смена агента в выборе и
  переназначение беседы переключают баннер;
- проверки §7.3.

Integration, `services/agents.test.ts`:

- payload из `agent-dialog.tsx:134-145` с прежними инструкциями и новым
  `maxSteps` или паузой флаг не снимает; `fields` — только изменённое;
- изменённые инструкции и «Mark reviewed» флаг снимают;
- при флаге расширение и снятие паузы без ack → 409, с ack проходят;
- устаревшая правка: UI прочитал `at = T1`, токен переписал инструкции
  (`at = T2`, флаг стоит) → ack с T1 → 409, строка не изменена; с T2 —
  проходит;
- гонка: запись токена между чтением и блокировкой `updateAgent` → 409;
  запись токена во время транзакции оператора → `AGENT_CHANGED` и повтор;
- без флага поведение прежнее.

Integration, `services/agent-schedules.test.ts`:

- при флаге create с опущенным `isActive`, с `isActive: true` и включение
  расписания без ack → 409, с ack и верной датой — проходят;
  `isActive: false` проходит без ack;
- гонка (порядок задаёт тест-шов в `runtime`, по образцу `runtime.now`,
  `agent-schedules.ts:116`): запись токена между чтением агента и
  блокировкой → 409; запись токена во время транзакции create →
  `AGENT_CHANGED`, повтор → `AGENT_SCHEDULED`, инструкции не изменены.

Integration, `api/agent-token-review.test.ts` (нов.): bearer-токен без
сессии → 401, флаг стоит; устаревшая дата → 409; верная — флаг снят,
Activity с `reviewedTokenEdit`.

Integration, `services/agent-config-token.test.ts` (нов.):

- гонка → повтор → успех; двойная гонка → 409; `touchAgentLastRun` между
  чтением и записью;
- Activity с `via: "token"` без текста; флаг и `tokenPromptEditTokenId`
  ставятся атомарно;
- токен B после A: расширение → 409, сужение проходит;
- агент на паузе с активным расписанием и правкой → `AGENT_SCHEDULED`;
- отказ → Logs `warn` (`vi.waitFor`), Activity нет;
- снапшот; агент брифов и агент с `apps:read` — отказ;
- 21-й агент → 409, после удаления одного — проходит; ротация обнуляет
  счёт.

Integration, `api/v1-agent-config.test.ts`: 403 при одном `agents:read`;
паритет create через MCP и REST.

E2E: «Mark reviewed», подтверждение при снятии паузы и баннер в чате. Демо:
«токен правит → баннер → подтверждение».

**Готово, когда:**

- запись в пределах прав проходит, сверх прав — 403;
- `isActive: true` и `reportOnCompletion` → 400;
- агент с активным расписанием закрыт для промпта и потолков, даже на паузе;
- текст токена не исполняется с расширенными правами или автономно без ack,
  в том числе при расписании без `isActive` и при гонке с записью токена;
- ack и просмотр устаревшей правки → 409, UI перезагружается;
- флаг снимают только изменённые инструкции и «Mark reviewed»;
- баннер виден на карточке и в чате;
- Activity и Logs заполнены;
- документация (128/22) и проверки §7.3 зелёные.

### Срез C3 — гранты LAN-класса (условный, по умолчанию не делается)

- **Гейт:** OQ-CFG-6 (б).
- **Объём:**
  - новый token-only `agents:grant` и поправка D-25/§10 в C0;
  - операции `agent_targets_set`, `app_connection_access_set`,
    `mcp_server_access_set`, `mcp_server_tools_set`;
  - `schemaHash` обязателен (`mcp-servers.ts:542-577`); `allowInsecureTls`
    недоступен;
  - журнал §5.f и документация §7.
- **Тесты:** `MAX_ASSISTANT_ACCESS`, rug-pull, изоляция.
- При (а) срез закрывают пины C1.

### Срез C4 — запись с секретом (условный, по умолчанию не делается)

- **Гейт:** OQ-CFG-2 (б) или (в).
- **Объём:**
  - create и update через существующие сервисы;
  - барьер 3 сохраняется;
  - смена origin без секрета → 409; в ответе только `maskedHint`;
  - документация с предупреждением.

**Порядок:** C0 → C1 (шаг 0 первым) → C2 [→ C3] [→ C4]. Шаг 0 можно вести
параллельно с C0.

| Роль | Зона записи |
| --- | --- |
| devops-engineer | шаг 0 C1, без файлов репозитория |
| backend-dev | `src/lib/**`, `src/app/api/v1/**`, `src/app/api/mcp/route.ts`, `src/app/api/agents/[id]/**`, `src/app/[locale]/**/page.tsx` (данные), `specs/`, `scripts/`, `prisma/**` |
| frontend-dev | `src/components/**`, `src/messages/**` |
| tester | `tests/**`, `e2e/**` |
| technical writer | `README.md`, `skills/inspoter/**` |
| architect | счётчики `docs/architecture.md` |

Зоны записи не пересекаются.

## 9. Альтернативы декомпозиции

| Вариант | Плюсы | Минусы | Итог |
| --- | --- | --- | --- |
| A. Чтение на обеих поверхностях → запись; документация в том же срезе | Tracer bullet проходит все слои | Каждый срез трогает OpenAPI | **Выбран** |
| B. MCP → REST | Раньше польза в MCP-клиенте | Паритет проверяется только в конце | При OQ-CFG-1 (б) |
| C. Документация последней | Меньше файлов на срез | Нарушает требование оператора | Отклонён |
| D. Одним срезом | Одно демо | Чтение нельзя показать до решений по записи | Отклонён |
| E. Защита от петли сравнением URL с origin | Просто | Origin неизвестен, алиасы обходят | Отклонён (CH-005) |
| F. Флаг правки из Activity, без миграции | Нет миграции | Журнал теряет строки; тело запроса всегда несёт `instructions` | Отклонён (CH-002) |

## 10. Реестр зависимостей и неопределённостей

| Зависимость / неизвестное | Владелец | Свидетельство | Влияние | Уверенность | Триггер |
| --- | --- | --- | --- | --- | --- |
| OQ-CFG-1, -2 | оператор | §12 | C0, C4 | unknown | Confirm before: C0 |
| OQ-CFG-7 | оператор | §12 | C1 | unknown | Confirm before: C1 |
| OQ-CFG-3, -4, -5 | оператор | §12 | C2 | unknown | Confirm before: C2 |
| OQ-CFG-6 | оператор | §12 | C3 | unknown | Confirm before: C3 |
| Приём FR-AGT-007 и строк §10 | requirements | §3 | все срезы | medium | Выход из C0 |
| Тексты §7.2 | designer | §7.2 | C1, C2 | medium | C0 |
| Тестовая БД 3833 | devops-engineer | `AGENTS.md` | integration | high | Шаг 0 C1 |
| Паритет методов маршрутов, полнота README | tester | по ревьюеру; пути 65/65 проверены | §7.3 | medium | Первый прогон C1 |
| 405 на неэкспортированный метод | backend-dev | **UNVERIFIED** | §5.e | high | Первый прогон C1 |
| Контекст token-only инструментов | backend-dev | `tool.ts:15-17`; `TokenToolContext` и фильтр по `MCP_SCOPES` (§5.a) | typecheck | high | Первый `pnpm typecheck` C1 |
| Ожидающий `UPDATE` перепроверяет `where` (Postgres, READ COMMITTED) | backend-dev | поведение Postgres; тест гонки C2 | §5.b | high | Тест гонки C2 |
| Покрытие e2e диалога scope-ов | tester | **UNVERIFIED** | e2e C1 | medium | Начало C1 |
| Маркер за обратным прокси | backend-dev | `mcp-fetch.ts:236` | барьер 3 | medium | Тест C1; основная мера — хэш секрета |
| Миграция на рабочих данных | backend-dev | аддитивные колонки с default | C2 | high | `pnpm db:migrate` на копии при ревью |
| lv-переводы | переводчик | — | i18n | low | Ревью C1 |

## 11. Контингенты и остаточные риски

Контингентных веток нет: бывшая ветка про хэш секрета стала умолчанием
OQ-CFG-7 (а), а цена варианта (б) названа в самом вопросе.

Остаточные риски (приняты или закрыты мерой):

- **Сторонний MCP-прокси или мост OpenAPI→MCP** со своим токеном с
  `agents:*` срезает маркер. Хэш этого не видит: Inspoter хранит секрет
  моста, а не токен. Нужен намеренный выбор оператора; мера — справка.
  Принято.
- **История чата** через инструкции токена. Меры: флаг, ack, журнал,
  OQ-CFG-4.
- **Ручной запуск и чат** агента с непросмотренной правкой ack не требуют:
  оператор присутствует, баннер виден на карточке и в чате.
- **Лимит 20** — best-effort, сбрасывается при ротации; жёсткий предел —
  `AGENT_LIMIT`.
- **Потеря строки Activity** выпадает из журнала и списка агентов токена;
  флаг в `Agent` сохраняется.
- **Агент переживает отзыв токена.** Диалог отзыва перечисляет агентов, флаг
  остаётся до просмотра.
- **Недоверенный текст.** Описания внешних инструментов — недоверенный
  текст; `label` может содержать имя хоста.
- **Старые пробелы документации** дописываются в C1; точность описаний
  проверяет ревью.

## 12. Вопросы оператору — решены (все (а), 2026-12-14)

1. **OQ-CFG-1. Поверхности.** Confirm before: C0.
   - **(а) Обе в каждом срезе** — по умолчанию.
   - (б) Сначала MCP, потом REST — справку и OpenAPI правят дважды.
   - (в) Только MCP — у скриптов и в API docs конфигурации не будет.
2. **OQ-CFG-2. Что вы сможете делать с MCP-серверами и подключениями через
   токен.** Confirm before: C0; гейтит C4.
   - **(а) Только смотреть** — по умолчанию. Клиент видит метки, доступ,
     состояние и каталог. Добавить сервер, сменить адрес или ключ, проверить
     соединение он **не может** — это делаете вы в Настройки → Integrations,
     как с почтой.
   - (б) Менять через REST — нужна поправка §10; ключ остаётся в истории
     HTTP-клиента. Срез C4.
   - (в) Через обе поверхности — ключ попадает в контекст ИИ-клиента. Срез
     C4.

   При любом ответе `allowInsecureTls` меняется только в UI.
3. **OQ-CFG-3. Scope-ы данных через `agents:write`.** Confirm before: C2.
   - **(а) В пределах прав токена** — по умолчанию; агента с
     непросмотренной правкой расширять нельзя.
   - (б) Только UI — риск истории чата остаётся, он идёт через инструкции.
   - (в) Отдельный `agents:grant` — выигрыша нет.
4. **OQ-CFG-4. Может ли токен менять имя, инструкции, scope-ы или потолки
   агента с активным расписанием, даже если агент на паузе?** Confirm
   before: C2.
   - **(а) Нет** — по умолчанию. Ответ 409 `AGENT_SCHEDULED`; доступны только
     описание и пауза. Расписание запускает агента без вас, поэтому промпт и
     бюджет такого агента меняете вы; клиент должен попросить вас.
   - (б) Да, в пределах прав. Правка ставит флаг, и следующее включение или
     расширение потребует подтверждения. Но уже включённое расписание
     исполнит новый текст без вас.
5. **OQ-CFG-5. Запуск прогона через токен.** Confirm before: C2.
   - **(а) Нет** — по умолчанию.
   - (б) Только для «покрытых» агентов без `apps:*` — отдельный план.
   - (в) Для любого агента — нарушает D-25.
6. **OQ-CFG-6. Гранты LAN-класса через токен.** Confirm before: C3.
   - **(а) Только UI** — по умолчанию; «подключи агента к Seerr» клиент не
     сделает.
   - (б) Отдельный `agents:grant` — поправка D-25(1), срез C3.
   - (в) Внутри `agents:write` — не рекомендуется.
7. **OQ-CFG-7. Какие токены Inspoter нельзя сохранить секретом внешнего
   MCP-сервера.** Confirm before: C1.
   - **(а) Только те, что сейчас держат `agents:*`** — по умолчанию. Сегодня
     ничего не ломается: таких токенов ещё нет. Права проверяются перед
     каждым прогоном, поэтому выданный позже `agents:*` отключит сервер и
     оставит предупреждение в Logs.
   - (б) Любой токен Inspoter. Строже, но ломает уже настроенные связки,
     например агента workspace A, который читает workspace B через его MCP.
