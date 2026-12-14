// @vitest-environment jsdom

import { NextIntlClientProvider } from "next-intl";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { enMessages } from "@/i18n/messages";
import {
  AgentDialog,
  type AgentDialogState,
} from "@/components/agents/agent-dialog";
import { ApiError } from "@/components/agents/api";
import type { AgentDetail } from "@/lib/services/agents";

// FR-AGT-007, AC-AGT-019: resuming an agent that has an unreviewed token edit
// answers 409 until the operator confirms; the confirmed retry carries the
// date of the edit the screen showed.

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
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
    agentsApi: { ...actual.agentsApi, update: mocks.update },
  };
});

const EDIT_AT = "2026-12-01T10:00:00.123Z";
const UNREVIEWED = new ApiError("Unreviewed", {
  code: "AGENT_TOKEN_EDIT_UNREVIEWED",
});

function makeAgent(pending: boolean | null): AgentDetail {
  return {
    id: "agent-1",
    name: "Paused helper",
    description: null,
    scopes: [],
    appConnectionIds: [],
    mcpServerIds: [],
    isActive: false,
    reportOnCompletion: false,
    skillCount: 0,
    lastRunAt: null,
    updatedAt: new Date("2026-12-01T10:00:00Z"),
    tokenPromptEdit:
      pending === null
        ? null
        : { tokenId: "tok-1", at: new Date(EDIT_AT), pending },
    instructions: "Do things",
    maxSteps: 8,
    maxTokens: 20000,
    timeoutSeconds: 300,
    skills: [],
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
}

// The dialog seeds its fields when `state` changes, so it is opened by a
// rerender, the way the card opens it.
function renderDialog(agent: AgentDetail) {
  const onSaved = vi.fn();
  const onOpenChange = vi.fn();
  const element = (state: AgentDialogState | null) => (
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
      <AgentDialog
        state={state}
        onOpenChange={onOpenChange}
        onSaved={onSaved}
      />
    </NextIntlClientProvider>
  );
  const view = render(element(null));
  view.rerender(element({ mode: "edit", agent }));
  return { onSaved, onOpenChange };
}

async function resume() {
  await userEvent.click(screen.getByRole("checkbox", { name: "Active" }));
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
}

describe("agent dialog: unreviewed token edit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("saves without a prompt when the server does not object", async () => {
    mocks.update.mockResolvedValue({});
    const { onSaved } = renderDialog(makeAgent(true));

    await resume();

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][1]).not.toHaveProperty(
      "acknowledgeTokenEdit",
    );
    expect(
      screen.queryByText("This agent has an unreviewed token edit"),
    ).not.toBeInTheDocument();
  });

  it("asks on a 409 and retries with the acknowledgement and the shown date", async () => {
    mocks.update.mockRejectedValueOnce(UNREVIEWED).mockResolvedValueOnce({});
    const { onSaved } = renderDialog(makeAgent(true));

    await resume();

    expect(
      await screen.findByText("This agent has an unreviewed token edit"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/This agent runs instructions an API token wrote/),
    ).toBeInTheDocument();
    // The confirmation shows the edit date that the retry will acknowledge.
    expect(screen.getByTestId("token-edit-when")).toHaveTextContent(
      /^Token edit of Dec 1, 2026/,
    );
    expect(mocks.update).toHaveBeenCalledTimes(1);

    await userEvent.click(
      screen.getByRole("button", { name: "Continue anyway" }),
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(mocks.update.mock.calls[1][0]).toBe("agent-1");
    expect(mocks.update.mock.calls[1][1]).toMatchObject({
      isActive: true,
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: EDIT_AT,
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Agent updated");
  });

  it("sends nothing more when the operator cancels the confirmation", async () => {
    mocks.update.mockRejectedValueOnce(UNREVIEWED);
    const { onSaved } = renderDialog(makeAgent(true));

    await resume();
    await screen.findByText("This agent has an unreviewed token edit");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(
        screen.queryByText("This agent has an unreviewed token edit"),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("toasts, reloads and closes when the acknowledged retry is refused too", async () => {
    mocks.update.mockRejectedValue(UNREVIEWED);
    const { onSaved, onOpenChange } = renderDialog(makeAgent(true));

    await resume();
    await userEvent.click(
      await screen.findByRole("button", { name: "Continue anyway" }),
    );

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "The token changed this agent again. The latest version is loaded; review it before confirming.",
      ),
    );
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("reloads without a prompt when the screen knew of no pending edit", async () => {
    mocks.update.mockRejectedValue(UNREVIEWED);
    const { onSaved, onOpenChange } = renderDialog(makeAgent(false));

    await resume();

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("This agent has an unreviewed token edit"),
    ).not.toBeInTheDocument();
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("reports any other error the usual way", async () => {
    mocks.update.mockRejectedValue(new ApiError("Name taken"));
    const { onSaved } = renderDialog(makeAgent(true));

    await resume();

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith("Name taken"),
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
