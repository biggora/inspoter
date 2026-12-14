// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { AgentDetailView } from "@/components/agents/agent-detail-view";
import { ApiError } from "@/components/agents/api";
import type { AgentDetail } from "@/lib/services/agents";

// FR-AGT-007, AC-AGT-019: the card says when an API token changed the
// instructions and nobody has reviewed them, and "Mark reviewed" names the
// edit the screen showed.

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  reviewTokenEdit: vi.fn(),
  refresh: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }),
  Link: ({ children }: { children: unknown }) => children,
}));

vi.mock("@/components/agents/api", async (importActual) => {
  const actual = await importActual<typeof import("@/components/agents/api")>();
  return {
    ...actual,
    agentsApi: {
      ...actual.agentsApi,
      update: mocks.update,
      reviewTokenEdit: mocks.reviewTokenEdit,
    },
  };
});

const EDIT_AT = "2026-12-01T10:00:00.123Z";

function makeAgent(
  edit: AgentDetail["tokenPromptEdit"] = {
    tokenId: "tok-1",
    tokenName: "CI writer",
    at: new Date(EDIT_AT),
    pending: true,
  },
): AgentDetail {
  return {
    id: "agent-1",
    name: "Helper",
    description: null,
    scopes: ["logs:read"],
    appConnectionIds: [],
    mcpServerIds: [],
    isActive: true,
    reportOnCompletion: false,
    skillCount: 0,
    lastRunAt: null,
    updatedAt: new Date("2026-12-01T10:00:00Z"),
    tokenPromptEdit: edit,
    instructions: "Do things",
    maxSteps: 8,
    maxTokens: 20000,
    timeoutSeconds: 300,
    skills: [],
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function renderView(agent: AgentDetail) {
  return renderWithIntl(
    <AgentDetailView
      agent={agent}
      skills={[]}
      schedules={[]}
      appConnections={[]}
    />,
  );
}

const BANNER = { name: "Unreviewed API token edit" };

describe("agent card: unreviewed token edit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the notice with the token's name and the date", () => {
    renderView(makeAgent());

    const banner = screen.getByRole("status", BANNER);
    expect(banner).toHaveTextContent(
      "Instructions changed by token CI writer on Dec 1, 2026, 10:00 AM, not reviewed",
    );
    expect(
      screen.getByRole("button", { name: "Mark reviewed" }),
    ).toBeInTheDocument();
  });

  it("says an API token when the token is gone", () => {
    renderView(
      makeAgent({
        tokenId: "tok-gone",
        tokenName: null,
        at: new Date(EDIT_AT),
        pending: true,
      }),
    );

    expect(screen.getByRole("status", BANNER)).toHaveTextContent(
      "Instructions changed by an API token on Dec 1, 2026, 10:00 AM, not reviewed",
    );
  });

  it("shows no notice once reviewed, or when no token ever edited it", () => {
    const { unmount } = renderView(
      makeAgent({
        tokenId: "tok-1",
        tokenName: "CI writer",
        at: new Date(EDIT_AT),
        pending: false,
      }),
    );
    expect(screen.queryByRole("status", BANNER)).not.toBeInTheDocument();
    unmount();

    renderView(makeAgent(null));
    expect(screen.queryByRole("status", BANNER)).not.toBeInTheDocument();
  });

  it("tells the operator that tokens may edit the agent, on the access card", () => {
    renderView(makeAgent(null));

    expect(
      screen.getByText(/API tokens can edit this agent within their own/),
    ).toBeInTheDocument();
  });

  it("marks reviewed with the date the screen showed, then reloads", async () => {
    mocks.reviewTokenEdit.mockResolvedValue({});
    renderView(makeAgent());

    await userEvent.click(
      screen.getByRole("button", { name: "Mark reviewed" }),
    );

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    expect(mocks.reviewTokenEdit).toHaveBeenCalledWith("agent-1", EDIT_AT);
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Marked as reviewed");
  });

  it("toasts and reloads when the token wrote again before the review", async () => {
    mocks.reviewTokenEdit.mockRejectedValue(
      new ApiError("Unreviewed", { code: "AGENT_TOKEN_EDIT_UNREVIEWED" }),
    );
    renderView(makeAgent());

    await userEvent.click(
      screen.getByRole("button", { name: "Mark reviewed" }),
    );

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "The token changed this agent again. The latest version is loaded; review it before confirming.",
      ),
    );
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it("asks before widening access, and retries with the date", async () => {
    mocks.update
      .mockRejectedValueOnce(
        new ApiError("Unreviewed", { code: "AGENT_TOKEN_EDIT_UNREVIEWED" }),
      )
      .mockResolvedValueOnce({});
    renderView(makeAgent());

    await userEvent.click(screen.getByRole("button", { name: "Save access" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Continue anyway" }),
    );

    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
    expect(mocks.update.mock.calls[1][1]).toMatchObject({
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: EDIT_AT,
    });
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Access updated"),
    );
  });
});
