// @vitest-environment jsdom

import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { McpScopeFields } from "@/components/settings/mcp-scope-fields";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { renderWithIntl } from "../../test-utils";

// The scope picker is the only place an operator grants an MCP token access to
// workspace data, so the checkbox set has to stay in step with TOKEN_SCOPES
// (MCP_SCOPES plus the token-only agents:read).

describe("McpScopeFields", () => {
  it("renders one checkbox per declared scope", () => {
    renderWithIntl(<McpScopeFields value={[]} onChange={vi.fn()} />);

    expect(screen.getAllByRole("checkbox")).toHaveLength(TOKEN_SCOPES.length);
  });

  it("names each domain group so its checkboxes are distinguishable", () => {
    renderWithIntl(<McpScopeFields value={[]} onChange={vi.fn()} />);

    // Every domain shares the plain "Search and read" label; the enclosing
    // fieldset legend is what tells them apart for assistive technology.
    const groups = [
      "Mail",
      "Alerts",
      "Bookmarks",
      "Kanban",
      "Messages",
      "Contacts",
      "Servers",
      "Services",
      "Logs",
      "Notes",
      "Activity",
      "Domains",
      "Assistant configuration",
    ];
    for (const label of groups) {
      expect(screen.getByRole("group", { name: label })).toBeInTheDocument();
    }
    expect(
      screen.getAllByRole("checkbox", { name: "Search and read" }),
    ).toHaveLength(groups.length);
    expect(
      screen.getByRole("checkbox", { name: "Draft and send" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Create" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Manage and post" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Create and move" }),
    ).toBeInTheDocument();
    // Contacts and Notes share this access label: both write scopes cover
    // creating, editing and deleting one row, and neither can delete the
    // container it lives in.
    expect(
      screen.getAllByRole("checkbox", { name: "Create, update and delete" }),
    ).toHaveLength(2);
  });

  it("offers agents:read under Assistant configuration, with its hint", async () => {
    const onChange = vi.fn();
    renderWithIntl(<McpScopeFields value={[]} onChange={onChange} />);

    const group = screen.getByRole("group", {
      name: "Assistant configuration",
    });
    expect(
      within(group).getByText(/Never given to an in-app agent/),
    ).toBeInTheDocument();

    await userEvent.click(
      within(group).getByRole("checkbox", { name: "Search and read" }),
    );

    expect(onChange).toHaveBeenCalledWith(["agents:read"]);
  });

  it("offers agents:write under Assistant configuration and ticks read with it", async () => {
    const onChange = vi.fn();
    renderWithIntl(<McpScopeFields value={[]} onChange={onChange} />);

    const group = screen.getByRole("group", {
      name: "Assistant configuration",
    });
    expect(
      within(group).getByText(/Editing requires read\./),
    ).toBeInTheDocument();

    await userEvent.click(
      within(group).getByRole("checkbox", {
        name: "Create and edit agents within this token's permissions",
      }),
    );

    expect(onChange).toHaveBeenCalledWith(["agents:write", "agents:read"]);
  });

  it("clears agents:write when agents:read is cleared, keeping the others", async () => {
    const onChange = vi.fn();
    renderWithIntl(
      <McpScopeFields
        value={["mail:read", "agents:read", "agents:write"]}
        onChange={onChange}
      />,
    );

    const group = screen.getByRole("group", {
      name: "Assistant configuration",
    });
    await userEvent.click(
      within(group).getByRole("checkbox", { name: "Search and read" }),
    );

    expect(onChange).toHaveBeenCalledWith(["mail:read"]);
  });

  it("clears only agents:write when it is unticked", async () => {
    const onChange = vi.fn();
    renderWithIntl(
      <McpScopeFields
        value={["agents:read", "agents:write"]}
        onChange={onChange}
      />,
    );

    await userEvent.click(
      screen.getByRole("checkbox", {
        name: "Create and edit agents within this token's permissions",
      }),
    );

    expect(onChange).toHaveBeenCalledWith(["agents:read"]);
  });

  it("reflects the granted scopes as checked boxes", () => {
    renderWithIntl(
      <McpScopeFields value={["mail:write"]} onChange={vi.fn()} />,
    );

    expect(
      screen.getByRole("checkbox", { name: "Draft and send" }),
    ).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Create" })).not.toBeChecked();
  });

  it("adds a scope when its box is checked", async () => {
    const onChange = vi.fn();
    renderWithIntl(<McpScopeFields value={[]} onChange={onChange} />);

    await userEvent.click(
      screen.getByRole("checkbox", { name: "Draft and send" }),
    );

    expect(onChange).toHaveBeenCalledWith(["mail:write"]);
  });

  it("removes a scope when its box is cleared, keeping the others", async () => {
    const onChange = vi.fn();
    renderWithIntl(
      <McpScopeFields
        value={["mail:read", "mail:write"]}
        onChange={onChange}
      />,
    );

    await userEvent.click(
      screen.getByRole("checkbox", { name: "Draft and send" }),
    );

    expect(onChange).toHaveBeenCalledWith(["mail:read"]);
  });
});
