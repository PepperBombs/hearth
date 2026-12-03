/**
 * The charts of step 9 (docs/quantified.md, "Charts and colours"): a
 * metric's line over its target's band, bars by week, a year of dots and a
 * sparkline, each drawn as an image named by its title and described by a
 * sentence, with a table of its values, in English and in Chinese, from the
 * words `describe.ts` gives the pages that draw them. Each paints with the
 * theme's tokens alone, which are set for light and for dark and held to
 * their contrast by `tests/contrast.test.ts`.
 */
import type { Better, Locale } from "@hearth/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createTranslator } from "../i18n";
import { formatShortDay } from "../wealth/money";
import { BarChart } from "./bar-chart";
import { chartLabels, chartSummary, chartTitle, dotsSummary, formatWeek, metricName, shownValues } from "./describe";
import { LineChart } from "./line-chart";
import { Sparkline } from "./sparkline";
import type { NumberKind } from "./units";
import { YearDots } from "./year-dots";

afterEach(cleanup);

const person = { units: "metric", jin: false } as const;

/** What a page knows of a metric to chart it, in the reader's language. */
function words(kind: NumberKind, locale: Locale) {
  const t = createTranslator(locale);
  const metric = { kind, name: null, unit: null };
  return { t, name: metricName(metric, t), values: shownValues(metric, person, t, locale) };
}

/** Thirty days of sleep to Dec 3, three of them logged, against 8 hours a night. */
const FROM = "2026-11-04";
const TO = "2026-12-03";
const SLEEP = [
  { day: "2026-11-04", minutes: 390 },
  { day: "2026-11-14", minutes: 495 },
  { day: "2026-12-03", minutes: 450 },
];

function drawSleep(locale: Locale, { compact = false, better = "higher" as Better } = {}) {
  const { t, name, values } = words("sleep", locale);
  const target = { value: values.shown(480), better };
  const points = SLEEP.map(({ day, minutes }) => {
    const value = values.shown(minutes);
    return { day, value, met: better === "neither" ? null : better === "higher" ? value >= target.value : value <= target.value };
  });
  const title = chartTitle(name, { from: FROM, to: TO }, "day", t, locale);
  render(
    <LineChart
      points={points}
      from={FROM}
      to={TO}
      color="blue"
      target={target}
      title={title}
      summary={chartSummary(points, { by: "day", target, format: values.format }, t, locale)}
      formatValue={values.format}
      formatDay={(day) => formatShortDay(day, locale)}
      labels={chartLabels("day", name, t)}
      compact={compact}
    />,
  );
  return title;
}

/** The text of each row of a table, its header first. */
const rowsOf = (table: HTMLElement) => within(table).getAllByRole("row").map((row) => row.textContent);

/** The image's and table's title, the sentence that describes the image, and the table. */
function readChart(title: string) {
  const image = screen.getByRole("img", { name: title });
  const summary = document.getElementById(image.getAttribute("aria-describedby") ?? "")?.textContent;
  expect(screen.getByRole("figure", { name: title })).toBeTruthy();
  return { image, summary, table: screen.getByRole("table", { name: title }) };
}

/**
 * Every colour an image paints with: a metric's (`currentColor`, set from its
 * token), or a token's class. A colour written into the image would not
 * follow the theme.
 */
function paintsOf(image: Element): string[] {
  const paints = new Set<string>();
  for (const element of image.querySelectorAll("*")) {
    for (const attribute of ["fill", "stroke"]) {
      const value = element.getAttribute(attribute);
      if (value !== null && value !== "none") paints.add(value);
    }
    const style = element.getAttribute("style");
    if (style !== null) paints.add(style);
    for (const name of element.classList) if (/^(fill|stroke)-/.test(name)) paints.add(name);
  }
  return [...paints].sort();
}

