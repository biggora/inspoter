import type { Page } from "@playwright/test";
import { startFake, type Fake } from "../tests/helpers/mcp-stub-server";
import { expect, test } from "./fixtures/test";
import { login } from "./utils/auth";

// Slice B2 end to end: a MOCK-driven agent run calls a WRITE tool of an
// external MCP server twice with the same arguments. The journal must let one
// call through. The server is the loopback stub of the B1 spec; the MOCK
// script is selected by the [mock:mcp:<exposedName>:<text>] marker in the task
// (buildAgentMockTurns).

const SCREENSHOT =
  "C:/Users/biggora/AppData/Local/Temp/claude/s/597556126865/scratchpad/b2-run-detail.png";

let fake: Fake;

test.beforeAll(async () => {
  fake = await startFake();
});

test.afterAll(async () => {
  await fake.close();
});

async function api<T>(
  page: Page,
  workspace: string,
  url: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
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
      const payload = text ? JSON.parse(text) : null;
      if (!response.ok) {
        throw new Error(
          `${method} ${requestUrl} failed: ${response.status} ${text}`,
        );
      }
      return payload;
    },
    [url, workspace, init?.method ?? "GET", init?.body ?? null] as const,
  ) as Promise<T>;
}

function randomId(length: number): string {
  return Math.random()
    .toString(36)
    .slice(2, 2 + length)
    .padEnd(length, "0");
}

interface RunDetail {
  status: string;
  mcp: Array<{
    label: string;
    access: string;
    tools: Array<{ exposedName: string; access: string }>;
  }>;
  steps: Array<{
    kind: string;
    toolName: string | null;
    resultText: string | null;
    isError: boolean;
  }>;
}

