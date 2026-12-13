// @vitest-environment jsdom

import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { RunDetailView } from "@/components/agents/run-detail-view";
import type { AgentRunDetail } from "@/lib/services/agent-runs";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function makeRun(
  integrations: AgentRunDetail["integrations"],
  mcp: AgentRunDetail["mcp"] = [],
): AgentRunDetail {
  return {
    id: "run-1",
    agentName: "Helper",
    status: "SUCCEEDED",
    startedAt: null,
    stepCount: 0,
    totalTokens: 0,
    input: null,
    lastError: null,
    summary: "Done",
    steps: [],
    scopes: [],
    integrations,
    mcp,
  } as unknown as AgentRunDetail;
}

function renderRun(
  integrations: AgentRunDetail["integrations"],
  mcp: AgentRunDetail["mcp"] = [],
) {
  return renderWithIntl(
    <RunDetailView run={makeRun(integrations, mcp)} backHref="/agents/runs" />,
  );
}

describe("run detail: apps this run could use", () => {
  it("is hidden when the run captured no connections", () => {
    renderRun([]);
    expect(
      screen.queryByText("Apps this run could use"),
    ).not.toBeInTheDocument();
  });

  it("shows label, app name and access level", () => {
    renderRun([
      { id: "c1", app: "SEERR", label: "Test Seerr", access: "WRITE" },
    ]);
    expect(screen.getByText("Apps this run could use")).toBeInTheDocument();
    const row = screen.getByText("Test Seerr").closest("li");
    expect(row).not.toBeNull();
    expect(within(row!).getByText("(Seerr)")).toBeInTheDocument();
    expect(within(row!).getByText("Read and write")).toBeInTheDocument();
  });

  it("lists external MCP servers with their tools and access", () => {
    renderRun(
      [],
      [
        {
          serverId: "s1",
          label: "DueNoted",
          access: "READ",
          tools: [
            { exposedName: "duenoted__list_tasks", access: "READ" },
            { exposedName: "duenoted__add_task", access: "WRITE" },
          ],
        },
      ],
    );
    expect(screen.getByText("External MCP servers")).toBeInTheDocument();
    const header = screen.getByText("DueNoted").parentElement;
    expect(within(header!).getByText("Read")).toBeInTheDocument();
    const read = screen.getByText("duenoted__list_tasks").closest("li");
    expect(within(read!).getByText("Read")).toBeInTheDocument();
    const write = screen.getByText("duenoted__add_task").closest("li");
    expect(within(write!).getByText("Write")).toBeInTheDocument();
  });

  it("shows apps and MCP servers together", () => {
    renderRun(
      [{ id: "c1", app: "SEERR", label: "Test Seerr", access: "READ" }],
      [{ serverId: "s1", label: "DueNoted", access: "READ", tools: [] }],
    );
    expect(screen.getByText("Apps this run could use")).toBeInTheDocument();
    expect(screen.getByText("Test Seerr")).toBeInTheDocument();
    expect(screen.getByText("External MCP servers")).toBeInTheDocument();
    expect(screen.getByText("DueNoted")).toBeInTheDocument();
  });

  it("is hidden when both lists are empty", () => {
    renderRun([], []);
    expect(screen.queryByText("External MCP servers")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Apps this run could use"),
    ).not.toBeInTheDocument();
  });

  it("sorts rows by label", () => {
    renderRun([
      { id: "c2", app: "RADARR", label: "Zeta", access: "READ" },
      { id: "c1", app: "SONARR", label: "Alpha", access: "READ" },
    ]);
    const labels = screen
      .getAllByRole("listitem")
      .map((li) => li.querySelector("span")?.textContent);
    expect(labels).toEqual(["Alpha", "Zeta"]);
  });
});
