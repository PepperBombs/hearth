/**
 * A year of dots (docs/quantified.md, "Charts and colours", and a metric's
 * page under "Pages"): every day of a span, a year to today, as a dot in a
 * column for its week, Monday at the top. A day that met its target, or has
 * a value where there is none to meet, is a dot in the metric's colour; a day
 * with a value that missed it, a ring of that colour, so the two differ in
 * shape, not in colour alone; a day with none, a small grey dot. Drawn to the
 * standard of `chart.tsx`: an image with a title and a sentence, and a table
 * of the days with a value. The image keeps its shape.
 */
import { cx } from "../lib/cx";
import type { ColorName } from "../ui/palette";
import { ChartFigure, colorStyle, type ChartLabels } from "./chart";
import { addDays, dayNumber, weekdayOf } from "./days";

/** A day with a value, and whether it met its target (null where none applies). */
export type DotDay = { day: string; value: number; met: boolean | null };

export type YearDotsProps = {
  /** The days with a value. */
  days: readonly DotDay[];
  /** The first and last days drawn, both included: a year, to today. */
  from: string;
  to: string;
  color: ColorName;
  title: string;
  summary: string;
  formatValue: (value: number) => string;
  formatDay: (day: string) => string;
  /** A month's short name, over the column its first day is in: "Dec", "12月". Left out: none. */
  formatMonth?: (day: string) => string;
  labels: ChartLabels;
  compact?: boolean;
  className?: string;
};

/** Each day's square, in the image's own units. */
const CELL = 12;

export function YearDots({ days, from, to, color, title, summary, formatValue, formatDay, formatMonth, labels, compact = false, className }: YearDotsProps) {
  const monday = addDays(from, -weekdayOf(from));
  const start = dayNumber(monday);
  const count = Math.max(0, dayNumber(to) - dayNumber(from) + 1);
  const weeks = Math.max(1, Math.ceil((dayNumber(to) - start + 1) / 7));
  const byDay = new Map(days.map((day) => [day.day, day]));
  const place = (day: string) => {
    const offset = dayNumber(day) - start;
    return { column: Math.floor(offset / 7), row: offset % 7 };
  };

  const dots = Array.from({ length: count }, (_, index) => {
    const day = addDays(from, index);
    const { column, row } = place(day);
    const cx = column * CELL + CELL / 2;
    const cy = row * CELL + CELL / 2;
    const value = byDay.get(day);
    if (!value) return <circle key={day} cx={cx} cy={cy} r={2} className="fill-soft" />;
    if (value.met === false) return <circle key={day} data-day={day} data-met="false" cx={cx} cy={cy} r={3.75} fill="none" stroke="currentColor" strokeWidth={1.5} />;
    return <circle key={day} data-day={day} data-met={value.met === null ? "none" : "true"} cx={cx} cy={cy} r={4.5} fill="currentColor" />;
  });

  // Each month's name over the column of its first day, where that day is drawn and there is room for it.
  const months: Array<{ day: string; column: number }> = [];
  for (let index = 0; index < count; index++) {
    const day = addDays(from, index);
    const { column } = place(day);
    if (day.endsWith("-01") && column <= weeks - 3) months.push({ day, column });
  }

  const sorted = [...days].filter((day) => day.day >= from && day.day <= to).sort((a, b) => (a.day < b.day ? -1 : 1));
  return (
    <ChartFigure
      chart="dots"
      title={title}
      summary={summary}
      labels={labels}
      rows={sorted.map((day) => ({ key: day.day, label: formatDay(day.day), value: formatValue(day.value), met: day.met }))}
      compact={compact}
      viewBox={`0 0 ${weeks * CELL} ${7 * CELL}`}
      stretch={false}
      imageClassName="h-auto"
      className={className}
      above={
        formatMonth && months.length > 0 ? (
          // Over half a year of weeks on a narrow screen, every other month, so that their names keep apart.
          <div className="@container relative h-4 overflow-hidden text-2xs text-fg-3" aria-hidden="true">
            {months.map((month) => (
              <span
                key={month.day}
                className={cx("absolute top-0 whitespace-nowrap", weeks > 26 && "@max-[32rem]:even:hidden")}
                style={{ left: `${(month.column / weeks) * 100}%` }}
              >
                {formatMonth(month.day)}
              </span>
            ))}
          </div>
        ) : null
      }
    >
      <g style={colorStyle(color)} data-color={color}>
        {dots}
      </g>
    </ChartFigure>
  );
}
