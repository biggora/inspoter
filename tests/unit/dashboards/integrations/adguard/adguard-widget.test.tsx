// @vitest-environment jsdom

import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// next-intl's Link renders no anchor without a Next router; a plain <a> keeps
// the "open in AdGuard" link assertable.
vi.mock("@/i18n/navigation", () => ({
  Link: ({
    href,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { renderWithIntl } from "../../../../test-utils";
import { AdguardConfigFields } from "@/components/dashboards/widgets/integrations/adguard-config-fields";
import { AdguardWidget } from "@/components/dashboards/widgets/integrations/adguard-widget";
import {
  statsSchema,
  statusSchema,
} from "@/lib/dashboards/integrations/adguard/parse";
import { buildPayload } from "@/lib/dashboards/integrations/adguard/resolver";
import type { AdguardPayload } from "@/lib/dashboards/integrations/adguard/types";
import {
  STATS,
  STATS_EMPTY_TRAFFIC,
  STATUS,
  STATUS_OFF,
  STATUS_PAUSED,
} from "./fixtures";

// The tile at the three sizes the plan names. Its layout follows the measured
// body size, so ResizeObserver is stubbed with the body px of each grid size
// (72 px rows, 16 px gaps, ~61 px of header and padding; ~85 px columns on a
// 1200 px board).
const BODY_PX = {
  "2x2": { width: 160, height: 99 },
  "4x3": { width: 364, height: 187 },
  "6x4": { width: 566, height: 275 },
} as const;

let nextSize: { width: number; height: number } | null = null;

class FakeResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe() {
    if (!nextSize) return;
    this.callback(
      [{ contentRect: nextSize } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
  disconnect() {}
  unobserve() {}
}

function payload(
  overrides: { status?: object; stats?: object; enabled?: boolean } = {},
  config: Partial<Parameters<typeof buildPayload>[0]["config"]> = {},
): AdguardPayload {
  return buildPayload({
    status: statusSchema.parse(overrides.status ?? STATUS),
    stats: statsSchema.parse(overrides.stats ?? STATS),
    statsConfig: { enabled: overrides.enabled ?? true, intervalMs: 86_400_000 },
    windowFallback: false,
    config: {
      showGraph: true,
      showTopBlocked: true,
      showTopClients: true,
      showTopQueried: false,
      limit: 5,
      ...config,
    },
    link: "https://dns.example.com",
  });
}

async function renderAt(
  size: keyof typeof BODY_PX | null,
  data: AdguardPayload | null,
) {
  nextSize = size ? BODY_PX[size] : null;
  const view = renderWithIntl(<AdguardWidget data={data} />);
  await act(async () => {});
  return view;
}

describe("AdguardWidget", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    nextSize = null;
  });

  it("asks for a connection while none is chosen", async () => {
    await renderAt("4x3", null);
    expect(screen.getByText("No connection chosen")).toBeInTheDocument();
    expect(screen.queryByText("Queries")).toBeNull();
  });

  it("2x2: only the blocked share and 'N of M', no chip while protection is on", async () => {
    const { container } = await renderAt("2x2", payload());
    expect(
      container.querySelector("[data-tier]")?.getAttribute("data-tier"),
    ).toBe("compact");
    expect(screen.getByText("15.4%")).toBeInTheDocument();
    expect(
      screen.getByText("1,540 of 10K queries blocked"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Protection on")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText("Top blocked")).toBeNull();
  });

  it("2x2: shows the chip when protection is paused or off", async () => {
    await renderAt("2x2", payload({ status: STATUS_PAUSED }));
    expect(screen.getByText("Paused · resumes in 10 min")).toBeInTheDocument();
  });

  it("4x3: chip, window, four figures and the graph, but no list", async () => {
    const { container } = await renderAt("4x3", payload());
    expect(
      container.querySelector("[data-tier]")?.getAttribute("data-tier"),
    ).toBe("standard");
    expect(screen.getByText("Protection on")).toBeInTheDocument();
    expect(screen.getByText("Last 24 hours")).toBeInTheDocument();
    expect(screen.getByText("Queries")).toBeInTheDocument();
    // Counts of 10 000 and more are shortened below the large tier.

    expect(screen.getByText("10K")).toBeInTheDocument();
    expect(screen.getByText("Blocked share")).toBeInTheDocument();
    expect(screen.getByText("7.6 ms")).toBeInTheDocument();
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(
      /^Queries over time\. Peak: [\d,]+ queries, \d+% blocked\.$/,
    );
    expect(screen.queryByText("Top blocked")).toBeNull();
    expect(screen.queryByText("Open AdGuard Home")).toBeNull();
  });

  it("6x4: breakdown, every enabled list, version and link", async () => {
    const { container } = await renderAt("6x4", payload());
    expect(
      container.querySelector("[data-tier]")?.getAttribute("data-tier"),
    ).toBe("large");
    expect(
      screen.getByText(
        "Filters 1,500 · Safe Browsing 30 · Parental 10 · Safe Search enforced 20",
      ),
    ).toBeInTheDocument();
    const blocked = screen.getByText("Top blocked").closest("section")!;
    // Domains are plain text, never links.
    expect(
      within(blocked).getByText("ads.example.net").closest("a"),
    ).toBeNull();
    expect(within(blocked).getByText("600 · 38%")).toBeInTheDocument();
    expect(screen.getByText("Top clients")).toBeInTheDocument();
    expect(screen.queryByText("Top queried")).toBeNull();
    expect(screen.getByText("AdGuard Home v1.0.1")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open AdGuard Home" }),
    ).toHaveAttribute("href", "https://dns.example.com");
  });

  it("renders the default layout before the tile is measured", async () => {
    const { container } = await renderAt(null, payload());
    expect(
      container.querySelector("[data-tier]")?.getAttribute("data-tier"),
    ).toBe("standard");
  });

  it("says statistics are off instead of drawing zeroes, chip still shown", async () => {
    await renderAt("6x4", payload({ enabled: false, status: STATUS_OFF }));
    expect(
      screen.getByText("Statistics are turned off in AdGuard Home."),
    ).toBeInTheDocument();
    expect(screen.getByText("Protection off")).toBeInTheDocument();
    expect(screen.queryByText("Queries")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("shows zero traffic without NaN or a graph", async () => {
    const { container } = await renderAt(
      "6x4",
      payload({ stats: STATS_EMPTY_TRAFFIC }),
    );
    expect(
      screen.getByText("No queries in this period yet."),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/NaN|Infinity/);
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getAllByText("Nothing yet.")).toHaveLength(2);
  });
});

describe("AdguardConfigFields", () => {
  it("shows the defaults and patches each option", async () => {
    const onChange = vi.fn();
    renderWithIntl(
      <AdguardConfigFields
        config={{ connectionId: null }}
        onChange={onChange}
        targets={{ appConnections: [] } as never}
        title={null}
      />,
    );
    const user = userEvent.setup();

    expect(screen.getByLabelText("Time range")).toHaveValue("instance");
    expect(
      screen.getByRole("checkbox", { name: "Show the query graph" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Show top clients" }),
    ).not.toBeChecked();
    expect(screen.getByLabelText("Rows per list")).toHaveValue(5);

    await user.selectOptions(screen.getByLabelText("Time range"), "7d");
    expect(onChange).toHaveBeenLastCalledWith({ range: "7d" });
    await user.click(
      screen.getByRole("checkbox", { name: "Show top clients" }),
    );
    expect(onChange).toHaveBeenLastCalledWith({ showTopClients: true });
  });
});
