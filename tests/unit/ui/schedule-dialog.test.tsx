// @vitest-environment jsdom

import { NextIntlClientProvider } from "next-intl";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { enMessages } from "@/i18n/messages";
import { ApiError } from "@/components/agents/api";
import {
  ScheduleDialog,
  type ScheduleDialogState,
} from "@/components/agents/schedule-dialog";
import type { AgentScheduleSummary } from "@/lib/services/agent-schedules";

// FR-AGT-007, AC-AGT-019: creating a schedule, or enabling a paused one, on an
// agent with an unreviewed token edit answers 409 until the operator confirms.

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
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
    agentSchedulesApi: {
      ...actual.agentSchedulesApi,
      create: mocks.create,
      update: mocks.update,
    },
  };
});

const EDIT_AT = "2026-12-01T10:00:00.123Z";
const PENDING = { at: new Date(EDIT_AT), pending: true };
const UNREVIEWED = new ApiError("Unreviewed", {
  code: "AGENT_TOKEN_EDIT_UNREVIEWED",
});
const CONFIRM_TITLE = "This agent has an unreviewed token edit";

const PAUSED: AgentScheduleSummary = {
  id: "sched-1",
  agentId: "agent-1",
  name: "Morning digest",
  kind: "DAILY",
  intervalSeconds: null,
  minuteOfDay: 540,
  daysOfWeek: [],
  timeZone: "UTC",
  input: null,
  isActive: false,
  nextRunAt: new Date("2026-12-02T09:00:00Z"),
  lastRunAt: null,
};

// The dialog seeds its fields when `state` changes, so it is opened by a
// rerender, the way the card opens it.
function renderDialog(
  state: ScheduleDialogState,
  tokenPromptEdit: {
    at: Date;
    pending: boolean;
    tokenName?: string;
  } | null = PENDING,
) {
  const onSaved = vi.fn();
  const onOpenChange = vi.fn();
  const element = (current: ScheduleDialogState | null) => (
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
      <ScheduleDialog
        agentId="agent-1"
        tokenPromptEdit={tokenPromptEdit}
        state={current}
        onOpenChange={onOpenChange}
        onSaved={onSaved}
      />
    </NextIntlClientProvider>
  );
  const view = render(element(null));
  view.rerender(element(state));
  return { onSaved, onOpenChange };
}

async function enableAndSave() {
  await userEvent.click(screen.getByRole("checkbox", { name: "Active" }));
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
}

describe("schedule dialog: unreviewed token edit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks when enabling is refused, then retries with the acknowledgement and date", async () => {
    mocks.update.mockRejectedValueOnce(UNREVIEWED).mockResolvedValueOnce({});
    const { onSaved } = renderDialog({ mode: "edit", schedule: PAUSED });

    await enableAndSave();
    expect(await screen.findByText(CONFIRM_TITLE)).toBeInTheDocument();
    // The confirmation shows the edit date that the retry will acknowledge.
    expect(screen.getByTestId("token-edit-when")).toHaveTextContent(
      /^Token edit of Dec 1, 2026/,
    );
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][2]).not.toHaveProperty(
      "acknowledgeTokenEdit",
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Continue anyway" }),
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(mocks.update.mock.calls[1].slice(0, 2)).toEqual([
      "agent-1",
      "sched-1",
    ]);
    expect(mocks.update.mock.calls[1][2]).toMatchObject({
      isActive: true,
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: EDIT_AT,
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Schedule updated");
  });

  it("asks when creating is refused, then retries with the acknowledgement", async () => {
    mocks.create.mockRejectedValueOnce(UNREVIEWED).mockResolvedValueOnce({});
    const { onSaved } = renderDialog({ mode: "create" });

    await userEvent.type(screen.getByLabelText("Name"), "Nightly");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Continue anyway" }),
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[1][1]).toMatchObject({
      name: "Nightly",
      acknowledgeTokenEdit: true,
      expectedTokenPromptEditAt: EDIT_AT,
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Schedule created");
  });

  it("does not retry when the operator cancels", async () => {
    mocks.update.mockRejectedValueOnce(UNREVIEWED);
    const { onSaved } = renderDialog({ mode: "edit", schedule: PAUSED });

    await enableAndSave();
    await screen.findByText(CONFIRM_TITLE);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.queryByText(CONFIRM_TITLE)).not.toBeInTheDocument(),
    );
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("toasts, reloads and closes when the acknowledged retry is refused too", async () => {
    mocks.update.mockRejectedValue(UNREVIEWED);
    const { onSaved, onOpenChange } = renderDialog({
      mode: "edit",
      schedule: PAUSED,
    });

    await enableAndSave();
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
    // Closed, so a second save cannot acknowledge a date only the banner shows.
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("names the token in the confirmation when the edit carries its name", async () => {
    mocks.update.mockRejectedValueOnce(UNREVIEWED);
    renderDialog(
      { mode: "edit", schedule: PAUSED },
      {
        ...PENDING,
        tokenName: "CI bot",
      },
    );

    await enableAndSave();

    expect(await screen.findByTestId("token-edit-when")).toHaveTextContent(
      /^Edit by token CI bot of Dec 1, 2026/,
    );
  });

  it("reloads without a prompt when the screen knew of no pending edit", async () => {
    mocks.update.mockRejectedValue(UNREVIEWED);
    const { onSaved } = renderDialog(
      { mode: "edit", schedule: PAUSED },
      { at: new Date(EDIT_AT), pending: false },
    );

    await enableAndSave();

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(CONFIRM_TITLE)).not.toBeInTheDocument();
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
