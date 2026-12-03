/**
 * The page the screenshots draw every form of step 9's charts and number
 * sheet on (e2e/screenshots.spec.ts), side by side, as no one page of the
 * app does: each chart in a card, over made-up numbers of the person's own
 * (`sample.ts`) in their units and language, and a button for each form of
 * the sheet, which opens it as a tile's tap does (`openSheet`). Today and
 * Trends (step 10 of docs/quantified.md) place them on the app's pages,
 * which the screenshots draw too, from the stand-in API. Every word on it
 * is the app's own. Each part the screenshots take on their own is marked
 * `data-shot`.
 */
import { timeZoneOf, type Period } from "@hearth/shared";
import { useMemo, useState, type ReactNode } from "react";
import { Card, CardHeader } from "../components/card";
import { Page } from "../components/shell/page";
import { BarChart } from "../numbers/bar-chart";
import type { ChartTarget } from "../numbers/chart";
import { addDays } from "../numbers/days";
import { chartLabels, chartSummary, chartTitle, dotsSummary, formatWeek, metricName, shownValues } from "../numbers/describe";
import { LineChart } from "../numbers/line-chart";
import { NumberSheet, numberSheetLabel, openSheet, type NumberMetric } from "../numbers/sheet";
import { Sparkline } from "../numbers/sparkline";
import { YearDots } from "../numbers/year-dots";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Dialog } from "../ui";
import { formatDayOf, formatMonthOf, formatShortDay } from "../wealth/money";
import { around, daysFrom, logged, metOf, sampleMetric, series, type Value } from "./sample";

/** A person's today in their zone: "2026-12-03". */
function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** The last day of the period that starts on a day. */
function endOf(start: string, by: Period): string {
  if (by === "day") return start;
  if (by === "week") return addDays(start, 6);
  const [year, month] = [Number(start.slice(0, 4)), Number(start.slice(5, 7))];
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** The metrics drawn, in the colours a person might give them. */
const METRICS = {
  sleep: sampleMetric("sleep", "blue", { target: 480 }),
  steps: sampleMetric("steps", "teal", { target: 70_000, targetPer: "week" }),
  weight: sampleMetric("weight", "purple", { better: "neither", target: 68 }),
  mood: sampleMetric("mood", "amber"),
  workout: sampleMetric("workout", "orange", { target: 30 }),
  restingHeartRate: sampleMetric("resting_heart_rate", "pink", { better: "lower", target: 60 }),
  variability: sampleMetric("heart_rate_variability", "green"),
  distance: sampleMetric("distance", "green", { target: 60, targetPer: "month" }),
  study: sampleMetric("study", "purple", { target: 60 }),
  focus: sampleMetric("focus", "teal", { target: 120 }),
} as const;

/** The words and units a metric is shown in, for the reader. */
function useShown(metric: NumberMetric) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const name = metricName(metric, t);
  const values = shownValues(metric, user, t, locale);
  const target: ChartTarget | null = metric.target === null ? null : { value: values.shown(metric.target), better: metric.better };
  return { t, locale, name, values, target };
}

function LineCard({ metric, points, from, to, compact = false }: { metric: NumberMetric; points: readonly Value[]; from: string; to: string; compact?: boolean }) {
  const { t, locale, name, values, target } = useShown(metric);
  const shown = points.map(({ day, value }) => ({ day, value: values.shown(value), met: metOf(values.shown(value), target) }));
  const formatDay = (day: string) => (daysFrom(from, to) > 62 ? formatDayOf(day, locale) : formatShortDay(day, locale));
  return (
    <Card>
      <CardHeader title={name} />
      <LineChart
        points={shown}
        from={from}
        to={to}
        color={metric.color}
        target={target}
        title={chartTitle(name, { from, to }, "day", t, locale)}
        summary={chartSummary(shown, { by: "day", target, format: values.format }, t, locale)}
        formatValue={values.format}
        formatDay={formatDay}
        labels={chartLabels("day", name, t)}
        compact={compact}
      />
    </Card>
  );
}

