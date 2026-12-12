// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DeleteServerDialog } from "@/components/servers/delete-server-dialog";
import type {
  AgentOnlyServerDto,
  MetricsState,
} from "@/components/servers/api";
import { renderWithIntl } from "../../test-utils";

const apiMocks = vi.hoisted(() => ({ deleteLocalServer: vi.fn() }));

vi.mock("@/components/servers/api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/servers/api")>();
  return { ...actual, deleteLocalServer: apiMocks.deleteLocalServer };
});

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function agentServer(state: MetricsState): AgentOnlyServerDto {
  return {
    localServerId: "srv-1",
    origin: "agent",
    providerCredentialId: null,
    providerId: null,
    remoteServerId: null,
    providerAvailability: "not_applicable",
    powerActionsAvailable: false,
    metrics: {
      state,
      receivedAt: null,
      cpuUsagePercent: null,
      load1: null,
      load5: null,
      load15: null,
      memoryTotalBytes: null,
      memoryAvailableBytes: null,
      swapTotalBytes: null,
      swapFreeBytes: null,
      filesystemTotalBytes: null,
      filesystemAvailableBytes: null,
      uptimeSeconds: null,
      cpuTemperatureCelsius: null,
    },
    name: "edge-1",
    hostname: "edge-1",
  };
}

const LIVE_WARNING = /still sending metrics/i;

describe("DeleteServerDialog", () => {
  beforeEach(() => {
    apiMocks.deleteLocalServer.mockReset();
  });

  it("warns that the agent will re-register only while it is live", () => {
    const { unmount } = renderWithIntl(
      <DeleteServerDialog
        server={agentServer("live")}
        onOpenChange={() => {}}
        onDeleted={() => {}}
      />,
    );
    expect(screen.getByText("Delete edge-1?")).toBeTruthy();
    expect(screen.getByText(LIVE_WARNING)).toBeTruthy();
    unmount();

    for (const state of ["stale", "not_configured"] as const) {
      const view = renderWithIntl(
        <DeleteServerDialog
          server={agentServer(state)}
          onOpenChange={() => {}}
          onDeleted={() => {}}
        />,
      );
      expect(screen.queryByText(LIVE_WARNING)).toBeNull();
      view.unmount();
    }
  });

  it("deletes and reports the id on confirm", async () => {
    apiMocks.deleteLocalServer.mockResolvedValue(undefined);
    const onDeleted = vi.fn();
    renderWithIntl(
      <DeleteServerDialog
        server={agentServer("stale")}
        onOpenChange={() => {}}
        onDeleted={onDeleted}
      />,
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Delete server" }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("srv-1"));
    expect(apiMocks.deleteLocalServer).toHaveBeenCalledWith("srv-1");
  });
});
