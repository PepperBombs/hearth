/**
 * A line over days, drawn by Hearth's own React as SVG (docs/quantified.md,
 * "Numbers", "Charts and colours"), to the standard every chart is drawn to
 * (`chart.tsx`): an image with a title, a sentence of what it shows for
 * screen readers, and a table of its values, with tabular numerals.
 * Wealth's net worth over time was the first (step 6); step 9 gave it a
 * metric's colour and target.
 *
 * Each point sits at its day, so a line of days that are not evenly spaced
 * (net worth's, a metric's with days missing) is drawn true. Wealth's line
 * is the accent, its area the accent's soft tint; a metric's is its own
 * colour with a dot at each value, over its target's band. A line at zero
 * shows where it crosses. The image stretches to its box; the line keeps its
 * width.
 */
import type { ColorName } from "../ui/palette";
import { ChartFigure, TargetMarks, colorStyle, dotsPath, spanOf, type ChartLabels, type ChartTarget } from "./chart";
import { dayNumber } from "./days";

export type LinePoint = { day: string; value: number; met?: boolean | null };

export type LineChartProps = {
  /** The days with a value, the oldest first, in the unit `formatValue` writes. */
  points: readonly LinePoint[];
  /** The first and last days of the span drawn; the first and last points' days where left out. */
  from?: string;
  to?: string;
  /** A metric's colour, which marks its line and its values; left out, the accent and its tint under the line. */
  color?: ColorName;
  /** A metric's target, in the same unit as the values: its band shows where a value is on target. */
  target?: ChartTarget | null;
  /** Names the image and its table, such as "Net worth from Dec 1, 2025 to Dec 1, 2026". */
  title: string;
  /** What the image shows, in a sentence, for whoever cannot see it. */
  summary: string;
  /** How a value is written, in the table. */
  formatValue: (value: number) => string;
  /** How a day is written, in the table and under the line. */
  formatDay: (day: string) => string;
  /** The table's columns and the words that open it. */
  labels: ChartLabels;
  /** For a card: shorter, its title and table read by screen readers alone. */
  compact?: boolean;
  className?: string;
};

const WIDTH = 600;
/** A dot at each value while there are few enough to tell apart. */
const MOST_DOTS = 62;

export function LineChart({ points, from, to, color, target = null, title, summary, formatValue, formatDay, labels, compact = false, className }: LineChartProps) {
  const height = compact ? 56 : 160;
  const first = from ?? points[0]?.day;
  const last = to ?? points[points.length - 1]?.day;
  const start = first === undefined ? 0 : dayNumber(first);
  const days = last === undefined ? 0 : dayNumber(last) - start;

  const { min, max } = spanOf(
    points.map((point) => point.value),
    target ? [target.value] : [],
  );
  const x = (day: string) => (days <= 0 ? WIDTH / 2 : ((dayNumber(day) - start) / days) * WIDTH);
  const y = (value: number) => height - ((value - min) / (max - min)) * height;
  const at = points.map((point) => [x(point.day), y(point.value)] as const);
  const line = at.map(([px, py], index) => `${index === 0 ? "M" : "L"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const area = `${line} L${(at[at.length - 1]?.[0] ?? WIDTH).toFixed(1)} ${height} L${(at[0]?.[0] ?? 0).toFixed(1)} ${height} Z`;

  return (
    <ChartFigure
      chart="line"
      title={title}
      summary={summary}
      labels={labels}
      rows={points.map((point) => ({ key: point.day, label: formatDay(point.day), value: formatValue(point.value), met: point.met }))}
      compact={compact}
      viewBox={`0 0 ${WIDTH} ${height}`}
      stretch
      imageClassName={compact ? "h-14" : "h-40"}
      className={className}
      below={
        first !== undefined && last !== undefined ? (
          <div className="num flex justify-between text-2xs text-fg-3" aria-hidden="true">
            <span>{formatDay(first)}</span>
            <span>{formatDay(last)}</span>
          </div>
        ) : null
      }
    >
      {target ? <TargetMarks target={target} y={y} width={WIDTH} height={height} /> : null}
      {color === undefined && target === null && at.length > 0 ? <path d={area} className="fill-accent-soft" stroke="none" /> : null}
      {min < 0 && max > 0 ? (
        <line x1={0} x2={WIDTH} y1={y(0)} y2={y(0)} className="stroke-line" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      ) : null}
      {color === undefined ? (
        <path d={line} className="stroke-accent" fill="none" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      ) : (
        <g style={colorStyle(color)} data-color={color}>
          {at.length > 1 ? (
            <path d={line} stroke="currentColor" fill="none" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          ) : null}
          {at.length <= MOST_DOTS ? (
            <path d={dotsPath(at)} stroke="currentColor" fill="none" strokeWidth={6} strokeLinecap="round" vectorEffect="non-scaling-stroke" data-dots={at.length} />
          ) : null}
        </g>
      )}
    </ChartFigure>
  );
}
