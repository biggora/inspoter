// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";

import { renderWithIntl } from "../../../../test-utils";
import { MyspeedWidget } from "@/components/dashboards/widgets/integrations/myspeed-widget";
import type {
  MyspeedAverage,
  MyspeedPayload,
} from "@/lib/dashboards/integrations/myspeed/types";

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

// The tile only knows its width (container queries); jsdom evaluates none, so
// "min size" and "default size" are asserted structurally: what a 3×2 tile
// shows must not sit inside a width-gated element, and what a 4×3 tile adds
// must be gated on `@[16rem]/widget`. Pixel layout is not checked here.

const NOW = new Date("2026-12-11T12:00:00.000Z");
const GATE = "@[16rem]/widget:";

const average = (
  range: MyspeedAverage["range"],
  overrides: Partial<MyspeedAverage> = {},
): MyspeedAverage => ({
  range,
  sampleCount: 8,
  failedCount: 0,
  downloadMbit: 450,
  uploadMbit: 45.25,
  pingMs: 15,
  coverageHours: { "24h": 22, "7d": 166, "30d": 718 }[range],
  truncated: false,
  ...overrides,
});

const PAYLOAD: MyspeedPayload = {
  latest: {
    at: "2026-12-11T11:48:00.000Z",
    failed: false,
    downloadMbit: 412.4,
    uploadMbit: 38.6,
    pingMs: 9,
  },
  averages: [
    average("24h"),
    average("7d", { failedCount: 24, coverageHours: 94 }),
    average("30d", { failedCount: 208, coverageHours: 94 }),
  ],
  history: {
    range: "7d",
    points: [
      { at: "2026-12-10T00:00:00.000Z", downloadMbit: 400, uploadMbit: 40 },
      { at: "2026-12-10T03:00:00.000Z", downloadMbit: 500, uploadMbit: 50 },
      { at: "2026-12-10T06:00:00.000Z", downloadMbit: 450, uploadMbit: 45 },
    ],
  },
  paused: false,
  running: false,
  appUrl: "https://speed.example.com",
};

const escape = (text: string) => text.replace(/[[\]/@:\\]/g, "\\$&");

/** An element hidden below the gate width: itself or an ancestor shown from it. */
const isGated = (element: HTMLElement) =>
  element.closest(`[class*="hidden"][class*="${GATE}"]`) !== null;

const tileOf = (label: string) =>
  screen
    .getAllByText(label)
    .map((node) => node.closest<HTMLElement>("[data-slot=stat-tile]"))
    .find((node) => node !== null)!;

/** [the unit line shown when narrow, the unit beside the value when wide] */
const unitsOf = (tile: HTMLElement) =>
  [
    tile.querySelector<HTMLElement>(`[class="${GATE}hidden"]`)!,
    tile.querySelector<HTMLElement>(`[class*="${GATE}inline"]`)!,
  ] as const;

