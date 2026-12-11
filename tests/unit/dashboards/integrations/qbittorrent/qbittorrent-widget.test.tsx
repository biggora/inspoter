// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";

import { renderWithIntl } from "../../../../test-utils";
import { QbittorrentConfigFields } from "@/components/dashboards/widgets/integrations/qbittorrent-config-fields";
import { QbittorrentWidget } from "@/components/dashboards/widgets/integrations/qbittorrent-widget";
import {
  buildPayload,
  parseMaindata,
} from "@/lib/dashboards/integrations/qbittorrent/map";
import { qbittorrentConfigSchema } from "@/lib/dashboards/integrations/qbittorrent/schema";
import type { QbittorrentPayload } from "@/lib/dashboards/integrations/qbittorrent/types";
import type { WidgetTargets } from "@/lib/services/dashboard-widget-targets";
import { MAINDATA_4X, MAINDATA_5X, MAINDATA_EMPTY } from "./fixtures";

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

// The tile only gets `data`; its size is a width container query on the frame
// (`@container/widget`), which jsdom does not evaluate. So "minimum size" is
// asserted as the contract the layout relies on: the speeds and counts come
// first, and the wide-only details carry `@lg/widget` classes.

function payload(
  body: unknown = MAINDATA_5X,
  options: Record<string, unknown> = {},
): QbittorrentPayload {
  return buildPayload(
    parseMaindata(body),
    qbittorrentConfigSchema.parse(options),
    "https://qbt.example.com",
  );
}

describe("QbittorrentWidget", () => {
  it("asks for a connection when none is chosen", () => {
    renderWithIntl(<QbittorrentWidget data={null} />);
    expect(screen.getByText("No connection chosen")).toBeInTheDocument();
  });

  it("renders the default size: speeds, counts, list, footer", () => {
    const { container } = renderWithIntl(
      <QbittorrentWidget data={payload(MAINDATA_5X, { limit: 3 })} />,
    );

    expect(screen.getByText("Download")).toBeInTheDocument();
    expect(screen.getByText("12.4 MB/s")).toBeInTheDocument();
    expect(screen.getByText("1.2 MB/s")).toBeInTheDocument();
    expect(screen.getByText("Limit 5.0 MB/s")).toBeInTheDocument();
    expect(screen.getByText("4 downloading")).toBeInTheDocument();
    expect(screen.getByText("2 seeding")).toBeInTheDocument();
    expect(screen.getByText("2 stopped")).toBeInTheDocument();
    expect(screen.getByText("1 with errors")).toBeInTheDocument();
    expect(screen.getByText("Alternative speed")).toBeInTheDocument();

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    const first = within(rows[0]);
    expect(first.getByText("Alpha Linux 24.04 ISO")).toBeInTheDocument();
    expect(first.getByText(/Downloading · 42%/)).toBeInTheDocument();
    expect(first.getByText(/ETA 2h 5m/)).toBeInTheDocument();
    expect(first.getByText("↓ 8.6 MB/s")).toBeInTheDocument();
    expect(
      first.getByRole("progressbar", { name: "Alpha Linux 24.04 ISO" }),
    ).toHaveAttribute("aria-valuenow", "42");
    expect(screen.getByText("+1 more")).toBeInTheDocument();

    expect(screen.getByText("Global ratio")).toBeInTheDocument();
    expect(screen.getByText("1.37")).toBeInTheDocument();
    expect(screen.getByText("1.2 TB")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open qBittorrent" }),
    ).toHaveAttribute("href", "https://qbt.example.com");

    // Wide-only details are present but hidden below the @lg width.
    expect(screen.getByText("All time").parentElement).toHaveClass(
      "hidden",
      "@lg/widget:flex",
    );
    expect(container.textContent).toContain("ratio 0.00");
  });

  it("orders the minimum-size content first", () => {
    const { container } = renderWithIntl(
      <QbittorrentWidget data={payload()} />,
    );
    const root = container.querySelector('[data-slot="qbittorrent-widget"]');
    const order = [...(root?.children ?? [])].map(
      (child) => child.textContent ?? "",
    );
    expect(order[0]).toContain("Download");
    expect(order[1]).toContain("downloading");
  });

  it("renders just speeds and counts when list and footer are off", () => {
    renderWithIntl(
      <QbittorrentWidget
        data={payload(MAINDATA_5X, { showTorrents: false, showFooter: false })}
      />,
    );
    expect(screen.getByText("12.4 MB/s")).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.queryByText("Global ratio")).not.toBeInTheDocument();
  });

  it("tells an empty filter from an empty library", () => {
    const { unmount } = renderWithIntl(
      <QbittorrentWidget data={payload(MAINDATA_4X)} />,
    );
    expect(
      screen.getByText("No torrents match the filter."),
    ).toBeInTheDocument();
    // 4.x: no ratio yet, no free space reported -> dashes, not zeros.
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    unmount();

    renderWithIntl(<QbittorrentWidget data={payload(MAINDATA_EMPTY)} />);
    expect(
      screen.getByText("qBittorrent has no torrents yet."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("0 B/s")).toHaveLength(2);
  });
});

describe("QbittorrentConfigFields", () => {
  const targets = { appConnections: [] } as unknown as WidgetTargets;

  it("shows the defaults for an empty config and patches the options", () => {
    const onChange = vi.fn();
    renderWithIntl(
      <QbittorrentConfigFields
        config={{ connectionId: null }}
        onChange={onChange}
        targets={targets}
        title={null}
      />,
    );

    expect(screen.getByLabelText("Torrents in the list")).toHaveValue(
      "downloading",
    );
    expect(screen.getByLabelText("Sort by")).toHaveValue("speed");
    expect(screen.getByLabelText("Rows in the list")).toHaveValue(5);

    fireEvent.change(screen.getByLabelText("Sort by"), {
      target: { value: "eta" },
    });
    expect(onChange).toHaveBeenCalledWith({ sort: "eta" });

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Show the torrent list" }),
    );
    expect(onChange).toHaveBeenCalledWith({ showTorrents: false });
  });

  it("hides the list options when the list is off", () => {
    renderWithIntl(
      <QbittorrentConfigFields
        config={{ connectionId: null, showTorrents: false }}
        onChange={vi.fn()}
        targets={targets}
        title={null}
      />,
    );
    expect(screen.queryByLabelText("Sort by")).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", {
        name: "Show ratio, free space and totals",
      }),
    ).toBeInTheDocument();
  });
});
