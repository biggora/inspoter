// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../test-utils";
import {
  AppConnectionDialog,
  secretReentryField,
} from "@/components/settings/app-connection-dialog";
import {
  ApiError,
  type AppConnectionDto,
} from "@/components/settings/app-connections-api";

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

const EXISTING: AppConnectionDto = {
  id: "c1",
  app: "RADARR",
  label: "Movies",
  baseUrl: "http://nas.lan:7878",
  publicUrl: null,
  maskedHint: "****abcd",
  username: null,
  proxyAuth: null,
  proxyUsername: null,
  allowInsecureTls: false,
  agentAccess: "NONE",
  isValid: true,
  lastCheckedAt: null,
  lastError: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const WARNING = /points to a different host\. Enter the API key/;

function secretRequired(field?: string) {
  return new ApiError(
    "APP_SECRET_REQUIRED",
    409,
    undefined,
    "APP_SECRET_REQUIRED",
    field,
  );
}

describe("secretReentryField", () => {
  it("returns the field named by the server", () => {
    expect(secretReentryField(secretRequired("proxyToken"), "apiKey")).toBe(
      "proxyToken",
    );
  });

  it("falls back to the main secret when the field is missing or unknown", () => {
    expect(secretReentryField(secretRequired(), "apiKey")).toBe("apiKey");
    expect(secretReentryField(secretRequired(), "password")).toBe("password");
    expect(
      secretReentryField(secretRequired("bogus"), "usernamePassword"),
    ).toBe("password");
  });

  it("returns null for any other error", () => {
    expect(
      secretReentryField(new ApiError("bad", 400, { baseUrl: "x" }), "apiKey"),
    ).toBeNull();
    expect(secretReentryField(new Error("boom"), "apiKey")).toBeNull();
  });
});

describe("AppConnectionDialog origin change", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function renderDialog() {
    renderWithIntl(
      <AppConnectionDialog
        open
        onOpenChange={vi.fn()}
        existing={EXISTING}
        onSaved={vi.fn()}
      />,
    );
    // Base UI moves focus into the dialog (the Name field, since the App
    // select is disabled when editing) on the next animation frame. Wait for
    // it, or it can land mid-typing and send the keystrokes to Name.
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
  }

  it("warns on a new host and flags the secret the server asks for", async () => {
    mocks.update.mockRejectedValue(secretRequired("apiKey"));
    const user = userEvent.setup();
    await renderDialog();
    expect(screen.queryByText(WARNING)).toBeNull();

    const url = screen.getByLabelText("Address");
    await user.clear(url);
    await user.type(url, "http://evil.example:7878");
    expect(url).toHaveValue("http://evil.example:7878");
    expect(screen.getByText(WARNING)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        "Enter this again: the address now points to a different host.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText("API key").getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("does not warn for a path change on the same origin", async () => {
    const user = userEvent.setup();
    await renderDialog();
    const url = screen.getByLabelText("Address");
    await user.clear(url);
    await user.type(url, "http://nas.lan:7878/radarr");
    expect(url).toHaveValue("http://nas.lan:7878/radarr");
    expect(screen.queryByText(WARNING)).toBeNull();
  });
});