describe("MyspeedWidget", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("asks for a connection when none is chosen", () => {
    renderWithIntl(<MyspeedWidget data={null} />);
    expect(screen.getByText("No connection chosen")).toBeInTheDocument();
  });

  it("at min size shows the latest test and when it ran, ungated", () => {
    renderWithIntl(<MyspeedWidget data={PAYLOAD} />);

    for (const [label, value, unit] of [
      ["Download", "412", "Mbit/s"],
      ["Upload", "38.6", "Mbit/s"],
      ["Ping", "9", "ms"],
    ]) {
      const tile = tileOf(label);
      expect(isGated(tile)).toBe(false);
      // Narrow: the unit on a line of its own; wide: beside the value.
      const [narrowUnit, wideUnit] = unitsOf(tile);
      expect(narrowUnit.textContent).toBe(unit);
      expect(narrowUnit.className).toContain(`${GATE}hidden`);
      expect(wideUnit.textContent?.trim()).toBe(unit);
      expect(wideUnit.className).toMatch(
        new RegExp(`^hidden .*${escape(GATE)}inline`),
      );
      expect(wideUnit.parentElement?.textContent).toBe(`${value} ${unit}`);
    }
    const when = screen.getByText("Tested 12 min ago");
    expect(isGated(when)).toBe(false);
    // The failures of the month are named, ungated, by their smallest window.
    const failed = screen.getByText("24 failed tests in 7 d");
    expect(isGated(failed)).toBe(false);
    const link = screen.getByRole("link", { name: "Open MySpeed" });
    expect(link).toHaveAttribute("href", "https://speed.example.com");
    expect(isGated(link)).toBe(false);
  });

  it("at default size adds the averages table and the history, width-gated", () => {
    renderWithIntl(<MyspeedWidget data={PAYLOAD} />);

    const table = screen.getByRole("table", { hidden: true });
    expect(table.className).toContain(`${GATE}table`);
    const rows = within(table).getAllByRole("row", { hidden: true });
    expect(rows.map((row) => row.textContent)).toEqual([
      "AverageDownloadUploadPing",
      "24 h450 Mbit/s45.3 Mbit/s15 ms",
      "7 d · 4 d, based on the tests of the last 4 d450 Mbit/s45.3 Mbit/s15 ms",
      "30 d · 4 d, based on the tests of the last 4 d450 Mbit/s45.3 Mbit/s15 ms",
    ]);
    // The column header repeats the tiles above: for screen readers only.
    expect(rows[0].parentElement).toHaveClass("sr-only");

    const download = screen.getByRole("img", {
      name: "Download speed over 7 d",
      hidden: true,
    });
    const upload = screen.getByRole("img", {
      name: "Upload speed over 7 d",
      hidden: true,
    });
    expect(isGated(download)).toBe(true);
    expect(isGated(upload)).toBe(true);
  });

  it("says so when the last test failed, and shows the state flags", () => {
    renderWithIntl(
      <MyspeedWidget
        data={{
          ...PAYLOAD,
          latest: {
            at: "2026-12-11T09:00:00.000Z",
            failed: true,
            downloadMbit: null,
            uploadMbit: null,
            pingMs: null,
          },
          paused: true,
          running: true,
        }}
      />,
    );
    expect(screen.getByText("Last test failed")).toBeInTheDocument();
    expect(screen.getByText("Tested 3 h ago")).toBeInTheDocument();
    for (const label of ["Download", "Upload", "Ping"]) {
      expect(tileOf(label).textContent).toMatch(/^\D+—/);
    }
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText("Test running")).toBeInTheDocument();
  });

  it("switches to Gbit/s from 1000 Mbit/s and prints a dash for empty windows", () => {
    renderWithIntl(
      <MyspeedWidget
        data={{
          ...PAYLOAD,
          latest: { ...PAYLOAD.latest!, downloadMbit: 1234 },
          averages: [
            average("24h", {
              sampleCount: 0,
              downloadMbit: null,
              uploadMbit: null,
              pingMs: null,
              coverageHours: 0,
            }),
            average("7d"),
            average("30d"),
          ],
        }}
      />,
    );
    const [, wideUnit] = unitsOf(tileOf("Download"));
    expect(wideUnit.parentElement?.textContent).toBe("1.23 Gbit/s");
    const dayRow = screen.getAllByRole("row", { hidden: true })[1];
    expect(dayRow.textContent).toBe("24 h———");
  });

  it("explains a chart with too few points instead of drawing nothing", () => {
    renderWithIntl(
      <MyspeedWidget
        data={{
          ...PAYLOAD,
          history: {
            range: "24h",
            points: PAYLOAD.history!.points.slice(0, 1),
          },
        }}
      />,
    );
    expect(
      screen.getByText("Not enough tests for a chart yet."),
    ).toBeInTheDocument();
  });

  it("leaves the chart out when it is turned off", () => {
    renderWithIntl(<MyspeedWidget data={{ ...PAYLOAD, history: null }} />);
    expect(screen.queryByRole("img", { hidden: true })).toBeNull();
  });

  it("shows the no-tests state on an empty MySpeed", () => {
    renderWithIntl(
      <MyspeedWidget
        data={{
          ...PAYLOAD,
          latest: null,
          averages: PAYLOAD.averages.map((a) => ({
            ...a,
            sampleCount: 0,
            failedCount: 0,
            downloadMbit: null,
            uploadMbit: null,
            pingMs: null,
          })),
          history: { range: "7d", points: [] },
        }}
      />,
    );
    expect(
      screen.getByText("No speed tests have run yet."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table", { hidden: true })).toBeNull();
  });
});