describe("a metric's line", () => {
  it("is a titled image over its target's band, with a table of its values, in English", () => {
    const title = drawSleep("en");
    expect(title).toBe("Sleep from Nov 4, 2026 to Dec 3, 2026");
    const { image, summary, table } = readChart(title);
    expect(summary).toBe("Lowest 6.5 h, highest 8.25 h, latest 7.5 h. Target: 8 h or more. Days on target: 1 of 3.");
    expect(rowsOf(table)).toEqual(["DaySleepOn target", "Nov 46.5 hNo", "Nov 148.25 hYes", "Dec 37.5 hNo"]);
    expect(screen.getByText("Values by day").tagName).toBe("SUMMARY");

    // Each value sits at its day, a dot in the metric's colour, joined by its line.
    const dots = image.querySelector("[data-dots]");
    expect(dots?.getAttribute("data-dots")).toBe("3");
    const at = [...(dots?.getAttribute("d") ?? "").matchAll(/M([\d.]+) ([\d.]+)h0/g)].map((match) => [Number(match[1]), Number(match[2])] as const);
    expect(at.map(([x]) => x)).toEqual([0, 206.9, 600]);
    expect(image.querySelector('[data-color="blue"]')?.querySelectorAll("path")).toHaveLength(2);

    // Higher is better: the band runs from the target up, and only the night that met it is in it.
    const band = image.querySelector('[data-target="higher"] rect');
    const line = image.querySelector('[data-target="higher"] line');
    expect(band?.getAttribute("y")).toBe("0");
    expect(Number(band?.getAttribute("height"))).toBeCloseTo(Number(line?.getAttribute("y1")), 6);
    const top = Number(band?.getAttribute("height"));
    expect(at.map(([, y]) => y < top)).toEqual([false, true, false]);
    expect(line?.getAttribute("stroke-dasharray")).toBe("6 4");
  });

  it("says the same in Chinese", () => {
    const title = drawSleep("zh");
    expect(title).toBe("2026年11月4日 至 2026年12月3日 的睡眠");
    const { summary, table } = readChart(title);
    expect(summary).toBe("最低 6.5 小时，最高 8.25 小时，最近一次 7.5 小时。目标：不少于 8 小时。达标天数：3 天中有 1 天。");
    expect(rowsOf(table)).toEqual(["日期睡眠达标", "11月4日6.5 小时否", "11月14日8.25 小时是", "12月3日7.5 小时否"]);
    expect(screen.getByText("每天的数值").tagName).toBe("SUMMARY");
  });

  it("puts the band below a target where lower is better, and draws the target alone where neither is", () => {
    drawSleep("en", { better: "lower" });
    const band = document.querySelector('[data-target="lower"] rect');
    const line = document.querySelector('[data-target="lower"] line');
    expect(Number(band?.getAttribute("y"))).toBeCloseTo(Number(line?.getAttribute("y1")), 6);
    expect(Number(band?.getAttribute("y")) + Number(band?.getAttribute("height"))).toBeCloseTo(160, 6);
    expect(screen.getByRole("img").parentElement?.querySelector("p")?.textContent).toContain("Target: 8 h or less. Days on target: 2 of 3.");
    cleanup();

    const title = drawSleep("en", { better: "neither" });
    expect(document.querySelector('[data-target="neither"] rect')).toBeNull();
    expect(document.querySelector('[data-target="neither"] line')).toBeTruthy();
    const { summary, table } = readChart(title);
    expect(summary).toBe("Lowest 6.5 h, highest 8.25 h, latest 7.5 h. Target: 8 h.");
    // No value is on or off a target that has no better way, so the table has no column for it.
    expect(rowsOf(table)[0]).toBe("DaySleep");
  });

  it("keeps its title and table for screen readers alone on a card", () => {
    const title = drawSleep("en", { compact: true });
    const { table } = readChart(title);
    expect(table.parentElement?.className).toContain("sr-only");
    expect(screen.getByRole("figure").querySelector("figcaption")?.className).toContain("sr-only");
    expect(screen.queryByText("Values by day")).toBeNull();
  });

  it("paints with the theme's tokens alone", () => {
    drawSleep("en");
    expect(paintsOf(screen.getByRole("img"))).toEqual(["color: var(--hearth-app-blue);", "currentColor", "fill-accent-soft", "stroke-fg-3"]);
  });
});

