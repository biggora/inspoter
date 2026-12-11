// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";

import { renderWithIntl } from "../../../../test-utils";
import { RadarrWidget } from "@/components/dashboards/widgets/integrations/radarr-widget";
import {
  defaultPayload,
  fullPayload,
  minimalPayload,
} from "../servarr/payloads";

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

// The Radarr tile at its sizes. Container queries are CSS, which jsdom does not
// evaluate, so "size" here is what the tile is asked to show: the minimum tile
// is one counter, the default tile counters + health + queue (the body scrolls
// past what fits), and a large one every section.

describe("RadarrWidget", () => {
  it("asks for a connection when none is chosen", () => {
    renderWithIntl(<RadarrWidget data={null} />);
    expect(screen.getByText("No connection chosen")).toBeInTheDocument();
  });

  it("renders the minimum tile: one counter and the open link", () => {
    const { container } = renderWithIntl(
      <RadarrWidget data={minimalPayload("radarr")} />,
    );
    expect(screen.getByText("Missing")).toBeInTheDocument();
    expect(screen.getByText("1,234")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Radarr" })).toHaveAttribute(
      "href",
      "https://arr.example.test",
    );
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(container.textContent).not.toContain("NaN");
  });

  it("renders the default tile: counters, health and the queue", () => {
    const { container } = renderWithIntl(
      <RadarrWidget data={defaultPayload("radarr")} />,
    );
    expect(screen.getByText("1 warning")).toBeInTheDocument();
    expect(
      screen.getByText("Indexers unavailable due to failures: ExampleTracker"),
    ).toBeInTheDocument();
    // The queued counter (its label also names the stalled row's state).
    expect(screen.getAllByText("Queued")).toHaveLength(2);
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(
      screen.getByText("Some downloads need attention"),
    ).toBeInTheDocument();

    const queue = screen.getByRole("region", { name: "Queue" });
    expect(within(queue).getByText("Example Title")).toBeInTheDocument();
    expect(within(queue).getByText("Example Subtitle")).toBeInTheDocument();
    expect(within(queue).getByText("Downloading")).toBeInTheDocument();
    // One progress bar: the stalled row has no size, so no bar and no NaN.
    const bars = within(queue).getAllByRole("progressbar");
    expect(bars).toHaveLength(1);
    expect(bars[0]).toHaveAttribute("aria-valuenow", "43");
    expect(bars[0]).toHaveAccessibleName("Example Title");
    expect(within(queue).getByText("No connections")).toBeInTheDocument();
    expect(within(queue).getByText("2 more movies")).toBeInTheDocument();
    expect(container.textContent).not.toContain("NaN");
  });

  it("renders a large tile with every section, empty and failed parts", () => {
    const { container } = renderWithIntl(
      <RadarrWidget data={fullPayload("radarr")} />,
    );
    expect(screen.getByText("All checks pass")).toBeInTheDocument();
    // The missing count timed out: a dash, the rest still renders.
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Movies")).toBeInTheDocument();
    expect(screen.getByText("24")).toBeInTheDocument();
    expect(screen.getByText("5.0 TB")).toBeInTheDocument();
    expect(screen.getByText("Nothing downloading")).toBeInTheDocument();
    const upcoming = screen.getByRole("region", { name: "Upcoming" });
    expect(within(upcoming).getByText("Coming Soon")).toBeInTheDocument();
    expect(
      within(upcoming).getByRole("img", { name: "Downloaded" }),
    ).toBeInTheDocument();
    // Radarr says which release date it is.
    expect(screen.getByText("Digital")).toBeInTheDocument();
    expect(screen.getByText("4.0 TB free of 6.0 TB")).toBeInTheDocument();
    expect(container.textContent).not.toContain("NaN");
  });

  it("says a section could not be loaded instead of hiding it", () => {
    renderWithIntl(
      <RadarrWidget
        data={{
          ...defaultPayload("radarr"),
          queue: null,
          failed: { queue: "TIMEOUT" },
        }}
      />,
    );
    const queue = screen.getByRole("region", { name: "Queue" });
    expect(
      within(queue).getByText("Could not load this part."),
    ).toHaveAttribute("title", "The app did not answer in time.");
  });
});
