// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import { AppConnectionDialog } from "@/components/settings/app-connection-dialog";
import type { AppConnectionDto } from "@/components/settings/app-connections-api";

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/components/settings/app-connections-api", async (importActual) => {
  const actual =
    await importActual<
      typeof import("@/components/settings/app-connections-api")
    >();
  return {
    ...actual,
    appConnectionsApi: { create: mocks.create, update: mocks.update },
  };
});

function renderDialog(existing: AppConnectionDto | null = null) {
  return renderWithIntl(
    <AppConnectionDialog
      open
      onOpenChange={vi.fn()}
      existing={existing}
      onSaved={vi.fn()}
    />,
  );
}

async function pickApp(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("combobox", { name: "App" }));
  await user.click(await screen.findByRole("option", { name }));
}

async function optionNames(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: "Assistant access" }));
  const names = (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
  await user.keyboard("{Escape}");
  return names;
}

describe("AppConnectionDialog assistant access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockResolvedValue({ id: "c1" });
  });

  it("hides the select for an app without agent tools", () => {
    renderDialog(); // AdGuard Home is the first app
    expect(
      screen.queryByRole("combobox", { name: "Assistant access" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("The assistant has no tools for this app yet."),
    ).toBeInTheDocument();
  });

  it("offers only Off and Read for Radarr", async () => {
    const user = userEvent.setup();
    renderDialog();
    await pickApp(user, "Radarr");
    expect(await optionNames(user)).toEqual(["Off", "Read"]);
  });

  it("offers Read and write for Seerr and warns about the admin key", async () => {
    const user = userEvent.setup();
    renderDialog();
    await pickApp(user, "Seerr");
    expect(screen.queryByText(/admin API key/)).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("combobox", { name: "Assistant access" }),
    );
    await user.click(
      await screen.findByRole("option", { name: "Read and write" }),
    );
    expect(screen.getByText(/admin API key/)).toBeInTheDocument();
  });

  it("clamps the level when the app changes on create and submits it", async () => {
    const user = userEvent.setup();
    renderDialog();
    await pickApp(user, "Seerr");
    await user.click(
      screen.getByRole("combobox", { name: "Assistant access" }),
    );
    await user.click(
      await screen.findByRole("option", { name: "Read and write" }),
    );

    await pickApp(user, "Radarr");
    expect(
      screen.getByRole("combobox", { name: "Assistant access" }),
    ).toHaveTextContent("Read");
    expect(screen.queryByText(/admin API key/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "Movies");
    await user.type(screen.getByLabelText("Address"), "http://radarr:7878");
    await user.type(screen.getByLabelText("API key"), "secret");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ app: "RADARR", agentAccess: "READ" }),
    );
  });

  it("shows the stored level when editing and sends a change", async () => {
    const user = userEvent.setup();
    mocks.update.mockResolvedValue({ id: "c1" });
    renderDialog({
      id: "c1",
      app: "SEERR",
      label: "Requests",
      baseUrl: "http://seerr:5055",
      publicUrl: null,
      maskedHint: "****abcd",
      username: null,
      proxyAuth: null,
      proxyUsername: null,
      allowInsecureTls: false,
      agentAccess: "READ",
      isValid: null,
      lastCheckedAt: null,
      lastError: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const select = screen.getByRole("combobox", { name: "Assistant access" });
    expect(select).toHaveTextContent("Read");

    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Off" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mocks.update).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ agentAccess: "NONE" }),
    );
  });

  it("shows a server-side agentAccess error on the field", async () => {
    const { ApiError } =
      await import("@/components/settings/app-connections-api");
    const user = userEvent.setup();
    mocks.create.mockRejectedValue(
      new ApiError("bad", 400, { agentAccess: "Level too high for this app." }),
    );
    renderDialog();
    await pickApp(user, "Radarr");
    await user.type(screen.getByLabelText("Name"), "Movies");
    await user.type(screen.getByLabelText("Address"), "http://radarr:7878");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Level too high for this app."),
    ).toBeInTheDocument();
  });
});
