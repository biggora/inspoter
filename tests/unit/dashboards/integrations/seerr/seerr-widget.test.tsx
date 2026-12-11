// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";

import { renderWithIntl } from "../../../../test-utils";
import { SeerrWidget } from "@/components/dashboards/widgets/integrations/seerr-widget";
import { seerrMeta } from "@/lib/dashboards/integrations/seerr/meta";
import type { SeerrPayload } from "@/lib/dashboards/integrations/seerr/types";
import enIntegrations from "@/messages/en/integrations.json";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

// The Seerr tile. Its layout adapts by width through the frame's
// @container/widget queries (CSS), so jsdom renders one DOM for every size; the
// tests render it in a frame the size of the minimum and the default tile and
// check what each must show.

const t = enIntegrations.apps.seerr;
const CELL = 80; // px per grid unit — only used to size the test frame

const COUNTS = {
  total: 29,
  movie: 26,
  tv: 3,
  pending: 1,
  approved: 2,
  declined: 21,
  processing: 2,
  available: 0,
  completed: 5,
};

const DATA: SeerrPayload = {
  counts: COUNTS,
  countFields: ["pending", "approved", "processing", "completed"],
  openIssues: null,
  requests: [
    {
      id: 301,
      mediaType: "movie",
      tmdbId: 603,
      title: "The Matrix",
      year: 1999,
      posterPath: "/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg",
      requester: "Alex",
      requestedAt: "2026-12-10T20:00:00.000Z",
      is4k: true,
      badge: "pending",
      href: "https://requests.example.com/movie/603",
    },
    {
      id: 300,
      mediaType: "tv",
      tmdbId: 1399,
      title: null,
      year: null,
      posterPath: null,
      requester: null,
      requestedAt: "2026-12-09T08:30:00.000Z",
      is4k: false,
      badge: "partial",
      href: "https://requests.example.com/tv/1399",
    },
  ],
  requestsTotal: 23,
  showPosters: true,
  appUrl: "https://requests.example.com",
};

function renderAt(size: { w: number; h: number }, data: SeerrPayload | null) {
  return renderWithIntl(
    <div
      className="@container/widget"
      style={{ width: size.w * CELL, height: size.h * CELL }}
    >
      <SeerrWidget data={data} />
    </div>,
  );
}

describe.each([
  ["minimum", seerrMeta.minSize],
  ["default", seerrMeta.defaultSize],
])("SeerrWidget at its %s size", (_name, size) => {
  it("shows the chosen counts and the recent requests", () => {
    renderAt(size, DATA);

    const cells = Array.from(
      document.querySelectorAll("[data-slot=stat-tile]"),
      (cell) => cell.textContent,
    );
    expect(cells).toEqual([
      `${t.count.pending}1`,
      `${t.count.approved}2`,
      `${t.count.processing}2`,
      `${t.count.completed}5`,
    ]);

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    const first = within(rows[0]);
    expect(first.getByRole("link")).toHaveAttribute(
      "href",
      "https://requests.example.com/movie/603",
    );
    expect(first.getByRole("link")).toHaveTextContent("The Matrix (1999)");
    expect(first.getByText(/by Alex/)).toBeInTheDocument();
    expect(first.getByText(t.badge.pending)).toBeInTheDocument();
    expect(first.getByText(t.is4k)).toBeInTheDocument();
    // The poster comes from Inspoter, never from TMDB or Seerr.
    expect(rows[0].querySelector("img")).toHaveAttribute(
      "src",
      "/api/integrations/seerr/poster/w92/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg",
    );

    const second = within(rows[1]);
    expect(second.getByText("Series #1399")).toBeInTheDocument();
    expect(second.getByText(t.badge.partial)).toBeInTheDocument();
    expect(rows[1].querySelector("img")).toBeNull();

    expect(screen.getByText("and 21 more")).toHaveAttribute(
      "href",
      "https://requests.example.com/requests",
    );
  });

  it("asks for a connection when none is chosen", () => {
    renderAt(size, null);
    expect(
      screen.getByText(enIntegrations.emptyState.notConfiguredTitle),
    ).toBeInTheDocument();
  });
});

describe("SeerrWidget states", () => {
  it("shows Overseerr's `available` in the completed cell", () => {
    renderAt(seerrMeta.defaultSize, {
      ...DATA,
      counts: { ...COUNTS, completed: null, available: 7 },
      countFields: ["completed"],
    });
    expect(document.querySelector("[data-slot=stat-tile]")?.textContent).toBe(
      `${t.count.available}7`,
    );
  });

  it("keeps the list when the counts are unavailable, and vice versa", () => {
    const { unmount } = renderAt(seerrMeta.defaultSize, {
      ...DATA,
      counts: "unavailable",
    });
    expect(screen.getByText(t.countsUnavailable)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    unmount();

    renderAt(seerrMeta.defaultSize, {
      ...DATA,
      requests: "unavailable",
      requestsTotal: null,
    });
    expect(screen.getByText(t.requestsUnavailable)).toBeInTheDocument();
    expect(document.querySelectorAll("[data-slot=stat-tile]")).toHaveLength(4);
  });

  it("says when no request matches, and shows open issues", () => {
    renderAt(seerrMeta.defaultSize, {
      ...DATA,
      openIssues: 4,
      requests: [],
      requestsTotal: 0,
    });
    expect(screen.getByText(t.empty)).toBeInTheDocument();
    expect(screen.getByText(t.issuesOpen)).toBeInTheDocument();
    expect(screen.queryByText(/more/)).not.toBeInTheDocument();
  });

  it("drops posters when they are switched off", () => {
    renderAt(seerrMeta.defaultSize, { ...DATA, showPosters: false });
    expect(document.querySelector("img")).toBeNull();
  });

  it("explains an empty selection", () => {
    renderAt(seerrMeta.defaultSize, {
      ...DATA,
      counts: null,
      openIssues: null,
      requests: null,
    });
    expect(screen.getByText(t.nothingSelected)).toBeInTheDocument();
  });
});