function BarsCard({ metric, by, periods }: { metric: NumberMetric; by: Period; periods: ReadonlyArray<{ day: string; value: number | null }> }) {
  const { t, locale, name, values, target } = useShown(metric);
  const bars = periods.map(({ day, value }) => {
    const shown = value === null ? null : values.shown(value);
    return { start: day, value: shown, met: shown === null ? null : metOf(shown, target) };
  });
  const from = periods[0]?.day ?? "";
  const to = endOf(periods[periods.length - 1]?.day ?? from, by);
  const formatPeriod = (start: string) =>
    by === "week" ? formatWeek(start, t, locale) : by === "month" ? formatMonthOf(start, locale) : formatShortDay(start, locale);
  const summed = bars.flatMap((bar) => (bar.value === null ? [] : [{ value: bar.value, met: bar.met }]));
  return (
    <Card>
      <CardHeader title={name} />
      <BarChart
        bars={bars}
        color={metric.color}
        target={target}
        title={chartTitle(name, { from, to }, by, t, locale)}
        summary={chartSummary(summed, { by, target, format: values.format }, t, locale)}
        formatValue={values.format}
        formatPeriod={formatPeriod}
        labels={chartLabels(by, name, t)}
      />
    </Card>
  );
}

function DotsCard({ metric, days, from, to }: { metric: NumberMetric; days: readonly Value[]; from: string; to: string }) {
  const { t, locale, name, values, target } = useShown(metric);
  const shown = days.map(({ day, value }) => ({ day, value: values.shown(value), met: metOf(values.shown(value), target) }));
  const month = new Intl.DateTimeFormat(locale === "zh" ? "zh-Hans-CN" : "en-US", { month: "short", timeZone: "UTC" });
  return (
    <Card>
      <CardHeader title={name} />
      <YearDots
        days={shown}
        from={from}
        to={to}
        color={metric.color}
        title={chartTitle(name, { from, to }, "dots", t, locale)}
        summary={dotsSummary(shown, t, locale)}
        formatValue={values.format}
        formatDay={(day) => formatShortDay(day, locale)}
        formatMonth={(day) => month.format(new Date(`${day}T00:00:00Z`))}
        labels={chartLabels("day", name, t)}
      />
    </Card>
  );
}

/** A tile much as Today shows one (`numbers/today.tsx`): the metric's name, its latest value and its last seven days. */
function Tile({ metric, points, from, to }: { metric: NumberMetric; points: readonly Value[]; from: string; to: string }) {
  const { t, locale, name, values, target } = useShown(metric);
  const shown = points.map(({ day, value }) => ({ day, value: values.shown(value), met: metOf(values.shown(value), target) }));
  const latest = shown[shown.length - 1];
  return (
    <Card className="gap-1">
      <h3 className="clip text-sm font-medium text-fg-2">{name}</h3>
      <p className="num text-lg font-semibold">{latest ? values.format(latest.value) : null}</p>
      <Sparkline
        points={shown}
        from={from}
        to={to}
        color={metric.color}
        title={chartTitle(name, { from, to }, "day", t, locale)}
        summary={chartSummary(shown, { by: "day", target, format: values.format }, t, locale)}
        formatValue={values.format}
        formatDay={(day) => formatShortDay(day, locale)}
        labels={chartLabels("day", name, t)}
      />
    </Card>
  );
}

/** A sheet opened: its metric, and the last value and yesterday's it starts from. */
type Sheet = { metric: NumberMetric; last: number | null; yesterday: number | null };

const Shot = ({ name, children }: { name: string; children: ReactNode }) => (
  <div data-shot={name} className="flex flex-col gap-[var(--hearth-gap)]">
    {children}
  </div>
);

