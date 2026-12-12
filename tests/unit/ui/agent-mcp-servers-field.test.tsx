// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { AgentDetailView } from "@/components/agents/agent-detail-view";
import type { AgentMcpServerOption } from "@/components/agents/agent-mcp-servers-field";
import type { AgentDetail } from "@/lib/services/agents";

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/components/agents/api", async (importActual) => {
  const actual = await importActual<typeof import("@/components/agents/api")>();
  return {
    ...actual,
    agentsApi: { ...actual.agentsApi, update: mocks.update },
  };
});

const SERVERS: AgentMcpServerOption[] = [
  { id: "docs", label: "Docs", prefix: "docs", agentAccess: "READ" },
  { id: "ops", label: "Ops", prefix: "ops", agentAccess: "WRITE" },
  { id: "old", label: "Old", prefix: "old", agentAccess: "NONE" },
  { id: "quiet", label: "Quiet", prefix: "quiet", agentAccess: "NONE" },
];

function makeAgent(overrides: Partial<AgentDetail> = {}): AgentDetail {
  return {
    id: "agent-1",
    name: "Helper",
    description: null,
    scopes: ["apps:read"],
    appConnectionIds: [],
    mcpServerIds: ["docs", "old"],
    isActive: true,
    reportOnCompletion: false,
    lastRunAt: null,
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    instructions: "Do things",
    maxSteps: 10,
    maxTokens: 1000,
    timeoutSeconds: 60,
    skills: [],
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  } as AgentDetail;
}

function renderView(
  agent: AgentDetail,
  servers: AgentMcpServerOption[] = SERVERS,
) {
  return renderWithIntl(
    <AgentDetailView
      agent={agent}
      skills={[]}
      schedules={[]}
      appConnections={[]}
      mcpServers={servers}
    />,
  );
}

describe("agent access card: external MCP servers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockResolvedValue({});
  });

  it("is hidden without the apps:read scope", () => {
    renderView(makeAgent({ scopes: [] }));
    expect(
      screen.queryByText("External MCP servers this agent may use"),
    ).not.toBeInTheDocument();
  });

  it("lists open servers plus a selected one that is now Off", () => {
    renderView(makeAgent());
    expect(
      screen.getByRole("checkbox", { name: "Docs (docs__) — Read" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Ops (ops__) — Read and write" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Old (old__) — Off" }),
    ).toBeChecked();
    expect(screen.queryByText(/Quiet/)).not.toBeInTheDocument();
  });

  it("shows an empty state when no server allows access", () => {
    renderView(makeAgent({ mcpServerIds: [] }), [SERVERS[3]]);
    expect(
      screen.getByText(/No external MCP server allows assistant access yet/),
    ).toBeInTheDocument();
  });

  it("saves the picked server ids with the scopes", async () => {
    const user = userEvent.setup();
    renderView(makeAgent());
    await user.click(
      screen.getByRole("checkbox", { name: "Ops (ops__) — Read and write" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Old (old__) — Off" }),
    );
    await user.click(screen.getByRole("button", { name: "Save access" }));

    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("agent-1", {
        scopes: ["apps:read"],
        appConnectionIds: [],
        mcpServerIds: ["docs", "ops"],
      }),
    );
  });
});
