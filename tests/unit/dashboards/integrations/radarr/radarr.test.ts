import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Radarr widget module end to end: its meta, its config schema as the
// registry parses it, its resolver through resolveWidgetData (registry NOT
// mocked), and its "Test connection" probe. Shared Servarr behaviour is covered
// in ../servarr/; this file proves Radarr's own wiring (API prefix, include flags).

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/services/app-connections", () => ({ getResolved: vi.fn() }));

import {
  clearIntegrationState,
  createConnectionClient,
} from "@/lib/dashboards/integrations/core/client";
import { probe } from "@/lib/dashboards/integrations/radarr/client";
import { radarrMeta } from "@/lib/dashboards/integrations/radarr/meta";
import { radarrConfigSchema } from "@/lib/dashboards/integrations/radarr/schema";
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
  kind: "RADARR" as const,
  config: { connectionId: "conn-radarr", ...config } as never,
});

describe("Radarr widget module", () => {
  let fetchMock: ReturnType<typeof servarrFetch>;

  beforeEach(() => {
    clearIntegrationState();
    vi.mocked(getResolved).mockReset();
    vi.mocked(getResolved).mockResolvedValue(connection("RADARR"));
    fetchMock = servarrFetch("radarr");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is in the picker, signed in with an API key", () => {
    expect(radarrMeta).toMatchObject({
      app: "RADARR",
      auth: "apiKey",
      implemented: true,
    });
  });

  it("fills every option with a default", () => {
    const parsed = radarrConfigSchema.parse({});
    expect(parsed).toEqual({
      connectionId: null,
      sections: ["stats", "health", "queue"],
      stats: ["missing", "queued"],
      limit: 5,
      daysAhead: 7,
      showUnmonitored: false,
      releaseTypes: ["inCinemas", "digitalRelease"],
    });
    expect(parsed).toHaveProperty("releaseTypes");
  });

  it("rejects out-of-range options and strips unknown keys", () => {
    expect(radarrConfigSchema.safeParse({ sections: [] }).success).toBe(false);
    expect(radarrConfigSchema.safeParse({ limit: 21 }).success).toBe(false);
    expect(radarrConfigSchema.safeParse({ daysAhead: 0 }).success).toBe(false);
    expect(
      radarrConfigSchema.safeParse({ sections: ["posters"] }).success,
    ).toBe(false);
    expect(radarrConfigSchema.parse({ url: "http://x" })).not.toHaveProperty(
      "url",
    );
  });

  it("reads the default tile from /api/v3 with Radarr's include flags", async () => {
    const data = await resolveWidgetData("ws-1", [widget()]);

    expect(calledPaths("radarr", fetchMock).sort()).toEqual([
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
      "includeMovie=true&includeUnknownMovieItems=true",
    );
    expect(data.w1).toMatchObject({
      kind: "RADARR",
      data: {
        app: "radarr",
        stats: { missing: 8, queued: 5 },
        failed: {},
      },
    });
    expect(JSON.stringify(data)).not.toContain(API_KEY);
  });

  it("reads library totals from /movie", async () => {
    await resolveWidgetData("ws-1", [
      widget({ sections: ["stats"], stats: ["library"] }),
    ]);
    expect(calledPaths("radarr", fetchMock)).toContain("/movie");
  });

  it("maps a rejected key and a login page to their codes", async () => {
    vi.stubGlobal(
      "fetch",
      servarrFetch("radarr", () => new Response("", { status: 401 })),
    );
    expect((await resolveWidgetData("ws-1", [widget()])).w1).toMatchObject({
      code: "AUTH_FAILED",
    });

    clearIntegrationState();
    vi.stubGlobal(
      "fetch",
      servarrFetch(
        "radarr",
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
    const client = () => createConnectionClient(connection("RADARR"));

    it("proves the key with system/status and reports the version", async () => {
      await expect(probe(client())).resolves.toEqual({
        version: "7.0.3.10918",
        authVerified: true,
      });
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        "https://media.example.test/arr/api/v3/system/status",
      );
    });

    it("fails with AUTH_FAILED on a wrong key", async () => {
      vi.stubGlobal(
        "fetch",
        servarrFetch("radarr", () => new Response("", { status: 401 })),
      );
      await expect(probe(client())).rejects.toMatchObject({
        code: "AUTH_FAILED",
      });
    });

    it("refuses another app at the address", async () => {
      vi.stubGlobal(
        "fetch",
        servarrFetch("radarr", () => json({ appName: "Sonarr", version: "1" })),
      );
      await expect(probe(client())).rejects.toMatchObject({
        code: "BAD_RESPONSE",
      });
    });
  });
});
