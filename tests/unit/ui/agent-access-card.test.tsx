// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { AgentDetailView } from "@/components/agents/agent-detail-view";
import type { AgentAppConnectionOption } from "@/components/agents/agent-apps-field";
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

const CONNECTIONS: AgentAppConnectionOption[] = [
  { id: "seerr", app: "SEERR", label: "Seerr", agentAccess: "WRITE" },
  { id: "radarr", app: "RADARR", label: "Radarr 4K", agentAccess: "READ" },
  { id: "old", app: "SONARR", label: "Old Sonarr", agentAccess: "NONE" },
  { id: "hidden", app: "LIDARR", label: "Quiet Lidarr", agentAccess: "NONE" },
];

function makeAgent(overrides: Partial<AgentDetail> = {}): AgentDetail {
  return {
    id: "agent-1",
    name: "Helper",
    description: null,
    scopes: ["apps:read"],
    appConnectionIds: ["seerr", "old"],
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
  connections: AgentAppConnectionOption[] = CONNECTIONS,
) {
  return renderWithIntl(
    <AgentDetailView
      agent={agent}
      skills={[]}
      schedules={[]}
      appConnections={connections}
    />,
  );
}

describe("agent access card: apps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockResolvedValue({});
  });

  it("is hidden without the apps:read scope", () => {
    renderView(makeAgent({ scopes: [] }));
    expect(
      screen.queryByText("Apps this agent may use"),
    ).not.toBeInTheDocument();
  });

  it("lists open connections plus a selected one that is now Off", () => {
    renderView(makeAgent());
    expect(
      screen.getByRole("checkbox", { name: "Seerr (Seerr) — Read and write" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Radarr 4K (Radarr) — Read" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Old Sonarr (Sonarr) — Off" }),
    ).toBeChecked();
    expect(screen.queryByText(/Quiet Lidarr/)).not.toBeInTheDocument();
  });

  it("shows an empty state when no connection has access", () => {
    renderView(makeAgent({ appConnectionIds: [] }), [CONNECTIONS[3]]);
    expect(
      screen.getByText(/No app connection allows assistant access yet/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Open Settings → Integrations/),
    ).toBeInTheDocument();
  });

  it("saves scopes and the picked connection ids together", async () => {
    const user = userEvent.setup();
    renderView(makeAgent());
    await user.click(
      screen.getByRole("checkbox", { name: "Radarr 4K (Radarr) — Read" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Old Sonarr (Sonarr) — Off" }),
    );
    await user.click(screen.getByRole("button", { name: "Save access" }));

    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("agent-1", {
        scopes: ["apps:read"],
        appConnectionIds: ["seerr", "radarr"],
      }),
    );
  });
});
