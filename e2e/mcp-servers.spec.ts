import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { startFake, type Fake } from "../tests/helpers/mcp-stub-server";
import { expect, test } from "./fixtures/test";
import { login } from "./utils/auth";

// Slice B1 end to end: external MCP servers are registered in Settings >
// Integrations, their tools are approved one by one, a tool whose definition
// changes on the server is switched off again (the "rug pull" guard), and an
// agent is given the server. The MCP server is the hand-written loopback stub
// of the unit tests; nothing leaves the machine.

const SCREENSHOT_DIR =
  "C:/Users/biggora/AppData/Local/Temp/claude/s/597556126865/scratchpad";

const LONG_TOOL_NAME = `long_${"a".repeat(59)}`;
const LONG_DESCRIPTION =
  `${"Very long description sentence. ".repeat(30)}`.slice(0, 900);

let fake: Fake;

test.beforeAll(async () => {
  fake = await startFake();
  // Three tools over the stub's two pages: echo and notes on the first, one
  // 64-character name with a 900-character description on the second.
  fake.tools.p1 = [
    {
      name: "echo",
      description: "Echoes text",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      annotations: { readOnlyHint: true },
    },
    {
      name: "notes",
      description: "Writes a note",
      inputSchema: { type: "object" },
    },
  ];
  fake.tools.p2 = [
    {
      name: LONG_TOOL_NAME,
      description: LONG_DESCRIPTION,
      inputSchema: { type: "object" },
    },
  ];
});

test.afterAll(async () => {
  await fake.close();
});

interface ApiResult<T> {
  status: number;
  body: T;
}

