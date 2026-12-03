/**
 * What every chart is (docs/quantified.md, "Numbers", "Charts and
 * colours"): a figure whose SVG is an image named by its title and
 * described by a sentence, for whoever cannot see it, with a table of its
 * values in tabular numerals: in <details> under the image, or, where the
 * chart is compact (a card, a tile, a sparkline), for screen readers alone.
 * A chart with no values has no table, not even for screen readers: its
 * sentence ("No values yet.") describes the image, and where the chart is
 * not compact stands under it too.
 * The line, the bars and the dots are drawn in the theme's tokens alone, so
 * they follow light and dark: a metric's colour (one of `COLORS`, which
 * `tests/contrast.test.ts` holds at 3:1 on a card and on the band), the
 * accent's soft tint for a target's band, the third text colour for the
 * target's own line.
 */
import { useId, type ReactNode } from "react";
import type { Better } from "@hearth/shared";
import { cx } from "../lib/cx";
import type { ColorName } from "../ui/palette";

/** One row of a chart's table: a day, week or month, its value as written, and whether it met its target. */
export type ChartRow = { key: string; label: string; value: string; met?: boolean | null };

/** The words of a chart's table. */
export type ChartLabels = {
  /** What opens the table: "Values by day". */
  values: string;
  /** Its first column: "Day", "Week", "Month". */
  period: string;
  /** Its second: what the values are, such as "Sleep". */
  value: string;
  /** A third, where a target says which values met it: "On target", "Yes", "No". */
  met?: { header: string; yes: string; no: string };
};

/** A target in the values' own unit, and which way of it is better; its band shows where a value is on target. */
export type ChartTarget = { value: number; better: Better };

/** A metric's colour, for its line, bars and dots to draw with (`currentColor`). */
export const colorStyle = (color: ColorName) => ({ color: `var(--hearth-app-${color})` });

type FigureProps = {
  chart: "line" | "bars" | "dots" | "sparkline";
  title: string;
  summary: string;
  labels: ChartLabels;
  rows: readonly ChartRow[];
  /** For a card or a tile: its title and table for screen readers alone. */
  compact: boolean;
  viewBox: string;
  /** Stretched to its box, its lines keeping their width; else it keeps its shape. */
  stretch: boolean;
  imageClassName: string;
  /** Over and under the image, for the eye alone: the months, the first and last days. */
  above?: ReactNode;
  below?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** The figure every chart is drawn in. */
export function ChartFigure({ chart, title, summary, labels, rows, compact, viewBox, stretch, imageClassName, above, below, className, children }: FigureProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const summaryId = `${id}-summary`;
  const table = <ValuesTable title={title} labels={labels} rows={rows} />;
  return (
    <figure className={cx("m-0 flex min-w-0 flex-col gap-1.5", className)} aria-labelledby={titleId} data-chart={chart}>
      <figcaption id={titleId} className={compact ? "sr-only" : "text-xs text-fg-3"}>
        {title}
      </figcaption>
      {compact ? null : above}
      <svg
        role="img"
        aria-labelledby={titleId}
        aria-describedby={summaryId}
        viewBox={viewBox}
        preserveAspectRatio={stretch ? "none" : "xMidYMid meet"}
        className={cx("block w-full overflow-visible", imageClassName)}
      >
        {children}
      </svg>
      <p id={summaryId} className="sr-only">
        {summary}
      </p>
      {compact ? null : below}
      {compact ? (
        // A table is as wide as its cells whatever its own width, so it is hidden inside a box that is not.
        // With no values there is none: the sentence the image is described by says so.
        rows.length === 0 ? null : <div className="sr-only">{table}</div>
      ) : rows.length === 0 ? (
        // Nothing to draw and no table to open: the sentence the image is described by says so to the eye too.
        <p className="text-xs text-fg-3" aria-hidden="true">
          {summary}
        </p>
      ) : (
        <details className="text-xs">
          <summary className="w-fit cursor-pointer text-fg-2">{labels.values}</summary>
          <div className="mt-1 max-h-64 overflow-y-auto">{table}</div>
        </details>
      )}
    </figure>
  );
}

/** Every value of a chart, as a table captioned by its title; whether each met its target where one says. */
function ValuesTable({ title, labels, rows }: { title: string; labels: ChartLabels; rows: readonly ChartRow[] }) {
  const met = labels.met && rows.some((row) => row.met != null) ? labels.met : null;
  return (
    <table className="w-full text-left text-xs">
      <caption className="sr-only">{title}</caption>
      <thead>
        <tr className="text-fg-3">
          <th scope="col" className="py-1 font-medium">
            {labels.period}
          </th>
          <th scope="col" className="py-1 text-right font-medium">
            {labels.value}
          </th>
          {met ? (
            <th scope="col" className="py-1 text-right font-medium">
              {met.header}
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody className="num">
        {rows.map((row) => (
          <tr key={row.key} className="border-t border-line">
            <th scope="row" className="py-1 font-normal text-fg-2">
              {row.label}
            </th>
            <td className="py-1 text-right">{row.value}</td>
            {met ? <td className="py-1 text-right">{row.met == null ? "" : row.met ? met.yes : met.no}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The values' span, with room around it: a target is always inside, and
 * values that hardly differ are drawn as the nearly flat line they are, in
 * the middle, not stretched from the bottom to the top.
 */
export function spanOf(values: readonly number[], also: readonly number[] = []): { min: number; max: number } {
  const all = [...values, ...also];
  if (all.length === 0) return { min: 0, max: 1 };
  let min = Math.min(...all);
  let max = Math.max(...all);
  const size = Math.max(Math.abs(min), Math.abs(max));
  if (max - min <= size * 0.01) {
    const room = size * 0.05 || 1;
    min -= room;
    max += room;
  }
  const pad = (max - min) * 0.08;
  return { min: min - pad, max: max + pad };
}

/**
 * A target's marks: its band, where a value is on target (above it where
 * higher is better, below where lower is), in the accent's soft tint, and its
 * own dashed line, which shows it on any surface. Where neither way is better,
 * the line alone.
 */
export function TargetMarks({ target, y, width, height }: { target: ChartTarget; y: (value: number) => number; width: number; height: number }) {
  const at = y(target.value);
  return (
    <g data-target={target.better}>
      {target.better === "higher" ? <rect x={0} y={0} width={width} height={Math.max(0, at)} className="fill-accent-soft" /> : null}
      {target.better === "lower" ? <rect x={0} y={at} width={width} height={Math.max(0, height - at)} className="fill-accent-soft" /> : null}
      <line x1={0} x2={width} y1={at} y2={at} className="stroke-fg-3" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
    </g>
  );
}

/** Round dots at points of an image stretched to its box: zero-length strokes with round ends, which stay round. */
export function dotsPath(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y]) => `M${x.toFixed(1)} ${y.toFixed(1)}h0`).join("");
}
