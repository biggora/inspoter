// @vitest-environment jsdom

import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { RunDetailView } from "@/components/agents/run-detail-view";
import type { AgentRunDetail } from "@/lib/services/agent-runs";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function makeRun(integrations: AgentRunDetail["integrations"]): AgentRunDetail {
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
  } as unknown as AgentRunDetail;
}

function renderRun(integrations: AgentRunDetail["integrations"]) {
  return renderWithIntl(
    <RunDetailView run={makeRun(integrations)} backHref="/agents/runs" />,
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
