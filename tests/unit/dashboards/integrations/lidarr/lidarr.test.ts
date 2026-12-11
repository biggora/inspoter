import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Lidarr widget module end to end: its meta, its config schema as the
// registry parses it, its resolver through resolveWidgetData (registry NOT
// mocked), and its "Test connection" probe. Shared Servarr behaviour is covered
// in ../servarr/; this file proves Lidarr's own wiring (API prefix, include flags).

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  clearIntegrationState,
  createConnectionClient,
} from "@/lib/dashboards/integrations/core/client";
import { probe } from "@/lib/dashboards/integrations/lidarr/client";
import { lidarrMeta } from "@/lib/dashboards/integrations/lidarr/meta";
import { lidarrConfigSchema } from "@/lib/dashboards/integrations/lidarr/schema";
import { getResolved } from "@/lib/services/app-connections";
import { resolveWidgetData } from "@/lib/services/dashboard-widget-data";
import {
  API_KEY,
  calledPaths,
  connection,
  json,
  servarrFetch,
} from "../servarr/fixtures";

const widget = (config: Record<string, unknown> = {}) => ({
  id: "w1",
  kind: "LIDARR" as const,
  config: { connectionId: "conn-lidarr", ...config } as never,
});

describe("Lidarr widget module", () => {
  let fetchMock: ReturnType<typeof servarrFetch>;

  beforeEach(() => {
    clearIntegrationState();
    vi.mocked(getResolved).mockReset();
    vi.mocked(getResolved).mockResolvedValue(connection("LIDARR"));
    fetchMock = servarrFetch("lidarr");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is in the picker, signed in with an API key", () => {
    expect(lidarrMeta).toMatchObject({
      app: "LIDARR",
      auth: "apiKey",
      implemented: true,
    });
  });

  it("fills every option with a default", () => {
    const parsed = lidarrConfigSchema.parse({});
    expect(parsed).toEqual({
      connectionId: null,
      sections: ["stats", "health", "queue"],
      stats: ["missing", "queued"],
      limit: 5,
      daysAhead: 7,
      showUnmonitored: false,
    });
    // releaseTypes is a Radarr option: stripped here.
    expect(
      lidarrConfigSchema.parse({ releaseTypes: ["inCinemas"] }),
    ).not.toHaveProperty("releaseTypes");
  });

  it("rejects out-of-range options and strips unknown keys", () => {
    expect(lidarrConfigSchema.safeParse({ sections: [] }).success).toBe(false);
    expect(lidarrConfigSchema.safeParse({ limit: 21 }).success).toBe(false);
    expect(lidarrConfigSchema.safeParse({ daysAhead: 0 }).success).toBe(false);
    expect(
      lidarrConfigSchema.safeParse({ sections: ["posters"] }).success,
    ).toBe(false);
    expect(lidarrConfigSchema.parse({ url: "http://x" })).not.toHaveProperty(
      "url",
    );
  });

  it("reads the default tile from /api/v1 with Lidarr's include flags", async () => {
    const data = await resolveWidgetData("ws-1", [widget()]);

    expect(calledPaths("lidarr", fetchMock).sort()).toEqual([
      "/health",
      "/queue",
      "/queue/status",
      "/system/status",
      "/wanted/missing",
    ]);
    const queueUrl = String(
      fetchMock.mock.calls.find((call) =>
        String(call[0]).includes("/queue?"),
      )?.[0],
    );
    expect(queueUrl).toContain("/arr/api/v1/queue?");
    expect(queueUrl).toContain(
      "includeArtist=true&includeAlbum=true&includeUnknownArtistItems=true",
    );
    expect(data.w1).toMatchObject({
      kind: "LIDARR",
      data: {
        app: "lidarr",
        stats: { missing: 40, queued: 2 },
        failed: {},
      },
    });
    expect(JSON.stringify(data)).not.toContain(API_KEY);
  });

  it("reads library totals from /artist", async () => {
    await resolveWidgetData("ws-1", [
      widget({ sections: ["stats"], stats: ["library"] }),
    ]);
    expect(calledPaths("lidarr", fetchMock)).toContain("/artist");
  });

  it("maps a rejected key and a login page to their codes", async () => {
    vi.stubGlobal(
      "fetch",
      servarrFetch("lidarr", () => new Response("", { status: 401 })),
    );
    expect((await resolveWidgetData("ws-1", [widget()])).w1).toMatchObject({
      code: "AUTH_FAILED",
    });

    clearIntegrationState();
    vi.stubGlobal(
      "fetch",
      servarrFetch(
        "lidarr",
        () =>
          new Response("<html><body>Login</body></html>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      ),
    );
    expect((await resolveWidgetData("ws-1", [widget()])).w1).toMatchObject({
      code: "SSO_REDIRECT",
    });
  });

  describe("probe", () => {
    const client = () => createConnectionClient(connection("LIDARR"));

    it("proves the key with system/status and reports the version", async () => {
      await expect(probe(client())).resolves.toEqual({
        version: "3.1.0.4875",
        authVerified: true,
      });
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        "https://media.example.test/arr/api/v1/system/status",
      );
    });

    it("fails with AUTH_FAILED on a wrong key", async () => {
      vi.stubGlobal(
        "fetch",
        servarrFetch("lidarr", () => new Response("", { status: 401 })),
      );
      await expect(probe(client())).rejects.toMatchObject({
        code: "AUTH_FAILED",
      });
    });

    it("refuses another app at the address", async () => {
      vi.stubGlobal(
        "fetch",
        servarrFetch("lidarr", () => json({ appName: "Radarr", version: "1" })),
      );
      await expect(probe(client())).rejects.toMatchObject({
        code: "BAD_RESPONSE",
      });
    });
  });
});
