/**
 * Bars, one for each day, week or month of a span (docs/quantified.md,
 * "Charts and colours"), drawn to the standard of `chart.tsx`: an image with
 * a title and a sentence, and a table of its values. Each bar rises from
 * zero in the metric's colour (or hangs from it, below zero), over its
 * target's band where it has one, so a bar that reaches into the band met
 * it. A period with no value has no bar, and no row in the table.
 */
import type { ColorName } from "../ui/palette";
import { ChartFigure, TargetMarks, colorStyle, type ChartLabels, type ChartTarget } from "./chart";

/** One period: its first day, its value (null for none) and whether it met its target. */
export type Bar = { start: string; value: number | null; met?: boolean | null };

export type BarChartProps = {
  /** Every period of the span, the oldest first, with or without a value. */
  bars: readonly Bar[];
  color: ColorName;
  target?: ChartTarget | null;
  title: string;
  summary: string;
  formatValue: (value: number) => string;
  /** How a period is written, in the table and under the bars: "Dec 1", "Week of Nov 30". */
  formatPeriod: (start: string) => string;
  labels: ChartLabels;
  compact?: boolean;
  className?: string;
};

const WIDTH = 600;

export function BarChart({ bars, color, target = null, title, summary, formatValue, formatPeriod, labels, compact = false, className }: BarChartProps) {
  const height = compact ? 56 : 160;
  const values = bars.flatMap((bar) => (bar.value === null ? [] : [bar.value]));
  // Bars rise from zero, so zero is always in the span, and so is a target, whose band would otherwise spill out of the image.
  const marks = [0, ...values, ...(target ? [target.value] : [])];
  let low = Math.min(...marks);
  let high = Math.max(...marks);
  if (high === low) high = low + 1;
  // Room past the longest bar, above zero and below it alike, so that no bar ends at the image's edge as if cut off there;
  // none on a side of zero that nothing reaches, where zero is the edge the bars stand on or hang from.
  const room = (high - low) * 0.08;
  if (high > 0) high += room;
  if (low < 0) low -= room;
  const y = (value: number) => height - ((value - low) / (high - low)) * height;
  const slot = WIDTH / Math.max(1, bars.length);
  const width = slot * (bars.length > 14 ? 0.7 : 0.6);
  const zero = y(0);
  const first = bars[0];
  const last = bars[bars.length - 1];

  return (
    <ChartFigure
      chart="bars"
      title={title}
      summary={summary}
      labels={labels}
      rows={bars.flatMap((bar) => (bar.value === null ? [] : [{ key: bar.start, label: formatPeriod(bar.start), value: formatValue(bar.value), met: bar.met }]))}
      compact={compact}
      viewBox={`0 0 ${WIDTH} ${height}`}
      stretch
      imageClassName={compact ? "h-14" : "h-40"}
      className={className}
      below={
        first && last ? (
          <div className="num flex justify-between text-2xs text-fg-3" aria-hidden="true">
            <span>{formatPeriod(first.start)}</span>
            <span>{formatPeriod(last.start)}</span>
          </div>
        ) : null
      }
    >
      {target ? <TargetMarks target={target} y={y} width={WIDTH} height={height} /> : null}
      <g style={colorStyle(color)} data-color={color}>
        {bars.map((bar, index) =>
          bar.value === null ? null : (
            <rect
              key={bar.start}
              data-bar={bar.start}
              x={(index * slot + (slot - width) / 2).toFixed(1)}
              y={Math.min(zero, y(bar.value)).toFixed(1)}
              width={width.toFixed(1)}
              height={Math.abs(zero - y(bar.value)).toFixed(1)}
              fill="currentColor"
            />
          ),
        )}
      </g>
      <line x1={0} x2={WIDTH} y1={zero} y2={zero} className="stroke-line" vectorEffect="non-scaling-stroke" />
    </ChartFigure>
  );
}