/** Four weeks of steps from Monday Nov 9, one of them not logged, against 70,000 a week. */
const WEEKS = [
  { start: "2026-11-09", value: 81234 },
  { start: "2026-11-16", value: null },
  { start: "2026-11-23", value: 65000 },
  { start: "2026-11-30", value: 12345 },
];

function drawSteps(locale: Locale) {
  const { t, name, values } = words("steps", locale);
  const target = { value: 70000, better: "higher" as const };
  const bars = WEEKS.map((week) => ({ ...week, met: week.value === null ? null : week.value >= target.value }));
  const logged = bars.flatMap((bar) => (bar.value === null ? [] : [{ value: bar.value, met: bar.met }]));
  const title = chartTitle(name, { from: "2026-11-09", to: "2026-12-06" }, "week", t, locale);
  render(
    <BarChart
      bars={bars}
      color="teal"
      target={target}
      title={title}
      summary={chartSummary(logged, { by: "week", target, format: values.format }, t, locale)}
      formatValue={values.format}
      formatPeriod={(start) => formatWeek(start, t, locale)}
      labels={chartLabels("week", name, t)}
    />,
  );
  return title;
}

describe("bars", () => {
  it("rise from zero for each week with a value, with a table of them, in English", () => {
    const title = drawSteps("en");
    expect(title).toBe("Steps by week from Nov 9, 2026 to Dec 6, 2026");
    const { image, summary, table } = readChart(title);
    expect(summary).toBe("Lowest 12,345 steps, highest 81,234 steps, latest 12,345 steps. Target: 70,000 steps or more. Weeks on target: 1 of 3.");
    expect(rowsOf(table)).toEqual(["WeekStepsOn target", "Week of Nov 981,234 stepsYes", "Week of Nov 2365,000 stepsNo", "Week of Nov 3012,345 stepsNo"]);
    expect(screen.getByText("Values by week").tagName).toBe("SUMMARY");

    // A week with no value has no bar; each bar stands on zero, and the one that met the target reaches its band.
    const bars = [...image.querySelectorAll("rect[data-bar]")];
    expect(bars.map((bar) => bar.getAttribute("data-bar"))).toEqual(["2026-11-09", "2026-11-23", "2026-11-30"]);
    for (const bar of bars) expect(Number(bar.getAttribute("y")) + Number(bar.getAttribute("height"))).toBeCloseTo(160, 0);
    const top = Number(image.querySelector('[data-target="higher"] line')?.getAttribute("y1"));
    expect(bars.map((bar) => Number(bar.getAttribute("y")) < top)).toEqual([true, false, false]);
    expect(paintsOf(image)).toEqual(["color: var(--hearth-app-teal);", "currentColor", "fill-accent-soft", "stroke-fg-3", "stroke-line"]);
  });

  it("keep a target below zero inside the image, its band with it", () => {
    // A count of one's own below zero, where higher is better, against a target lower than every value.
    const t = createTranslator("en");
    render(
      <BarChart
        bars={[
          { start: "2026-11-30", value: -3, met: true },
          { start: "2026-12-01", value: -5, met: true },
        ]}
        color="pink"
        target={{ value: -10, better: "higher" }}
        title="Balance"
        summary=""
        formatValue={String}
        formatPeriod={(start) => start}
        labels={chartLabels("day", "Balance", t)}
      />,
    );
    const image = screen.getByRole("img", { name: "Balance" });
    const at = Number(image.querySelector('[data-target="higher"] line')?.getAttribute("y1"));
    const band = image.querySelector('[data-target="higher"] rect');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThanOrEqual(160);
    expect(Number(band?.getAttribute("height"))).toBeCloseTo(at, 6);
    // Each bar hangs from zero down to its value, above the target: from the zero line, and as long as its value.
    const zero = Number(image.querySelector("line.stroke-line")?.getAttribute("y1"));
    const bars = [...image.querySelectorAll("rect[data-bar]")];
    for (const bar of bars) {
      expect(Number(bar.getAttribute("y"))).toBeCloseTo(zero, 0);
      expect(Number(bar.getAttribute("y")) + Number(bar.getAttribute("height"))).toBeLessThan(at);
    }
    const [three, five] = bars.map((bar) => Number(bar.getAttribute("height")));
    expect((five ?? 0) / (three ?? 1)).toBeCloseTo(5 / 3, 1);
  });

  it("end inside the image below zero as above it, never at its edge, as if cut off", () => {
    const t = createTranslator("en");
    const draw = (title: string, values: number[]) => (
      <BarChart
        bars={values.map((value, index) => ({ start: `2026-12-0${index + 1}`, value }))}
        color="pink"
        title={title}
        summary=""
        formatValue={String}
        formatPeriod={(start) => start}
        labels={chartLabels("day", title, t)}
      />
    );
    render(
      <>
        {draw("Both ways", [-600, 200])}
        {draw("Below zero", [-3, -5])}
      </>,
    );
    const ends = (name: string) =>
      [...screen.getByRole("img", { name }).querySelectorAll("rect[data-bar]")].map((bar) => {
        const top = Number(bar.getAttribute("y"));
        return { top, bottom: top + Number(bar.getAttribute("height")) };
      });
    // 800 from the end of one bar to the end of the other, and 8% of that to spare past each: 64 of 928
    // (to within the tenth of a unit a bar is written to).
    const [down, up] = ends("Both ways");
    expect(up?.top).toBeCloseTo((64 / 928) * 160, 0);
    expect(160 - (down?.bottom ?? 160)).toBeCloseTo((64 / 928) * 160, 0);
    // With nothing above zero, zero is the top edge the bars hang from, as it is the bottom one they stand on.
    const below = screen.getByRole("img", { name: "Below zero" });
    expect(Number(below.querySelector("line.stroke-line")?.getAttribute("y1"))).toBeCloseTo(0, 6);
    expect(160 - (ends("Below zero")[1]?.bottom ?? 160)).toBeCloseTo((0.4 / 5.4) * 160, 0);
  });

  it("say the same in Chinese", () => {
    const title = drawSteps("zh");
    expect(title).toBe("2026年11月9日 至 2026年12月6日 每周的步数");
    const { summary, table } = readChart(title);
    expect(summary).toBe("最低 12,345 步，最高 81,234 步，最近一次 12,345 步。目标：不少于 70,000 步。达标周数：3 周中有 1 周。");
    expect(rowsOf(table)).toEqual(["周步数达标", "11月9日起的一周81,234 步是", "11月23日起的一周65,000 步否", "11月30日起的一周12,345 步否"]);
    expect(screen.getByText("每周的数值").tagName).toBe("SUMMARY");
  });
});

