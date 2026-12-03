/**
 * A sparkline (docs/quantified.md, "Charts and colours"): a small line of a
 * metric's last days in its colour, with a dot at the latest, for a tile or
 * a list row. Drawn to the standard of `chart.tsx`, always compact: its title
 * and table of values are there for screen readers alone. Each point sits at
 * its day; the image stretches to its box and the line keeps its width.
 */
import type { ColorName } from "../ui/palette";
import { ChartFigure, colorStyle, dotsPath, spanOf, type ChartLabels } from "./chart";
import { dayNumber } from "./days";
import type { LinePoint } from "./line-chart";

export type SparklineProps = {
  /** The days with a value, the oldest first. */
  points: readonly LinePoint[];
  /** The first and last days of the span: seven days, thirty, to today. */
  from: string;
  to: string;
  color: ColorName;
  title: string;
  summary: string;
  formatValue: (value: number) => string;
  formatDay: (day: string) => string;
  labels: ChartLabels;
  className?: string;
};

const WIDTH = 120;
const HEIGHT = 32;

export function Sparkline({ points, from, to, color, title, summary, formatValue, formatDay, labels, className }: SparklineProps) {
  const start = dayNumber(from);
  const days = dayNumber(to) - start;
  const { min, max } = spanOf(points.map((point) => point.value));
  const x = (day: string) => (days <= 0 ? WIDTH / 2 : ((dayNumber(day) - start) / days) * WIDTH);
  const y = (value: number) => HEIGHT - ((value - min) / (max - min)) * HEIGHT;
  const at = points.map((point) => [x(point.day), y(point.value)] as const);
  const latest = at[at.length - 1];

  return (
    <ChartFigure
      chart="sparkline"
      title={title}
      summary={summary}
      labels={labels}
      rows={points.map((point) => ({ key: point.day, label: formatDay(point.day), value: formatValue(point.value), met: point.met }))}
      compact
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      stretch
      imageClassName="h-8"
      className={className}
    >
      <g style={colorStyle(color)} data-color={color}>
        {at.length > 1 ? (
          <path
            d={at.map(([px, py], index) => `${index === 0 ? "M" : "L"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ")}
            stroke="currentColor"
            fill="none"
            strokeWidth={1.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {latest ? <path d={dotsPath([latest])} stroke="currentColor" fill="none" strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" /> : null}
      </g>
    </ChartFigure>
  );
}