test("an agent run calls an external MCP write tool twice and the journal sends it once", async ({
  page,
  testData,
}) => {
  test.setTimeout(90_000);

  await login(page);
  const workspace =
    (await page
      .locator("[data-workspace-id]")
      .first()
      .getAttribute("data-workspace-id")) ?? "";
  const suffix = randomId(5);
  const label = `E2E MCP run ${suffix}`;
  const prefix = `e2e${suffix}`;
  const exposedName = `${prefix}__echo`;
  const port = new URL(fake.url).port;

  const startRun = async (agentId: string): Promise<RunDetail> => {
    const run = await api<{ id: string }>(
      page,
      workspace,
      `/api/agents/${agentId}/run`,
      {
        method: "POST",
        body: { task: `Echo it [mock:mcp:${exposedName}:hello e2e]` },
      },
    );
    await expect
      .poll(
        async () =>
          (await api<RunDetail>(page, workspace, `/api/agents/runs/${run.id}`))
            .status,
        { timeout: 40_000, intervals: [1_000] },
      )
      .toMatch(/^(SUCCEEDED|FAILED|CANCELLED)$/);
    runIds.push(run.id);
    return api<RunDetail>(page, workspace, `/api/agents/runs/${run.id}`);
  };
  const runIds: string[] = [];

  // Teardown runs in reverse registration order.
  const credential = await api<{ id: string }>(
    page,
    workspace,
    "/api/credentials",
    {
      method: "POST",
      body: {
        provider: "OPENAI_COMPATIBLE",
        label: `mcp-e2e-${suffix}`,
        baseUrl: "http://127.0.0.1:9/v1",
        model: "mock-model",
        apiKey: "mock-key",
        mode: "MOCK",
      },
    },
  );
  testData.registerTeardown({
    description: "mock credential",
    method: "DELETE",
    url: `/api/credentials/${credential.id}`,
    workspaceId: workspace,
  });

  const server = await api<{ id: string }>(
    page,
    workspace,
    "/api/mcp-servers",
    {
      method: "POST",
      body: {
        label,
        prefix,
        url: fake.url,
        token: "good-token",
        agentAccess: "WRITE",
      },
    },
  );
  testData.registerTeardown({
    description: "mcp server",
    method: "DELETE",
    url: `/api/mcp-servers/${server.id}`,
    workspaceId: workspace,
  });

  const refresh = await api<{ ok: boolean }>(
    page,
    workspace,
    `/api/mcp-servers/${server.id}/refresh`,
    { method: "POST" },
  );
  expect(refresh.ok).toBe(true);
  const catalog = await api<{
    tools: Array<{ name: string; schemaHash: string }>;
  }>(page, workspace, `/api/mcp-servers/${server.id}`);
  const echo = catalog.tools.find((tool) => tool.name === "echo");
  expect(echo).toBeDefined();
  await api(page, workspace, `/api/mcp-servers/${server.id}/tools`, {
    method: "PUT",
    body: {
      tools: [{ name: "echo", access: "WRITE", schemaHash: echo!.schemaHash }],
    },
  });

  const writer = await api<{ id: string }>(page, workspace, "/api/agents", {
    method: "POST",
    body: {
      name: `MCP writer ${suffix}`,
      instructions: "Echo the text through the external server.",
      scopes: ["apps:read", "apps:write"],
      mcpServerIds: [server.id],
    },
  });
  testData.registerTeardown({
    description: "mcp writer agent",
    method: "DELETE",
    url: `/api/agents/${writer.id}`,
    workspaceId: workspace,
  });
  const reader = await api<{ id: string }>(page, workspace, "/api/agents", {
    method: "POST",
    body: {
      name: `MCP reader ${suffix}`,
      instructions: "Echo the text through the external server.",
      scopes: ["apps:read"],
      mcpServerIds: [server.id],
    },
  });
  testData.registerTeardown({
    description: "mcp reader agent",
    method: "DELETE",
    url: `/api/agents/${reader.id}`,
    workspaceId: workspace,
  });

  await test.step("write run: the same call twice reaches the server once", async () => {
    const before = fake.count("tools/call");
    const detail = await startRun(writer.id);
    expect(detail.status).toBe("SUCCEEDED");

    const toolSteps = detail.steps.filter((step) => step.kind === "TOOL_CALL");
    expect(toolSteps.map((step) => step.toolName)).toEqual([
      exposedName,
      exposedName,
    ]);
    const first = JSON.parse(toolSteps[0].resultText ?? "");
    expect(first).toMatchObject({
      outcome: "done",
      posted: true,
      server: label,
      result: "echo: hello e2e",
    });
    const second = JSON.parse(toolSteps[1].resultText ?? "");
    expect(second).toMatchObject({
      outcome: "already_done_in_earlier_attempt",
      posted: false,
      server: label,
    });

    // The key check: the stub saw exactly one call.
    expect(fake.count("tools/call") - before).toBe(1);
    expect(fake.call("echo")).toBeDefined();

    const runId = runIds[0];
    const activity = await api<{
      items: Array<{
        action: string;
        entityType: string;
        entityId: string;
        operatorId: string;
      }>;
    }>(
      page,
      workspace,
      `/api/activity?action=tool_call&entityType=mcp_server&operatorId=${encodeURIComponent(`agent:${runId}`)}&pageSize=50`,
    );
    expect(activity.items).toHaveLength(1);
    expect(activity.items[0]).toMatchObject({
      action: "tool_call",
      entityType: "mcp_server",
      entityId: server.id,
    });

    // Neither the token nor the server's address reaches what operators read.
    const visible = JSON.stringify([detail, activity]);
    expect(visible).not.toContain("good-token");
    expect(visible).not.toContain(`:${port}`);

    await page.goto(`/agents/runs/${runId}`);
    await expect(
      page.getByText("External MCP servers", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    // Scoped to the server's entry: the steps list the tool name too.
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: label })
        .getByText(exposedName, { exact: true })
        .first(),
    ).toBeVisible();
    await page.screenshot({ path: SCREENSHOT, fullPage: true });
  });

  await test.step("read-only agent: the write tool is not offered", async () => {
    const before = fake.count("tools/call");
    const detail = await startRun(reader.id);
    expect(detail.status).toBe("SUCCEEDED");
    expect(
      detail.steps.filter((step) => step.kind === "TOOL_CALL"),
      JSON.stringify(detail.steps),
    ).toHaveLength(0);
    const offered = detail.mcp.flatMap((entry) =>
      entry.tools.map((tool) => tool.exposedName),
    );
    expect(offered).not.toContain(exposedName);
    expect(fake.count("tools/call") - before).toBe(0);
  });
});
