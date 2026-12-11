import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Sonarr widget module end to end: its meta, its config schema as the
// registry parses it, its resolver through resolveWidgetData (registry NOT
// mocked), and its "Test connection" probe. Shared Servarr behaviour is covered
// in ../servarr/; this file proves Sonarr's own wiring (API prefix, include flags).

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  clearIntegrationState,
  createConnectionClient,
} from "@/lib/dashboards/integrations/core/client";
import { probe } from "@/lib/dashboards/integrations/sonarr/client";
import { sonarrMeta } from "@/lib/dashboards/integrations/sonarr/meta";
import { sonarrConfigSchema } from "@/lib/dashboards/integrations/sonarr/schema";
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
  kind: "SONARR" as const,
  config: { connectionId: "conn-sonarr", ...config } as never,
});

describe("Sonarr widget module", () => {
  let fetchMock: ReturnType<typeof servarrFetch>;

  beforeEach(() => {
    clearIntegrationState();
    vi.mocked(getResolved).mockReset();
    vi.mocked(getResolved).mockResolvedValue(connection("SONARR"));
    fetchMock = servarrFetch("sonarr");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is in the picker, signed in with an API key", () => {
    expect(sonarrMeta).toMatchObject({
      app: "SONARR",
      auth: "apiKey",
      implemented: true,
    });
  });

  it("fills every option with a default", () => {
    const parsed = sonarrConfigSchema.parse({});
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
      sonarrConfigSchema.parse({ releaseTypes: ["inCinemas"] }),
    ).not.toHaveProperty("releaseTypes");
  });

  it("rejects out-of-range options and strips unknown keys", () => {
    expect(sonarrConfigSchema.safeParse({ sections: [] }).success).toBe(false);
    expect(sonarrConfigSchema.safeParse({ limit: 21 }).success).toBe(false);
    expect(sonarrConfigSchema.safeParse({ daysAhead: 0 }).success).toBe(false);
    expect(
      sonarrConfigSchema.safeParse({ sections: ["posters"] }).success,
    ).toBe(false);
    expect(sonarrConfigSchema.parse({ url: "http://x" })).not.toHaveProperty(
      "url",
    );
  });

  it("reads the default tile from /api/v3 with Sonarr's include flags", async () => {
    const data = await resolveWidgetData("ws-1", [widget()]);

    expect(calledPaths("sonarr", fetchMock).sort()).toEqual([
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
    expect(queueUrl).toContain("/arr/api/v3/queue?");
    expect(queueUrl).toContain(
      "includeSeries=true&includeEpisode=true&includeUnknownSeriesItems=true",
    );
    expect(data.w1).toMatchObject({
      kind: "SONARR",
      data: {
        app: "sonarr",
        stats: { missing: 159, queued: 4 },
        failed: {},
      },
    });
    expect(JSON.stringify(data)).not.toContain(API_KEY);
  });

  it("reads library totals from /series", async () => {
    await resolveWidgetData("ws-1", [
      widget({ sections: ["stats"], stats: ["library"] }),
    ]);
    expect(calledPaths("sonarr", fetchMock)).toContain("/series");
  });

  it("maps a rejected key and a login page to their codes", async () => {
    vi.stubGlobal(
      "fetch",
      servarrFetch("sonarr", () => new Response("", { status: 401 })),
    );
    expect((await resolveWidgetData("ws-1", [widget()])).w1).toMatchObject({
      code: "AUTH_FAILED",
    });

    clearIntegrationState();
    vi.stubGlobal(
      "fetch",
      servarrFetch(
        "sonarr",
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
    const client = () => createConnectionClient(connection("SONARR"));

    it("proves the key with system/status and reports the version", async () => {
      await expect(probe(client())).resolves.toEqual({
        version: "4.0.20.3014",
        authVerified: true,
      });
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        "https://media.example.test/arr/api/v3/system/status",
      );
    });

    it("fails with AUTH_FAILED on a wrong key", async () => {
      vi.stubGlobal(
        "fetch",
        servarrFetch("sonarr", () => new Response("", { status: 401 })),
      );
      await expect(probe(client())).rejects.toMatchObject({
        code: "AUTH_FAILED",
      });
    });

    it("refuses another app at the address", async () => {
      vi.stubGlobal(
        "fetch",
        servarrFetch("sonarr", () => json({ appName: "Radarr", version: "1" })),
      );
      await expect(probe(client())).rejects.toMatchObject({
        code: "BAD_RESPONSE",
      });
    });
  });
});