/** Twenty days of workouts, three logged, against 30 minutes a day. */
const DOTS_FROM = "2026-11-25";
const DOTS_TO = "2026-12-14";
const WORKOUTS = [
  { day: "2026-11-25", value: 45 },
  { day: "2026-11-27", value: 20 },
  { day: "2026-12-01", value: 30 },
];

function drawWorkouts(locale: Locale, target: number | null = 30) {
  const { t, name, values } = words("workout", locale);
  const days = WORKOUTS.map((day) => ({ ...day, met: target === null ? null : day.value >= target }));
  const title = chartTitle(name, { from: DOTS_FROM, to: DOTS_TO }, "dots", t, locale);
  render(
    <YearDots
      days={days}
      from={DOTS_FROM}
      to={DOTS_TO}
      color="orange"
      title={title}
      summary={dotsSummary(days, t, locale)}
      formatValue={values.format}
      formatDay={(day) => formatShortDay(day, locale)}
      formatMonth={(day) => (locale === "zh" ? `${Number(day.slice(5, 7))}月` : "Dec")}
      labels={chartLabels("day", name, t)}
    />,
  );
  return title;
}

describe("a year of dots", () => {
  it("draws every day, a dot for a day on target, a ring for one off it, a small grey dot for one with none, in English", () => {
    const title = drawWorkouts("en");
    expect(title).toBe("Days of Workout from Nov 25, 2026 to Dec 14, 2026");
    const { image, summary, table } = readChart(title);
    expect(summary).toBe("Days with a value: 3. Days on target: 2 of 3.");
    expect(rowsOf(table)).toEqual(["DayWorkoutOn target", "Nov 2545 minYes", "Nov 2720 minNo", "Dec 130 minYes"]);

    // Monday on top: Wednesday Nov 25 is the third dot of the first week's column.
    expect(image.querySelectorAll("circle")).toHaveLength(20);
    const on = image.querySelectorAll('circle[data-met="true"]');
    const off = image.querySelector('circle[data-met="false"]');
    expect([...on].map((dot) => dot.getAttribute("data-day"))).toEqual(["2026-11-25", "2026-12-01"]);
    expect([on[0]?.getAttribute("cx"), on[0]?.getAttribute("cy")]).toEqual(["6", "30"]);
    expect(on[0]?.getAttribute("fill")).toBe("currentColor");
    expect([off?.getAttribute("fill"), off?.getAttribute("stroke")]).toEqual(["none", "currentColor"]);
    expect(image.querySelectorAll("circle.fill-soft")).toHaveLength(17);
    expect(image.getAttribute("viewBox")).toBe("0 0 48 84");
    // The months over the columns are for the eye; the title says the span.
    expect(screen.getByText("Dec").closest('[aria-hidden="true"]')).toBeTruthy();
    expect(paintsOf(image)).toEqual(["color: var(--hearth-app-orange);", "currentColor", "fill-soft"]);
  });

  it("says the same in Chinese, and marks no day on or off a target where there is none", () => {
    const title = drawWorkouts("zh", null);
    expect(title).toBe("2026年11月25日 至 2026年12月14日 每天的运动");
    const { image, summary, table } = readChart(title);
    expect(summary).toBe("有数值的天数：3。");
    expect(rowsOf(table)).toEqual(["日期运动", "11月25日45 分钟", "11月27日20 分钟", "12月1日30 分钟"]);
    expect(image.querySelectorAll('circle[data-met="none"]')).toHaveLength(3);
  });
});

