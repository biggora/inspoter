import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// GET /api/integrations/seerr/poster/<size>/<file>: the Seerr tile's posters,
// fetched by Inspoter from TMDB's fixed image host. Only the edges are mocked:
// the session check, DNS and the network.

const { requireOperatorMock } = vi.hoisted(() => ({
  requireOperatorMock: vi.fn(),
}));

vi.mock("node:dns", () => ({ lookup: vi.fn() }));
vi.mock("@/lib/auth/dal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/dal")>();
  return { ...actual, requireOperator: requireOperatorMock };
});

import { GET } from "@/app/api/integrations/seerr/poster/[size]/[file]/route";
import { clearPosterCache } from "@/lib/dashboards/integrations/seerr/poster";

const FILE = "f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const image = (type = "image/jpeg", body: Uint8Array = JPEG, status = 200) =>
  new Response(body as unknown as BodyInit, {
    status,
    headers: { "content-type": type },
  });

function get(size: string, file: string) {
  return GET(
    new NextRequest(
      `http://localhost/api/integrations/seerr/poster/${size}/${file}`,
    ),
    { params: Promise.resolve({ size, file }) },
  );
}

describe("Seerr poster route", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearPosterCache();
    requireOperatorMock.mockReset().mockResolvedValue({ id: "operator-1" });
    fetchMock = vi.fn(async () => image());
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("serves the poster from TMDB's fixed host, with nosniff and a long cache", async () => {
    const response = await get("w92", FILE);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toContain("max-age=604800");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(JPEG);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `https://image.tmdb.org/t/p/w92/${FILE}`,
    );
  });

  it("answers the second request from memory", async () => {
    await get("w154", FILE);
    await get("w154", FILE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["w9999", FILE],
    ["original", FILE],
    ["w92", "..%2Fx.jpg"],
    ["w92", "../abcdefghijk.jpg"],
    ["w92", "abcdefghijk.svg"],
    ["w92", "abcdefghijk%2f.jpg"],
    ["w92", "short.jpg"],
  ])("refuses size %s / file %s without calling out", async (size, file) => {
    const response = await get(size, file);
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes a missing poster on as 404", async () => {
    fetchMock.mockImplementation(async () =>
      image("text/html", new Uint8Array(), 404),
    );
    expect((await get("w92", FILE)).status).toBe(404);
  });

  it("refuses an answer that is not an image", async () => {
    fetchMock.mockImplementation(async () =>
      image("text/html", new TextEncoder().encode("<html>login</html>")),
    );
    const response = await get("w92", FILE);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("login");
  });

  it("refuses an oversized answer", async () => {
    fetchMock.mockImplementation(async () =>
      image("image/jpeg", new Uint8Array(600 * 1024)),
    );
    expect((await get("w92", FILE)).status).toBe(502);
  });

  it("answers 502 when TMDB cannot be reached", async () => {
    fetchMock.mockImplementation(() =>
      Promise.reject(new TypeError("fetch failed")),
    );
    expect((await get("w92", FILE)).status).toBe(502);
  });

  it("requires a signed-in operator", async () => {
    // Without a session, src/proxy.ts answers 401 before the route runs; the
    // route's own check (a redirect to /login, re-thrown) fails closed too.
    requireOperatorMock.mockReset().mockRejectedValue(new Error("no session"));
    await expect(get("w92", FILE)).rejects.toThrow("no session");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