export function ShotsPage() {
  const { t, locale } = usePreferences();
  const { user, spaces } = useSession();
  const space = spaces.find((candidate) => candidate.kind === "personal") ?? null;
  const today = useMemo(() => todayIn(timeZoneOf(user)), [user]);
  const [open, setOpen] = useState<Sheet | null>(null);

  const data = useMemo(() => {
    const month = addDays(today, -29);
    const week = addDays(today, -6);
    const year = addDays(today, -364);
    return {
      month,
      week,
      year,
      sleep: logged(series(today, "day", 30, 1, around(380, 500, 5, 8), 450)),
      restingHeartRate: logged(series(today, "day", 30, 2, around(57, 66, 0.5, 10), 61)),
      weight: logged(series(today, "day", 365, 3, around(69.4, 71.2, 0.1, 6), 70.2)),
      variability: logged(series(today, "day", 30, 4, around(38, 72, 1, 9), 54)),
      focus: [{ day: today, value: 95 }],
      steps: series(today, "week", 12, 5, around(52_000, 88_000, 1, 10), 31_250),
      workout: series(today, "day", 30, 6, around(10, 70, 5, 3), 40),
      distance: series(today, "month", 12, 7, around(28, 84, 0.1, 12), 12.4),
      balance: series(today, "day", 14, 14, around(-650, 250, 10, 7), -320),
      workoutYear: logged(series(today, "day", 365, 8, around(10, 70, 5, 2), 40)),
      moodYear: logged(series(today, "day", 365, 9, around(1, 5, 1, 4), 4)),
      tiles: {
        sleep: logged(series(today, "day", 7, 10, around(380, 500, 5), 450)),
        steps: logged(series(today, "day", 7, 11, around(4_000, 13_000, 1), 8_432)),
        weight: logged(series(today, "day", 7, 12, around(70.1, 70.6, 0.1, 4), 70.2)),
        mood: logged(series(today, "day", 7, 16, around(2, 5, 1, 5), 4)),
      },
    };
  }, [today]);

  if (!space) return null;
  // Of one's own: in the person's own words, never translated, so here in the language they would write them in.
  const pages = sampleMetric("own", "orange", { name: locale === "zh" ? "读书页数" : "Pages read", unit: locale === "zh" ? "页" : "pages" });
  const balance = sampleMetric("own", "pink", {
    name: locale === "zh" ? "热量差" : "Calorie balance",
    unit: locale === "zh" ? "千卡" : "kcal",
    better: "lower",
    target: -300,
  });
  const sheets: Sheet[] = [
    { metric: METRICS.sleep, last: 450, yesterday: 420 },
    { metric: METRICS.steps, last: 8_432, yesterday: 12_345 },
    { metric: METRICS.weight, last: 70.2, yesterday: 70.4 },
    { metric: METRICS.mood, last: 4, yesterday: 3 },
    { metric: sampleMetric("distance", "green"), last: 5.2, yesterday: 3.4 },
    { metric: pages, last: 24, yesterday: 30 },
  ];

  return (
    <Page title="Hearth">
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        <Shot name="tiles">
          <div className="grid grid-cols-2 gap-[var(--hearth-gap)] md:grid-cols-4">
            <Tile metric={METRICS.sleep} points={data.tiles.sleep} from={data.week} to={today} />
            <Tile metric={METRICS.steps} points={data.tiles.steps} from={data.week} to={today} />
            <Tile metric={METRICS.weight} points={data.tiles.weight} from={data.week} to={today} />
            <Tile metric={METRICS.mood} points={data.tiles.mood} from={data.week} to={today} />
          </div>
          <Card>
            <div className="flex flex-wrap gap-2">
              {sheets.map((sheet) => (
                <Button key={sheet.metric.id} size="sm" aria-haspopup="dialog" data-shot-sheet={sheet.metric.kind} onClick={() => openSheet(() => setOpen(sheet))}>
                  {numberSheetLabel(sheet.metric, t)}
                </Button>
              ))}
            </div>
          </Card>
        </Shot>
        <Shot name="lines">
          <LineCard metric={METRICS.sleep} points={data.sleep} from={data.month} to={today} />
          <LineCard metric={METRICS.restingHeartRate} points={data.restingHeartRate} from={data.month} to={today} />
          <LineCard metric={METRICS.weight} points={data.weight} from={data.year} to={today} />
          <LineCard metric={METRICS.variability} points={data.variability} from={data.month} to={today} />
        </Shot>
        <Shot name="lines-few">
          <LineCard metric={METRICS.sleep} points={data.sleep} from={data.month} to={today} compact />
          <LineCard metric={METRICS.study} points={[]} from={data.month} to={today} />
          <LineCard metric={METRICS.focus} points={data.focus} from={data.month} to={today} />
        </Shot>
        <Shot name="bars">
          <BarsCard metric={METRICS.steps} by="week" periods={data.steps} />
          <BarsCard metric={METRICS.workout} by="day" periods={data.workout} />
          <BarsCard metric={METRICS.distance} by="month" periods={data.distance} />
          <BarsCard metric={balance} by="day" periods={data.balance} />
        </Shot>
        <Shot name="dots">
          <DotsCard metric={METRICS.workout} days={data.workoutYear} from={data.year} to={today} />
          <DotsCard metric={METRICS.mood} days={data.moodYear} from={data.year} to={today} />
        </Shot>
      </div>
      <Dialog open={open !== null} onClose={() => setOpen(null)} label={open ? numberSheetLabel(open.metric, t) : ""}>
        {open ? (
          <NumberSheet
            space={space}
            metric={open.metric}
            today={today}
            last={open.last}
            yesterday={open.yesterday}
            onClose={() => setOpen(null)}
            onLogged={() => setOpen(null)}
          />
        ) : null}
      </Dialog>
    </Page>
  );
}