describe("a sparkline", () => {
  function drawSparkline(locale: Locale) {
    const { t, name, values } = words("weight", locale);
    const points = [
      { day: "2026-11-27", value: 70.4 },
      { day: "2026-11-30", value: 70.1 },
      { day: "2026-12-03", value: 69.8 },
    ];
    const title = chartTitle(name, { from: "2026-11-27", to: "2026-12-03" }, "day", t, locale);
    render(
      <Sparkline
        points={points}
        from="2026-11-27"
        to="2026-12-03"
        color="purple"
        title={title}
        summary={chartSummary(points, { by: "day", target: null, format: values.format }, t, locale)}
        formatValue={values.format}
        formatDay={(day) => formatShortDay(day, locale)}
        labels={chartLabels("day", name, t)}
      />,
    );
    return title;
  }

  it("is a small titled line for a tile, its title and table for screen readers alone, in both languages", () => {
    const title = drawSparkline("en");
    expect(title).toBe("Weight from Nov 27, 2026 to Dec 3, 2026");
    const { image, summary, table } = readChart(title);
    expect(summary).toBe("Lowest 69.8 kg, highest 70.4 kg, latest 69.8 kg.");
    expect(rowsOf(table)).toEqual(["DayWeight", "Nov 2770.4 kg", "Nov 3070.1 kg", "Dec 369.8 kg"]);
    expect(table.parentElement?.className).toContain("sr-only");
    expect(screen.getByRole("figure").querySelector("figcaption")?.className).toContain("sr-only");
    // A dot at the latest, at the right end.
    expect(image.querySelector('path[stroke-width="5"]')?.getAttribute("d")).toMatch(/^M120\.0 [\d.]+h0$/);
    expect(paintsOf(image)).toEqual(["color: var(--hearth-app-purple);", "currentColor"]);
    cleanup();

    const zh = drawSparkline("zh");
    expect(zh).toBe("2026年11月27日 至 2026年12月3日 的体重");
    expect(readChart(zh).summary).toBe("最低 69.8 千克，最高 70.4 千克，最近一次 69.8 千克。");
  });

  it("puts each point at its day, so that days with none keep their room", () => {
    render(
      <Sparkline
        points={[
          { day: "2026-11-27", value: 70.4 },
          { day: "2026-12-02", value: 70.1 },
          { day: "2026-12-03", value: 69.8 },
        ]}
        from="2026-11-27"
        to="2026-12-03"
        color="purple"
        title="Weight"
        summary=""
        formatValue={String}
        formatDay={(day) => day}
        labels={chartLabels("day", "Weight", createTranslator("en"))}
      />,
    );
    // Six days wide: Nov 27 at the left end, Dec 2 five sixths along, Dec 3 at the right end.
    const line = screen.getByRole("img", { name: "Weight" }).querySelector('path[stroke-width="1.5"]');
    expect(line?.getAttribute("d")?.match(/[ML][\d.]+ /g)?.map((move) => Number(move.slice(1)))).toEqual([0, 100, 120]);
  });
});

