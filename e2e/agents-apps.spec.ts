import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test";
import { login } from "./utils/auth";

// The app-tools write path end to end: a MOCK-driven agent run checks a title
// on a Seerr stub and then requests it. The stub is the only "app" involved —
// it listens on loopback, so no live Seerr is ever contacted. The MOCK script
// is selected by the [mock:apps:<connectionId>:<tmdbId>] marker in the task
// (buildAgentMockTurns).

interface Recorded {
  method: string;
  path: string;
  body: string;
  apiKey: string | undefined;
}

const TMDB_ID = 438631;
const requests: Recorded[] = [];
let stub: Server;
let stubUrl = "";

test.beforeAll(async () => {
  stub = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0];
      const method = req.method ?? "";
      requests.push({
        method,
        path,
        body: Buffer.concat(chunks).toString("utf8"),
        apiKey: req.headers["x-api-key"] as string | undefined,
      });
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (method === "GET" && path === "/api/v1/auth/me") {
        return send(200, { id: 1 });
      }
      if (method === "GET" && path === `/api/v1/movie/${TMDB_ID}`) {
        return send(200, {
          id: TMDB_ID,
          title: "Dune",
          releaseDate: "2021-09-15",
        });
      }
      if (method === "POST" && path === "/api/v1/request") {
        return send(201, {
          id: 7,
          status: 2,
          type: "movie",
          requestedBy: { email: "op@example.com", plexToken: "secret-token" },
          media: { tmdbId: TMDB_ID },
        });
      }
      send(404, { message: "not found" });
    });
  });
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => stub.close(() => resolve()));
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
      const payload = response.status === 204 ? null : await response.json();
      if (!response.ok) {
        throw new Error(
          `${method} ${requestUrl} failed: ${response.status} ${JSON.stringify(payload)}`,
        );
      }
      return payload;
    },
    [url, workspace, init?.method ?? "GET", init?.body ?? null] as const,
  ) as Promise<T>;
}

interface RunDetail {
  status: string;
  summary: string | null;
  integrations: Array<{ id: string; access: string }>;
  steps: Array<{
    kind: string;
    toolName: string | null;
    resultText: string | null;
    isError: boolean;
  }>;
}

test("an agent run checks a title and requests it through the Seerr tools", async ({
  page,
  testData,
}) => {
  // The scheduler picks the queued run up on its next tick.
  test.setTimeout(60_000);
  requests.length = 0;

  await login(page);
  const workspace =
    (await page
      .locator("[data-workspace-id]")
      .first()
      .getAttribute("data-workspace-id")) ?? "";
  // Date.now() keeps the suffix different on every run: a stable one leaves
  // rows behind after a failed run and the next run trips on duplicates.
  const suffix = `${Date.now()}`;

  // Teardown runs in reverse registration order.
  const credential = await api<{ id: string }>(
    page,
    workspace,
    "/api/credentials",
    {
      method: "POST",
      body: {
        provider: "OPENAI_COMPATIBLE",
        label: `apps-e2e-${suffix}`,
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

  const connectionLabel = `Seerr stub ${suffix}`;
  const connection = await api<{ id: string }>(
    page,
    workspace,
    "/api/app-connections",
    {
      method: "POST",
      body: {
        app: "SEERR",
        label: connectionLabel,
        baseUrl: stubUrl,
        apiKey: "e2e-test-key",
        agentAccess: "WRITE",
      },
    },
  );
  testData.registerTeardown({
    description: "seerr stub connection",
    method: "DELETE",
    url: `/api/app-connections/${connection.id}`,
    workspaceId: workspace,
  });

  const agent = await api<{ id: string }>(page, workspace, "/api/agents", {
    method: "POST",
    body: {
      name: `Apps agent ${suffix}`,
      instructions: "Request the title when it is not known yet.",
      scopes: ["apps:read", "apps:write"],
      appConnectionIds: [connection.id],
    },
  });
  testData.registerTeardown({
    description: "apps agent",
    method: "DELETE",
    url: `/api/agents/${agent.id}`,
    workspaceId: workspace,
  });

  const run = await api<{ id: string }>(
    page,
    workspace,
    `/api/agents/${agent.id}/run`,
    {
      method: "POST",
      body: {
        task: `Get Dune [mock:apps:${connection.id}:${TMDB_ID}]`,
      },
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

  const detail = await api<RunDetail>(
    page,
    workspace,
    `/api/agents/runs/${run.id}`,
  );
  expect(detail.status).toBe("SUCCEEDED");

  const toolSteps = detail.steps.filter((step) => step.kind === "TOOL_CALL");
  expect(
    toolSteps.map((step) => [step.toolName, step.isError]),
    JSON.stringify(toolSteps),
  ).toEqual([
    ["seerr_media_status", false],
    ["seerr_request_create", false],
  ]);

  // Exactly one request left the dashboard for the write endpoint.
  const posts = requests.filter(
    (entry) => entry.method === "POST" && entry.path === "/api/v1/request",
  );
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0].body)).toEqual({
    mediaType: "movie",
    mediaId: TMDB_ID,
  });
  expect(posts[0].apiKey).toBe("e2e-test-key");

  // The stub's response carried an email and a token; neither may reach the
  // transcript the operator (and later the model) reads.
  for (const step of detail.steps) {
    expect(step.resultText ?? "").not.toContain("op@example.com");
    expect(step.resultText ?? "").not.toContain("secret-token");
  }

  expect(detail.integrations.map((app) => [app.id, app.access])).toEqual([
    [connection.id, "WRITE"],
  ]);

  const activity = await api<{
    items: Array<{ action: string; entityId: string; entityLabel: string }>;
  }>(
    page,
    workspace,
    "/api/activity?action=request&entityType=app_connection&pageSize=50",
  );
  const rows = activity.items.filter((item) => item.entityId === connection.id);
  expect(rows).toHaveLength(1);
  expect(rows[0].entityLabel).toBe(connectionLabel);

  await page.goto(`/agents/runs/${run.id}`);
  await expect(page.getByText("Apps this run could use")).toBeVisible();
});
