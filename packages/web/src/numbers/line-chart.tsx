/**
 * A line over days, drawn by Hearth's own React as SVG (docs/quantified.md,
 * "Numbers", "Charts and colours"): an image with a title, a sentence of what
 * it shows for screen readers, and a table of its values, with tabular
 * numerals. Wealth's net worth over time is the first (step 6); step 9's
 * charts are drawn to the same standard and reuse it.
 *
 * The line is the accent, its area the accent's soft tint, and a line at
 * zero shows where it crosses. The image stretches to its box; the line
 * keeps its width.
 */
import { useId } from "react";
import { cx } from "../lib/cx";

export type LinePoint = { day: string; value: number };

export type LineChartProps = {
  points: readonly LinePoint[];
  /** Names the image and its table, such as "Net worth from Dec 1, 2025 to Dec 1, 2026". */
  title: string;
  /** What the image shows, in a sentence, for whoever cannot see it. */
  summary: string;
  /** How a value is written, in the table. */
  formatValue: (value: number) => string;
  /** How a day is written, in the table and under the line. */
  formatDay: (day: string) => string;
  /** The table's columns and the words that open it. */
  labels: { values: string; day: string; value: string };
  /** For a card: shorter, its title and table read by screen readers alone. */
  compact?: boolean;
  className?: string;
};

const WIDTH = 600;

export function LineChart({ points, title, summary, formatValue, formatDay, labels, compact = false, className }: LineChartProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const summaryId = `${id}-summary`;
  const height = compact ? 56 : 160;

  const values = points.map((point) => point.value);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max - min < 1) {
    // A flat line sits in the middle.
    const room = Math.max(100, Math.abs(max) * 0.05);
    max += room;
    min -= room;
  }
  const pad = (max - min) * 0.08;
  min -= pad;
  max += pad;
  const x = (index: number) => (points.length === 1 ? WIDTH / 2 : (index / (points.length - 1)) * WIDTH);
  const y = (value: number) => height - ((value - min) / (max - min)) * height;
  const line = points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`).join(" ");
  const area = `${line} L${WIDTH} ${height} L0 ${height} Z`;
  const first = points[0];
  const last = points[points.length - 1];

  const table = (
    <table className="w-full text-left text-xs">
      <caption className="sr-only">{title}</caption>
      <thead>
        <tr className="text-fg-3">
          <th scope="col" className="py-1 font-medium">
            {labels.day}
          </th>
          <th scope="col" className="py-1 text-right font-medium">
            {labels.value}
          </th>
        </tr>
      </thead>
      <tbody className="num">
        {points.map((point) => (
          <tr key={point.day} className="border-t border-line">
            <th scope="row" className="py-1 font-normal text-fg-2">
              {formatDay(point.day)}
            </th>
            <td className="py-1 text-right">{formatValue(point.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <figure className={cx("m-0 flex min-w-0 flex-col gap-1.5", className)} aria-labelledby={titleId} data-chart="line">
      <figcaption id={titleId} className={compact ? "sr-only" : "text-xs text-fg-3"}>
        {title}
      </figcaption>
      <svg
        role="img"
        aria-labelledby={titleId}
        aria-describedby={summaryId}
        viewBox={`0 0 ${WIDTH} ${height}`}
        preserveAspectRatio="none"
        className={cx("block w-full overflow-visible", compact ? "h-14" : "h-40")}
      >
        <path d={area} className="fill-accent-soft" stroke="none" />
        {min < 0 && max > 0 ? (
          <line x1={0} x2={WIDTH} y1={y(0)} y2={y(0)} className="stroke-line" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        ) : null}
        <path d={line} className="stroke-accent" fill="none" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <p id={summaryId} className="sr-only">
        {summary}
      </p>
      {first && last && !compact ? (
        <div className="num flex justify-between text-2xs text-fg-3" aria-hidden="true">
          <span>{formatDay(first.day)}</span>
          <span>{formatDay(last.day)}</span>
        </div>
      ) : null}
      {compact ? (
        // A table is as wide as its cells whatever its own width, so it is hidden inside a box that is not.
        <div className="sr-only">{table}</div>
      ) : (
        <details className="text-xs">
          <summary className="w-fit cursor-pointer text-fg-2">{labels.values}</summary>
          <div className="mt-1 max-h-64 overflow-y-auto">{table}</div>
        </details>
      )}
    </figure>
  );
}
