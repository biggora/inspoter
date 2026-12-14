// @vitest-environment jsdom

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { ChatsView } from "@/components/agents/chats-view";
import type { AgentConversationDetail } from "@/lib/services/agent-conversations";
import type { AgentSummary } from "@/lib/services/agents";

// FR-AGT-007, AC-AGT-019: the chat says when the agent it talks to runs
// instructions an API token changed and nobody reviewed. It informs; it never
// blocks, and it follows the agent as the selector or the conversation moves.

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }),
  Link: ({
    children,
    href,
    className,
  }: {
    children: React.ReactNode;
    href: string;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/agents/api", async (importActual) => {
  const actual = await importActual<typeof import("@/components/agents/api")>();
  return {
    ...actual,
    agentConversationsApi: {
      ...actual.agentConversationsApi,
      update: mocks.update,
    },
  };
});

const EDIT_AT = new Date("2026-12-01T10:00:00.123Z");

function makeAgent(
  id: string,
  name: string,
  overrides: Partial<AgentSummary> = {},
): AgentSummary {
  return {
    id,
    name,
    description: null,
    scopes: [],
    appConnectionIds: [],
    mcpServerIds: [],
    isActive: true,
    reportOnCompletion: false,
    skillCount: 0,
    lastRunAt: null,
    updatedAt: new Date("2026-12-01T10:00:00Z"),
    tokenPromptEdit: null,
    ...overrides,
  };
}

const CLEAN = makeAgent("clean", "Clean agent");
const EDITED = makeAgent("edited", "Edited agent", {
  tokenPromptEdit: { tokenId: "tok-1", at: EDIT_AT, pending: true },
});
const REVIEWED = makeAgent("reviewed", "Reviewed agent", {
  tokenPromptEdit: { tokenId: "tok-1", at: EDIT_AT, pending: false },
});
const PAUSED_EDITED = makeAgent("paused", "Paused agent", {
  isActive: false,
  tokenPromptEdit: { tokenId: "tok-1", at: EDIT_AT, pending: true },
});

function conversationWith(agent: AgentSummary): AgentConversationDetail {
  return {
    id: "conv-1",
    title: "Weekly check",
    agentId: agent.id,
    agentName: agent.name,
    archivedAt: null,
    runs: [],
  } as unknown as AgentConversationDetail;
}

function renderChats(props: {
  agents: AgentSummary[];
  selected?: AgentConversationDetail | null;
  initialAgentId?: string;
}) {
  return renderWithIntl(
    <ChatsView
      conversations={[]}
      selected={props.selected ?? null}
      agents={props.agents}
      initialAgentId={props.initialAgentId}
    />,
  );
}

const BANNER = { name: "Unreviewed API token edit" };
const BANNER_TEXT =
  "This agent runs instructions an API token changed on Dec 1, 2026, 10:00 AM. They have not been reviewed.";

describe("chats view: unreviewed token edit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("warns in a new chat when the selected agent has a pending edit", () => {
    renderChats({ agents: [CLEAN, EDITED], initialAgentId: "edited" });

    const banner = screen.getByRole("status", BANNER);
    expect(banner).toHaveTextContent(BANNER_TEXT);
    expect(
      within(banner).getByRole("link", { name: "Open agent" }),
    ).toHaveAttribute("href", "/agents/edited");
  });

  it("shows nothing for an agent without an edit or with a reviewed one", () => {
    const { unmount } = renderChats({
      agents: [CLEAN, EDITED],
      initialAgentId: "clean",
    });
    expect(screen.queryByRole("status", BANNER)).not.toBeInTheDocument();
    unmount();

    renderChats({ agents: [REVIEWED], initialAgentId: "reviewed" });
    expect(screen.queryByRole("status", BANNER)).not.toBeInTheDocument();
  });

  it("follows the agent chosen in the selector of a new chat", async () => {
    renderChats({ agents: [CLEAN, EDITED], initialAgentId: "clean" });
    expect(screen.queryByRole("status", BANNER)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("combobox", { name: "Agent" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Edited agent" }),
    );
    expect(await screen.findByRole("status", BANNER)).toHaveTextContent(
      BANNER_TEXT,
    );

    await userEvent.click(screen.getByRole("combobox", { name: "Agent" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Clean agent" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("status", BANNER)).not.toBeInTheDocument(),
    );
  });

  it("warns in an open conversation, even when its agent is paused", () => {
    renderChats({
      agents: [CLEAN, PAUSED_EDITED],
      selected: conversationWith(PAUSED_EDITED),
    });

    const banner = screen.getByRole("status", BANNER);
    expect(banner).toHaveTextContent(BANNER_TEXT);
    expect(
      within(banner).getByRole("link", { name: "Open agent" }),
    ).toHaveAttribute("href", "/agents/paused");
  });

  it("moves with the conversation when it is reassigned", async () => {
    mocks.update.mockResolvedValue(conversationWith(EDITED));
    renderChats({
      agents: [CLEAN, EDITED],
      selected: conversationWith(CLEAN),
    });
    expect(screen.queryByRole("status", BANNER)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    await userEvent.click(screen.getByRole("combobox", { name: "Agent" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Edited agent" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("status", BANNER)).toHaveTextContent(
      BANNER_TEXT,
    );
    expect(mocks.update).toHaveBeenCalledWith(
      "conv-1",
      expect.objectContaining({ agentId: "edited" }),
    );
  });

  it("does not stop the operator from messaging the agent", () => {
    renderChats({ agents: [EDITED], initialAgentId: "edited" });

    expect(
      screen.getByRole("textbox", { name: "Message the agent" }),
    ).toBeEnabled();
  });
});
