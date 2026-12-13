// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { McpServerDialog } from "@/components/settings/mcp-server-dialog";
import type { McpServerDto } from "@/components/settings/mcp-servers-api";

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/components/settings/mcp-servers-api", async (importActual) => {
  const actual =
    await importActual<
      typeof import("@/components/settings/mcp-servers-api")
    >();
  return {
    ...actual,
    mcpServersApi: { create: mocks.create, update: mocks.update },
  };
});

const EXISTING: McpServerDto = {
  id: "s1",
  label: "Docs",
  prefix: "docs",
  url: "https://mcp.example.com/mcp",
  headerName: null,
  maskedHint: "****abcd",
  allowInsecureTls: false,
  agentAccess: "READ",
  isValid: true,
  lastCheckedAt: null,
  lastError: null,
  toolsRefreshedAt: null,
  toolCount: 3,
  enabledCount: 1,
  changedCount: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

// base-ui moves focus to the first field shortly after the dialog opens. Typing
// before that lands the keystrokes in the Name field, so wait for it to settle.
async function renderDialog(existing: McpServerDto | null) {
  const view = renderWithIntl(
    <McpServerDialog
      open
      onOpenChange={vi.fn()}
      existing={existing}
      onSaved={vi.fn()}
    />,
  );
  await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
  return view;
}

describe("McpServerDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.update.mockResolvedValue(EXISTING);
    mocks.create.mockResolvedValue(EXISTING);
  });

  it("sends only the changed fields and omits a blank token", async () => {
    const user = userEvent.setup();
    await renderDialog(EXISTING);
    const label = screen.getByLabelText("Name");
    await user.clear(label);
    await user.type(label, "Docs 2");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith("s1", { label: "Docs 2" });
  });

  it("sends a typed token and a cleared header name", async () => {
    const user = userEvent.setup();
    await renderDialog({ ...EXISTING, headerName: "X-Api-Key" });
    await user.clear(screen.getByLabelText("Header name (optional)"));
    await user.type(screen.getByLabelText("Token"), "new-secret");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mocks.update).toHaveBeenCalledWith("s1", {
      headerName: "",
      token: "new-secret",
    });
  });

  it("shows the saved token hint and does not call the API when nothing changed", async () => {
    const user = userEvent.setup();
    await renderDialog(EXISTING);
    expect(screen.getByText(/\*\*\*\*abcd/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("warns when the URL is changed while editing", async () => {
    const user = userEvent.setup();
    await renderDialog(EXISTING);
    const warning = /clears the tool list and the enabled tools/;
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Endpoint URL"), "x");
    expect(screen.getByText(warning)).toBeInTheDocument();
  });

  it("puts MCP_TOKEN_REQUIRED on the token field", async () => {
    const { ApiError } = await import("@/components/settings/mcp-servers-api");
    mocks.update.mockRejectedValue(
      new ApiError("MCP_TOKEN_REQUIRED", 409, undefined, "MCP_TOKEN_REQUIRED"),
    );
    const user = userEvent.setup();
    await renderDialog(EXISTING);
    const url = screen.getByLabelText("Endpoint URL");
    await user.clear(url);
    await user.type(url, "https://other.example.com/mcp");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const message = await screen.findByText(/Enter the token again/);
    expect(screen.getByLabelText("Token")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(message).toBeInTheDocument();
  });

  it("creates with the token and leaves out an empty header name", async () => {
    const user = userEvent.setup();
    await renderDialog(null);
    await user.type(screen.getByLabelText("Name"), "Docs");
    await user.type(screen.getByLabelText("Prefix"), "docs");
    await user.type(
      screen.getByLabelText("Endpoint URL"),
      "https://mcp.example.com/mcp",
    );
    await user.type(screen.getByLabelText("Token"), "secret");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mocks.create).toHaveBeenCalledWith({
      label: "Docs",
      prefix: "docs",
      url: "https://mcp.example.com/mcp",
      token: "secret",
      allowInsecureTls: false,
      agentAccess: "NONE",
    });
  });

  it("shows a concurrent edit as a form-level error and asks for a reload", async () => {
    const { ApiError } = await import("@/components/settings/mcp-servers-api");
    mocks.update.mockRejectedValue(
      new ApiError("MCP_TOOL_CHANGED", 409, undefined, "MCP_TOOL_CHANGED"),
    );
    const onStale = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(
      <McpServerDialog
        open
        onOpenChange={vi.fn()}
        existing={EXISTING}
        onSaved={vi.fn()}
        onStale={onStale}
      />,
    );
    const label = screen.getByLabelText("Name");
    await user.clear(label);
    await user.type(label, "Docs 2");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/changed while you were editing/),
    ).toBeInTheDocument();
    expect(label).not.toHaveAttribute("aria-invalid", "true");
    expect(onStale).toHaveBeenCalledTimes(1);
  });
});