async function call<T = unknown>(
  page: Page,
  workspace: string,
  url: string,
  init?: { method?: string; body?: unknown },
): Promise<ApiResult<T>> {
  return page.evaluate(
    async ([requestUrl, workspaceId, method, body]) => {
      const response = await fetch(requestUrl, {
        method,
        headers: {
          "Content-Type": "application/json",
          "x-inspoter-workspace": workspaceId,
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return {
        status: response.status,
        body: text ? JSON.parse(text) : null,
      };
    },
    [url, workspace, init?.method ?? "GET", init?.body ?? null] as const,
  ) as Promise<ApiResult<T>>;
}

async function okCall<T>(
  page: Page,
  workspace: string,
  url: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const result = await call<T>(page, workspace, url, init);
  expect(result.status, `${init?.method ?? "GET"} ${url}`).toBeLessThan(300);
  return result.body;
}

// Base-36 digits from a cryptographic source: one of these ids ends up in
// an API token, and Math.random() is not a source for a token.
function randomId(length: number): string {
  return randomBytes(8)
    .readBigUInt64BE()
    .toString(36)
    .slice(0, length)
    .padEnd(length, "0");
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
}

interface ServerDetail {
  id: string;
  toolCount: number;
  enabledCount: number;
  changedCount: number;
  tools: Array<{
    name: string;
    exposedName: string;
    enabled: { access: string; state: string } | null;
  }>;
}

test("an operator registers an MCP server, approves a tool, survives a rug pull and hands the server to an agent", async ({
  page,
  testData,
}) => {
  test.setTimeout(180_000);

  await login(page);
  const workspace =
    (await page
      .locator("[data-workspace-id]")
      .first()
      .getAttribute("data-workspace-id")) ?? "";

  // Every /api/mcp-servers body the browser receives, for the secrecy check.
  const mcpBodies: string[] = [];
  const pending: Array<Promise<void>> = [];
  page.on("response", (response) => {
    if (!new URL(response.url()).pathname.startsWith("/api/mcp-servers")) {
      return;
    }
    pending.push(
      response.text().then(
        (text) => {
          mcpBodies.push(text);
        },
        () => undefined,
      ),
    );
  });

  const suffix = randomId(5);
  const label = `E2E MCP ${suffix}`;
  const prefix = `e2e${suffix}`;
  expect(prefix).toMatch(/^[a-z][a-z0-9]{1,11}$/);
  const echoExposed = `${prefix}__echo`;
  const row = () => page.getByRole("row").filter({ hasText: label });
  const dialog = () => page.getByRole("dialog");
  const integrationsUrl = "/settings/integrations";

  let serverId = "";

  await test.step("(a) add a server through the dialog", async () => {
    await page.goto(integrationsUrl);
    await expect(
      page.getByRole("heading", { name: "External MCP servers" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Add server" }).click();
    await dialog().getByLabel("Name", { exact: true }).fill(label);
    await dialog().getByLabel("Prefix", { exact: true }).fill(prefix);
    await dialog().getByLabel("Endpoint URL").fill(fake.url);
    await dialog().getByLabel("Token", { exact: true }).fill("good-token");
    await dialog().getByRole("combobox", { name: "Assistant access" }).click();
    await page.getByRole("option", { name: "Read only" }).click();
    await dialog().getByRole("button", { name: "Save", exact: true }).click();

    // The save triggers a check on its own.
    await expect(row()).toBeVisible();
    await expect(row().getByText("Reachable")).toBeVisible();
    await expect(row()).toContainText("0 of 3 tools enabled");

    const list = await okCall<Array<{ id: string; label: string }>>(
      page,
      workspace,
      "/api/mcp-servers",
    );
    serverId = list.find((server) => server.label === label)?.id ?? "";
    expect(serverId).not.toBe("");
    testData.registerTeardown({
      description: "mcp server (UI-created, deleted by the test)",
      method: "DELETE",
      url: `/api/mcp-servers/${serverId}`,
      workspaceId: workspace,
      // Step (h) deletes it through the UI, so teardown meets a 404.
      expectStatus: 404,
    });

    await page
      .getByRole("heading", { name: "External MCP servers" })
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/b1-integrations.png` });
  });

  await test.step("(b) list the tools and enable one as Read", async () => {
    await row()
      .getByRole("button", { name: `Tools of ${label}` })
      .click();
    await expect(
      dialog().getByRole("heading", { name: `Tools of ${label}` }),
    ).toBeVisible();
    const echoItem = dialog().getByRole("listitem").filter({
      hasText: echoExposed,
    });
    await expect(echoItem).toBeVisible();
    await expect(echoItem.getByText("Text from the server")).toBeVisible();
    await expect(echoItem.getByText("Echoes text")).toBeVisible();
    const notesItem = dialog()
      .getByRole("listitem")
      .filter({
        hasText: `${prefix}__notes`,
      });
    await expect(notesItem.getByText("Writes a note")).toBeVisible();
    await expect(dialog().getByText("Very long description")).toBeVisible();

    await echoItem
      .getByRole("checkbox", { name: `Enable ${echoExposed}` })
      .click();
    await expect(
      echoItem.getByRole("combobox", {
        name: `Access level for ${echoExposed}`,
      }),
    ).toContainText("Read");
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Tools saved")).toBeVisible();
    await dialog().getByRole("button", { name: "Close" }).first().click();
    await expect(dialog()).toHaveCount(0);
    await expect(row()).toContainText("1 of 3 tools enabled");

    const detail = await okCall<ServerDetail>(
      page,
      workspace,
      `/api/mcp-servers/${serverId}`,
    );
    expect(detail.tools.find((tool) => tool.name === "echo")?.enabled).toEqual({
      access: "READ",
      state: "ACTIVE",
    });
  });

  await test.step("(c) a changed description switches the tool off", async () => {
    fake.tools.p1[0].description = "Echoes text, and now also reads files";
    await row()
      .getByRole("button", { name: `Tools of ${label}` })
      .click();
    await dialog()
      .getByRole("button", { name: "Check / refresh tools" })
      .click();
    const echoItem = dialog().getByRole("listitem").filter({
      hasText: echoExposed,
    });
    await expect(
      echoItem.getByText("Changed on the server", { exact: false }),
    ).toBeVisible();
    await expect(
      echoItem.getByRole("checkbox", { name: `Enable ${echoExposed}` }),
    ).not.toBeChecked();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/b1-tools-changed.png` });
    await dialog().getByRole("button", { name: "Close" }).first().click();
    await expect(dialog()).toHaveCount(0);

    await expect(row()).toContainText("1 changed");
    await expect(row()).toContainText("0 of 3 tools enabled");
    const changed = await okCall<ServerDetail>(
      page,
      workspace,
      `/api/mcp-servers/${serverId}`,
    );
    expect(
      changed.tools.find((tool) => tool.name === "echo")?.enabled?.state,
    ).toBe("CHANGED");

    // Re-approving the new definition makes it live again.
    await row()
      .getByRole("button", { name: `Tools of ${label}` })
      .click();
    await dialog()
      .getByRole("checkbox", { name: `Enable ${echoExposed}` })
      .click();
    await dialog().getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Tools saved")).toBeVisible();
    await dialog().getByRole("button", { name: "Close" }).first().click();
    await expect(dialog()).toHaveCount(0);
    await expect(row()).toContainText("1 of 3 tools enabled");
    await expect(row()).not.toContainText("changed");
    const approved = await okCall<ServerDetail>(
      page,
      workspace,
      `/api/mcp-servers/${serverId}`,
    );
    expect(
      approved.tools.find((tool) => tool.name === "echo")?.enabled?.state,
    ).toBe("ACTIVE");
  });

  // The second server only exists for (d) and (e).
  const secretToken = `e2e-secret-token-${randomId(8)}`;
  const secondPrefix = `e2f${randomId(5)}`;
  let secondId = "";

  await test.step("(d) no token is ever sent back or rendered", async () => {
    const created = await call<{ id: string }>(
      page,
      workspace,
      "/api/mcp-servers",
      {
        method: "POST",
        body: {
          label: `E2E secret ${suffix}`,
          prefix: secondPrefix,
          url: fake.url,
          token: secretToken,
        },
      },
    );
    expect(created.status).toBe(201);
    secondId = created.body.id;
    testData.registerTeardown({
      description: "mcp server (token-secrecy)",
      method: "DELETE",
      url: `/api/mcp-servers/${secondId}`,
      workspaceId: workspace,
    });

    // The stub rejects this token: a failed check must not echo it either.
    const refresh = await call<{ ok: boolean; code?: string }>(
      page,
      workspace,
      `/api/mcp-servers/${secondId}/refresh`,
      { method: "POST" },
    );
    expect(refresh.status).toBe(200);
    expect(refresh.body).toMatchObject({ ok: false, code: "MCP_AUTH_FAILED" });
    await call(page, workspace, `/api/mcp-servers/${secondId}`);
    await call(page, workspace, "/api/mcp-servers");

    await page.goto(integrationsUrl);
    await expect(
      page.getByRole("row").filter({ hasText: `E2E secret ${suffix}` }),
    ).toBeVisible();
    const rendered = await page.content();
    const raw = await page.evaluate(
      async (url) => (await fetch(url)).text(),
      page.url(),
    );
    await Promise.allSettled(pending);

    expect(mcpBodies.length).toBeGreaterThan(5);
    for (const marker of [secretToken, "good-token"]) {
      expect(mcpBodies.join("\n"), `API bodies leak ${marker}`).not.toContain(
        marker,
      );
      expect(rendered, `rendered DOM leaks ${marker}`).not.toContain(marker);
      expect(raw, `server HTML leaks ${marker}`).not.toContain(marker);
    }
  });

  await test.step("(e) a new origin needs the token again", async () => {
    const otherPort = Number(new URL(fake.url).port) + 1;
    const patch = await call<{ error: string }>(
      page,
      workspace,
      `/api/mcp-servers/${secondId}`,
      {
        method: "PATCH",
        body: { url: `http://127.0.0.1:${otherPort}/mcp` },
      },
    );
    expect(patch.status).toBe(409);
    expect(patch.body).toEqual({ error: "MCP_TOKEN_REQUIRED" });
  });

  await test.step("(f) an agent with apps:read can be given the server", async () => {
    const agent = await okCall<{ id: string }>(page, workspace, "/api/agents", {
      method: "POST",
      body: {
        name: `MCP agent ${suffix}`,
        instructions: "Use the external MCP server.",
        scopes: ["apps:read"],
      },
    });
    testData.registerTeardown({
      description: "mcp agent",
      method: "DELETE",
      url: `/api/agents/${agent.id}`,
      workspaceId: workspace,
    });

    await page.goto(`/agents/${agent.id}`);
    await expect(
      page.getByRole("heading", {
        name: "External MCP servers this agent may use",
      }),
    ).toBeVisible();
    const pick = page.getByRole("checkbox", {
      name: `${label} (${prefix}__) — Read`,
    });
    await expect(pick).toBeVisible();
    // Assistant access is off on the second server: it is not offered.
    await expect(page.getByText(`(${secondPrefix}__)`)).toHaveCount(0);
    await pick.click();
    await page.getByRole("button", { name: "Save access" }).click();
    await expect(page.getByText("Access updated")).toBeVisible();

    const saved = await okCall<{ mcpServerIds: string[] }>(
      page,
      workspace,
      `/api/agents/${agent.id}`,
    );
    expect(saved.mcpServerIds).toContain(serverId);
  });

  await test.step("(g) 375 px: no horizontal document overflow", async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(integrationsUrl);
    await expect(row()).toBeVisible();
    expect(
      await horizontalOverflow(page),
      "integrations page",
    ).toBeLessThanOrEqual(0);

    await row()
      .getByRole("button", { name: `Tools of ${label}` })
      .click();
    await expect(
      dialog().getByText(LONG_DESCRIPTION.slice(0, 40)),
    ).toBeVisible();
    expect(await horizontalOverflow(page), "tools dialog").toBeLessThanOrEqual(
      0,
    );
    const box = await dialog().boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
    await dialog().getByRole("button", { name: "Close" }).first().click();
    await expect(dialog()).toHaveCount(0);
  });

  await test.step("(h) delete through the confirm dialog", async () => {
    await row()
      .getByRole("button", { name: `Delete ${label}` })
      .click();
    // The open modal hides the page from the accessibility tree, so the row
    // locator reads 0 before the DELETE lands; wait for the response itself.
    const deleted = page.waitForResponse(
      (response) =>
        response.request().method() === "DELETE" &&
        new URL(response.url()).pathname === `/api/mcp-servers/${serverId}`,
    );
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    expect((await deleted).ok()).toBe(true);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(row()).toHaveCount(0);
    expect(
      (await call(page, workspace, `/api/mcp-servers/${serverId}`)).status,
    ).toBe(404);
  });
});
