// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";

import { renderWithIntl } from "../../../../test-utils";
import { ProwlarrWidget } from "@/components/dashboards/widgets/integrations/prowlarr-widget";
import type { ProwlarrPayload } from "@/lib/dashboards/integrations/prowlarr/types";

vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// The tile adapts to its width with container queries, which jsdom does not
// evaluate. So "minimum" vs "default" size is proven by what is always in the
// DOM (the compact headline) and by which blocks carry the width gates that
// reveal them: the indexer list from 18rem (a 4-column tile), the per-row
// detail and health messages from 32rem (6 columns).

const PAYLOAD: ProwlarrPayload = {
  version: "3.1.0.5799",
  counts: { total: 5, enabled: 3, disabled: 2, failing: 1 },
  stats: {
    window: "7d",
    queries: 1042,
    grabs: 76,
    failedQueries: 34,
    failedGrabs: 1,
  },
  health: {
    errors: 1,
    warnings: 1,
    items: [
      { level: "error", message: "Indexers have no definition: Echo" },
      { level: "warning", message: "Indexers unavailable: Bravo" },
    ],
  },
  unavailable: [],
  indexers: [
    {
      id: 2,
      name: "Bravo Index",
      state: "failing",
      protocol: "torrent",
      privacy: "semiPrivate",
      disabledUntil: "2026-12-11T12:30:00Z",
      queries: 30,
      grabs: 0,
      failedQueries: 30,
      avgResponseMs: 1800,
    },
    {
      id: 4,
      name: "Delta Torrents",
      state: "disabled",
      protocol: "torrent",
      privacy: "public",
      disabledUntil: null,
      queries: 0,
      grabs: 0,
      failedQueries: 0,
      avgResponseMs: null,
    },
    {
      id: 1,
      name: "Alpha Tracker",
      state: "healthy",
      protocol: "usenet",
      privacy: "private",
      disabledUntil: null,
      queries: 120,
      grabs: 9,
      failedQueries: 4,
      avgResponseMs: 640,
    },
  ],
  indexersMatched: 5,
  appUrl: "https://prowlarr.example.com",
};

describe("ProwlarrWidget", () => {
  it("asks for a connection when none is chosen", () => {
    renderWithIntl(<ProwlarrWidget data={null} />);
    expect(screen.getByText("Manage connections")).toBeInTheDocument();
  });

  it("at the minimum size: enabled/total, failing pill, stats line, health count", () => {
    const { container } = renderWithIntl(<ProwlarrWidget data={PAYLOAD} />);

    // Always visible — no width gate on any of these.
    expect(screen.getByText("3/5")).toBeInTheDocument();
    expect(screen.getByText("1 failing")).toBeInTheDocument();
    expect(screen.getByText("1,042")).toBeInTheDocument();
    expect(screen.getByText("76")).toBeInTheDocument();
    expect(screen.getByText("7 days")).toBeInTheDocument();
    expect(screen.getByText("2 health issues")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Prowlarr" })).toHaveAttribute(
      "href",
      "https://prowlarr.example.com",
    );
    expect(screen.getByText("v3.1.0.5799")).toBeInTheDocument();

    // Hidden until the tile is wide enough.
    const list = container.querySelector('[data-slot="prowlarr-indexers"]');
    expect(list).toHaveClass("hidden", "@[18rem]/widget:flex");
    expect(screen.getByText("Failed queries").parentElement).toHaveClass(
      "hidden",
      "@[18rem]/widget:flex",
    );
  });

  it("at the default size: the indexer list, failing first, with 'and N more'", () => {
    const { container } = renderWithIntl(<ProwlarrWidget data={PAYLOAD} />);
    const list = container.querySelector(
      '[data-slot="prowlarr-indexers"]',
    ) as HTMLElement;

    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Bravo Index"),
      expect.stringContaining("Delta Torrents"),
      expect.stringContaining("Alpha Tracker"),
    ]);
    // State is named, not only coloured.
    expect(within(rows[0]).getByRole("img", { name: "Failing" })).toBeTruthy();
    expect(within(rows[0]).getByText(/^Blocked until /)).toBeInTheDocument();
    expect(within(rows[1]).getAllByText("Disabled").length).toBeGreaterThan(0);
    expect(within(rows[2]).getByRole("img", { name: "Private" })).toBeTruthy();
    expect(within(rows[2]).getByText("120 / 9")).toBeInTheDocument();
    expect(within(list).getByText("and 2 more")).toBeInTheDocument();

    // Wide-only detail is in the DOM but gated at 32rem.
    expect(within(rows[2]).getByText("640 ms")).toHaveClass(
      "hidden",
      "@[32rem]/widget:inline",
    );
    expect(within(rows[2]).getByText("3% failed")).toHaveClass("hidden");
    expect(
      container.querySelector('[data-slot="prowlarr-health"]'),
    ).toHaveClass("hidden", "@[32rem]/widget:flex");
  });

  it("says all is well when nothing is failing", () => {
    renderWithIntl(
      <ProwlarrWidget
        data={{
          ...PAYLOAD,
          counts: { total: 3, enabled: 3, disabled: 0, failing: 0 },
          health: { errors: 0, warnings: 0, items: [] },
        }}
      />,
    );
    expect(screen.getByText("All healthy")).toBeInTheDocument();
    expect(screen.queryByText(/health issue/)).not.toBeInTheDocument();
  });

  it("explains an instance without indexers", () => {
    renderWithIntl(
      <ProwlarrWidget
        data={{
          ...PAYLOAD,
          counts: { total: 0, enabled: 0, disabled: 0, failing: 0 },
          indexers: [],
          indexersMatched: 0,
        }}
      />,
    );
    expect(
      screen.getByText("No indexers are configured in Prowlarr."),
    ).toBeInTheDocument();
    expect(screen.queryByText("All healthy")).not.toBeInTheDocument();
  });

  it("marks the blocks that could not be loaded instead of failing", () => {
    renderWithIntl(
      <ProwlarrWidget
        data={{
          ...PAYLOAD,
          stats: null,
          health: null,
          unavailable: ["stats", "health"],
          version: null,
        }}
      />,
    );
    expect(
      screen.getByText("Search statistics unavailable"),
    ).toBeInTheDocument();
    expect(screen.getByText("Health checks unavailable")).toBeInTheDocument();
    expect(screen.queryByText(/^v\d/)).not.toBeInTheDocument();
  });
});
