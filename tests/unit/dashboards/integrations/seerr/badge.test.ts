import { describe, expect, it } from "vitest";

import {
  narrowMediaMeta,
  narrowRequestPage,
  safePosterPath,
} from "@/lib/dashboards/integrations/seerr/client";
import { deriveBadge } from "@/lib/dashboards/integrations/seerr/resolver";
import { posterSrc } from "@/lib/dashboards/integrations/seerr/types";

// The pure pieces of the Seerr widget: the combined state badge, the poster
// path guard and the narrowing of upstream rows.

describe("deriveBadge", () => {
  it.each([
    [1, 5, false, "pending"],
    [3, 5, false, "declined"],
    [4, 3, false, "failed"],
    [2, 5, false, "available"],
    [2, 4, false, "partial"],
    [2, 3, false, "processing"],
    [2, 3, true, "downloading"],
    [2, 2, false, "approved"],
    [2, null, false, "approved"],
    [5, 5, false, "available"],
    [5, 1, false, "approved"],
    [2, 6, true, "removed"],
    [5, 7, false, "removed"],
    [99, 5, false, "unknown"],
  ] as const)(
    "request %i + media %s (downloading: %s) is %s",
    (status, mediaStatus, downloading, badge) => {
      expect(deriveBadge({ status, mediaStatus, downloading })).toBe(badge);
    },
  );

  it("reads the 4K status and downloads for a 4K request", () => {
    const page = narrowRequestPage({
      pageInfo: { results: 1 },
      results: [
        {
          id: 1,
          status: 2,
          type: "movie",
          is4k: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          media: {
            tmdbId: 1,
            status: 5,
            status4k: 3,
            downloadStatus: [],
            downloadStatus4k: [{}],
          },
        },
      ],
    });
    expect(page.rows[0]).toMatchObject({ mediaStatus: 3, downloading: true });
    expect(deriveBadge(page.rows[0])).toBe("downloading");
  });
});

describe("narrowRequestPage", () => {
  it("skips rows it cannot place and tolerates missing optional fields", () => {
    const page = narrowRequestPage({
      results: [
        { id: 1, status: 1, media: { tmdbId: 5, mediaType: "tv" } },
        { id: 2, status: 1, type: "music", media: { tmdbId: 6 } },
        { id: 3, status: 1, type: "movie" },
        "garbage",
      ],
    });
    expect(page.total).toBe(1);
    expect(page.rows).toEqual([
      {
        id: 1,
        status: 1,
        mediaType: "tv",
        tmdbId: 5,
        is4k: false,
        createdAt: "",
        requester: null,
        mediaStatus: null,
        downloading: false,
      },
    ]);
  });

  it("refuses a document that is not a request page", () => {
    expect(() => narrowRequestPage({ results: "nope" })).toThrow();
    expect(() => narrowRequestPage(null)).toThrow();
  });
});

describe("poster paths", () => {
  it.each([
    ["/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg", "/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg"],
    ["/ok123456789.webp", "/ok123456789.webp"],
    ["https://evil.example/x.jpg", null],
    ["//evil.example/abcdefghijk.jpg", null],
    ["/../abcdefghijk.jpg", null],
    ["/abcdefghijk.svg", null],
    ["javascript:alert(1)", null],
    ["/short.jpg", null],
    [null, null],
    [42, null],
  ])("keeps %s as %s", (value, expected) => {
    expect(safePosterPath(value)).toBe(expected);
  });

  it("points the browser at Inspoter's own route", () => {
    expect(posterSrc("/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg")).toBe(
      "/api/integrations/seerr/poster/w92/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg",
    );
  });

  it("takes the year from the movie or series date", () => {
    expect(
      narrowMediaMeta("tv", { name: " X ", firstAirDate: "2011-04-17" }),
    ).toEqual({ title: "X", year: 2011, posterPath: null });
    expect(
      narrowMediaMeta("movie", { title: "", releaseDate: "soon" }),
    ).toEqual({ title: null, year: null, posterPath: null });
  });
});