describe("a chart with no values", () => {
  it("says there are none", () => {
    const { t } = words("sleep", "en");
    expect(chartSummary([], { by: "day", target: null, format: String }, t, "en")).toBe("No values yet.");
    expect(dotsSummary([], createTranslator("zh"), "zh")).toBe("还没有数值。");
  });

  it("says so under the image too, a line, bars or a year of dots, with no empty table to open, in both languages", () => {
    for (const locale of ["en", "zh"] as const) {
      const { t, name, values } = words("study", locale);
      const labels = chartLabels("day", name, t);
      const summary = chartSummary([], { by: "day", target: null, format: values.format }, t, locale);
      const empty = t("chart.empty");
      const day = (value: string) => formatShortDay(value, locale);
      render(
        <>
          <LineChart
            points={[]}
            from={FROM}
            to={TO}
            color="purple"
            target={{ value: 60, better: "higher" }}
            title="Line"
            summary={summary}
            formatValue={values.format}
            formatDay={day}
            labels={labels}
          />
          <BarChart
            bars={[
              { start: FROM, value: null },
              { start: TO, value: null },
            ]}
            color="purple"
            title="Bars"
            summary={summary}
            formatValue={values.format}
            formatPeriod={day}
            labels={labels}
          />
          <YearDots days={[]} from={FROM} to={TO} color="purple" title="Dots" summary={dotsSummary([], t, locale)} formatValue={values.format} formatDay={day} labels={labels} />
        </>,
      );
      for (const chart of ["Line", "Bars", "Dots"]) {
        const figure = screen.getByRole("figure", { name: chart });
        // The image is described by the sentence, which the eye reads under it, once.
        expect(within(figure).getByRole("img", { name: chart, description: empty })).toBeTruthy();
        const seen = within(figure)
          .getAllByText(empty)
          .filter((element) => !element.closest(".sr-only"));
        expect(seen).toHaveLength(1);
        expect(within(figure).queryByText(labels.values)).toBeNull();
        expect(within(figure).queryByRole("table")).toBeNull();
      }
      cleanup();
    }
  });

  it("has no table on a card or a tile either, not even for screen readers, its image described by the sentence, in both languages", () => {
    for (const locale of ["en", "zh"] as const) {
      const { t, name, values } = words("study", locale);
      const labels = chartLabels("day", name, t);
      const summary = chartSummary([], { by: "day", target: null, format: values.format }, t, locale);
      const empty = t("chart.empty");
      const day = (value: string) => formatShortDay(value, locale);
      const shared = { color: "purple", summary, formatValue: values.format, labels } as const;
      render(
        <>
          <LineChart {...shared} compact points={[]} from={FROM} to={TO} title="Line" formatDay={day} />
          <BarChart {...shared} compact bars={[{ start: TO, value: null }]} title="Bars" formatPeriod={day} />
          <YearDots {...shared} compact days={[]} from={FROM} to={TO} title="Dots" summary={dotsSummary([], t, locale)} formatDay={day} />
          <Sparkline {...shared} points={[]} from={FROM} to={TO} title="Sparkline" formatDay={day} />
        </>,
      );
      for (const chart of ["Line", "Bars", "Dots", "Sparkline"]) {
        const figure = screen.getByRole("figure", { name: chart });
        expect(within(figure).getByRole("img", { name: chart, description: empty })).toBeTruthy();
        expect(within(figure).queryByRole("table")).toBeNull();
      }
      cleanup();
    }
  });
});
