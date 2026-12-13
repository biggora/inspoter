// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { AgentDetailView } from "@/components/agents/agent-detail-view";
import type { AgentAppConnectionOption } from "@/components/agents/agent-apps-field";
import type { AgentMcpServerOption } from "@/components/agents/agent-mcp-servers-field";
import type { AgentDetail } from "@/lib/services/agents";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const WARNING = /reads text written by others/;

const CONNECTIONS: AgentAppConnectionOption[] = [
  { id: "seerr", app: "SEERR", label: "Seerr", agentAccess: "WRITE" },
  { id: "radarr", app: "RADARR", label: "Radarr 4K", agentAccess: "READ" },
];

const SERVERS: AgentMcpServerOption[] = [
  { id: "m1", label: "DueNoted", prefix: "duenoted", agentAccess: "WRITE" },
];

function renderView(overrides: Partial<AgentDetail>) {
  const agent = {
    id: "agent-1",
    name: "Helper",
    description: null,
    scopes: [],
    appConnectionIds: [],
    mcpServerIds: [],
    isActive: true,
    skills: [],
    ...overrides,
  } as unknown as AgentDetail;
  return renderWithIntl(
    <AgentDetailView
      agent={agent}
      skills={[]}
      schedules={[]}
      appConnections={CONNECTIONS}
      mcpServers={SERVERS}
    />,
  );
}

describe("agent access card: injection warning", () => {
  it("shows when it reads outsider text and can write to a WRITE app", () => {
    renderView({
      scopes: ["mail:read", "apps:read", "apps:write"],
      appConnectionIds: ["seerr"],
    });
    expect(screen.getByText(WARNING)).toBeInTheDocument();
  });

  it("shows for a WRITE MCP server too", () => {
    renderView({
      scopes: ["logs:read", "apps:read", "apps:write"],
      mcpServerIds: ["m1"],
    });
    expect(screen.getByText(WARNING)).toBeInTheDocument();
  });

  it("is hidden without an outsider-text read scope", () => {
    renderView({
      scopes: ["notes:read", "apps:read", "apps:write"],
      appConnectionIds: ["seerr"],
    });
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });

  it("is hidden without apps:write", () => {
    renderView({
      scopes: ["mail:read", "apps:read"],
      appConnectionIds: ["seerr"],
    });
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });

  it("is hidden when no selected connection or server can write", () => {
    renderView({
      scopes: ["messages:read", "apps:read", "apps:write"],
      appConnectionIds: ["radarr"],
    });
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });

  it("appears as soon as a writable connection is ticked", async () => {
    const user = userEvent.setup();
    renderView({
      scopes: ["mail:read", "apps:read", "apps:write"],
    });
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("checkbox", { name: "Seerr (Seerr) — Read and write" }),
    );
    expect(screen.getByText(WARNING)).toBeInTheDocument();
  });
});
