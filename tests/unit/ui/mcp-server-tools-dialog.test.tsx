// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { McpServerToolsDialog } from "@/components/settings/mcp-server-tools-dialog";
import type {
  McpServerDetailDto,
  McpToolDto,
} from "@/components/settings/mcp-servers-api";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  refresh: vi.fn(),
  setTools: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/components/settings/mcp-servers-api", async (importActual) => {
  const actual =
    await importActual<
      typeof import("@/components/settings/mcp-servers-api")
    >();
  return {
    ...actual,
    mcpServersApi: {
      get: mocks.get,
      refresh: mocks.refresh,
      setTools: mocks.setTools,
    },
  };
});

function tool(overrides: Partial<McpToolDto> & { name: string }): McpToolDto {
  return {
    description: "",
    inputSchema: null,
    schemaHash: `hash-${overrides.name}`,
    enableable: true,
    exposedName: `docs__${overrides.name}`,
    enabled: null,
    ...overrides,
  };
}

function detail(
  overrides: Partial<McpServerDetailDto> = {},
): McpServerDetailDto {
  return {
    id: "s1",
    label: "Docs",
    prefix: "docs",
    url: "https://mcp.example.com/mcp",
    headerName: null,
    maskedHint: "****abcd",
    allowInsecureTls: false,
    agentAccess: "WRITE",
    isValid: true,
    lastCheckedAt: null,
    lastError: null,
    toolsRefreshedAt: null,
    toolCount: 0,
    enabledCount: 0,
    changedCount: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    tools: [
      tool({ name: "active", enabled: { access: "READ", state: "ACTIVE" } }),
      tool({
        name: "changed",
        schemaHash: "hash-changed-new",
        enabled: { access: "WRITE", state: "CHANGED" },
      }),
      tool({ name: "fresh", readOnlyHint: true }),
      tool({ name: "risky", destructiveHint: true }),
      tool({ name: "huge", enableable: false, reason: "SCHEMA_TOO_LARGE" }),
    ],
    missingTools: [
      { name: "gone", missing: true, access: "WRITE", state: "CHANGED" },
    ],
    ...overrides,
  };
}

async function renderDialog() {
  const onChanged = vi.fn();
  renderWithIntl(
    <McpServerToolsDialog
      open
      onOpenChange={vi.fn()}
      server={{ id: "s1", label: "Docs" }}
      onChanged={onChanged}
    />,
  );
  await screen.findByRole("checkbox", { name: "Enable docs__active" });
  return { onChanged };
}

function enableBox(name: string) {
  return screen.getByRole("checkbox", { name: `Enable docs__${name}` });
}

function lastPut(): { name: string; access: string; schemaHash: string }[] {
  const calls = mocks.setTools.mock.calls;
  return calls[calls.length - 1][1];
}

describe("McpServerToolsDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.get.mockResolvedValue(detail());
    mocks.setTools.mockResolvedValue(detail());
  });

  it("never re-sends a CHANGED or missing entry the operator did not touch", async () => {
    const user = userEvent.setup();
    await renderDialog();

    // Touch an unrelated tool so there is something to save.
    await user.click(enableBox("fresh"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.setTools).toHaveBeenCalledTimes(1));
    expect(mocks.setTools.mock.calls[0][0]).toBe("s1");
    expect(lastPut()).toEqual([
      { name: "active", access: "READ", schemaHash: "hash-active" },
      { name: "fresh", access: "READ", schemaHash: "hash-fresh" },
    ]);
  });

  it("shows a CHANGED row as off with a warning", async () => {
    await renderDialog();
    expect(enableBox("changed")).not.toBeChecked();
    expect(
      screen.getByText("Changed on the server — review and enable again"),
    ).toBeInTheDocument();
  });

  it("sends the current hash when the operator re-enables a CHANGED tool", async () => {
    const user = userEvent.setup();
    await renderDialog();
    await user.click(enableBox("changed"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.setTools).toHaveBeenCalledTimes(1));
    expect(lastPut()).toContainEqual({
      name: "changed",
      access: "WRITE",
      schemaHash: "hash-changed-new",
    });
    expect(lastPut().map((entry) => entry.name)).not.toContain("gone");
  });

  it("pre-fills the access from readOnlyHint", async () => {
    const user = userEvent.setup();
    await renderDialog();
    await user.click(enableBox("fresh"));
    await user.click(enableBox("risky"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.setTools).toHaveBeenCalledTimes(1));
    expect(lastPut()).toContainEqual(
      expect.objectContaining({ name: "fresh", access: "READ" }),
    );
    expect(lastPut()).toContainEqual(
      expect.objectContaining({ name: "risky", access: "WRITE" }),
    );
    expect(screen.getByText("Destructive")).toBeInTheDocument();
  });

  it("drops a tool the operator switched off", async () => {
    const user = userEvent.setup();
    await renderDialog();
    await user.click(enableBox("active"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.setTools).toHaveBeenCalledTimes(1));
    expect(lastPut()).toEqual([]);
  });

  it("disables rows that cannot be enabled and says why", async () => {
    await renderDialog();
    expect(enableBox("huge")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Input schema too large")).toBeInTheDocument();
  });

  it("lists missing tools separately and removes them on save", async () => {
    const user = userEvent.setup();
    await renderDialog();
    expect(screen.getByText("No longer offered by the server")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove gone" }));
    expect(screen.queryByText("gone")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.setTools).toHaveBeenCalledTimes(1));
    expect(lastPut().map((entry) => entry.name)).not.toContain("gone");
  });

  it("renders a server description as plain text", async () => {
    const payload = "<img src=x onerror=alert(1)>";
    mocks.get.mockResolvedValue(
      detail({
        tools: [tool({ name: "active", description: payload })],
        missingTools: [],
      }),
    );
    const { container } = renderWithIntl(
      <McpServerToolsDialog
        open
        onOpenChange={vi.fn()}
        server={{ id: "s1", label: "Docs" }}
        onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText(payload)).toBeInTheDocument();
    expect(screen.getByText("Text from the server")).toBeInTheDocument();
    expect(document.body.querySelector("img")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("reloads and explains when the server changed while editing", async () => {
    const { ApiError } = await import("@/components/settings/mcp-servers-api");
    const user = userEvent.setup();
    const { onChanged } = await renderDialog();
    mocks.setTools.mockRejectedValue(
      new ApiError("MCP_TOOL_CHANGED", 409, undefined, "MCP_TOOL_CHANGED"),
    );
    await user.click(enableBox("fresh"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/The server changed while you were editing/),
    ).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalled();
    // The pick was discarded with the reload.
    expect(enableBox("fresh")).not.toBeChecked();
  });

  it("shows a localised error when the refresh fails and keeps the list", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockResolvedValue({ ok: false, code: "MCP_TIMEOUT" });
    await renderDialog();
    await user.click(
      screen.getByRole("button", { name: "Check / refresh tools" }),
    );

    expect(
      await screen.findByText(/The server did not answer in time/),
    ).toBeInTheDocument();
    expect(enableBox("active")).toBeInTheDocument();
  });
});
