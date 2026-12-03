/**
 * The line chart, drawn to the standard step 9's charts reuse
 * (docs/quantified.md, "Charts and colours"): an image with a title and a
 * sentence of what it shows, and a table of its values.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LineChart } from "./line-chart";

const POINTS = [
  { day: "2026-10-01", value: -500 },
  { day: "2026-11-01", value: 250 },
  { day: "2026-12-01", value: 1000 },
];

function draw(compact = false) {
  render(
    <LineChart
      compact={compact}
      points={POINTS}
      title="Net worth from Oct 1 to Dec 1"
      summary="From −$5.00 to $10.00."
      formatValue={(value) => `${value / 100}`}
      formatDay={(day) => day.slice(5)}
      labels={{ values: "Values by day", period: "Day", value: "Net worth" }}
    />,
  );
}

afterEach(cleanup);

describe("the line chart", () => {
  it("is a titled image with a sentence of what it shows, and a table of every value", () => {
    draw();
    const image = screen.getByRole("img", { name: "Net worth from Oct 1 to Dec 1" });
    expect(image.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(image.getAttribute("aria-describedby") ?? "")?.textContent).toBe("From −$5.00 to $10.00.");
    expect(screen.getByRole("figure", { name: "Net worth from Oct 1 to Dec 1" })).toBeTruthy();
    const table = screen.getByRole("table", { name: "Net worth from Oct 1 to Dec 1" });
    expect(within(table).getAllByRole("row").map((row) => row.textContent)).toEqual(["DayNet worth", "10-01-5", "11-012.5", "12-0110"]);
    // The table opens from "Values by day"; the line crosses zero, which a dashed line marks.
    expect(screen.getByText("Values by day").tagName).toBe("SUMMARY");
    expect(image.querySelectorAll("line")).toHaveLength(1);
    expect(image.querySelectorAll("path")).toHaveLength(2);
  });

  it("keeps its title and table for screen readers alone on a card", () => {
    draw(true);
    expect(screen.getByRole("img", { name: "Net worth from Oct 1 to Dec 1" })).toBeTruthy();
    const table = screen.getByRole("table", { name: "Net worth from Oct 1 to Dec 1" });
    expect(table.parentElement?.className).toContain("sr-only");
    expect(screen.queryByText("Values by day")).toBeNull();
  });
});
