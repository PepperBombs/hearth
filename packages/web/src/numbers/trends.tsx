/**
 * Trends (`/trends`, docs/quantified.md, "Pages", step 10): every metric of
 * the person's own space with a line of its last 30 days, its latest value
 * beside it, each opening its page; Spending and Income, which open theirs,
 * month by month by category (a day's entries in two currencies add up to
 * no one number to draw); archived ones under "Archived"; and "Add a
 * metric". Accounts are on Wealth, and a group's Spending and Income are
 * reached from its Wealth.
 */
import { FLOW_KINDS, timeZoneOf, type Metric, type Space } from "@hearth/shared";
import { ChevronRight, Plus, RefreshCw, TrendingUp } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Card } from "../components/card";
import { Page } from "../components/shell/page";
import { cx } from "../lib/cx";
import { useToday } from "../lib/use-today";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Dialog, EmptyState } from "../ui";
import { formatShortDay } from "../wealth/money";
import { flowName } from "../wealth/rules";
import { colorStyle } from "./chart";
import { addDays } from "./days";
import { chartLabels, chartSummary, chartTitle, metricName, shownValues } from "./describe";
import { AddMetricDialog } from "./metric-form";
import { metricPath } from "./paths";
import { useDaysOf, useSpaceMetrics } from "./queries";
import { Sparkline } from "./sparkline";
import { isNumberMetric, type NumberMetric } from "./units";

/** How many days each line shows, to the person's today. */
export const TREND_DAYS = 30;

const isFlow = (metric: Metric) => (FLOW_KINDS as readonly string[]).includes(metric.kind);

export function TrendsPage() {
  const { t } = usePreferences();
  const { spaces } = useSession();
  const own = spaces.find((space) => space.kind === "personal") ?? null;
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState("");

  return (
    <Page
      title={t("trends.title")}
      actions={
        own ? (
          <Button size="sm" aria-haspopup="dialog" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" />
            {t("trends.add")}
          </Button>
        ) : null
      }
    >
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        {/* In the tree when empty: a live region that appears with its words is not announced. */}
        <p role="status" className="text-xs text-fg-2 empty:hidden">
          {status}
        </p>
        {own ? <TrendsOf own={own} onAdd={() => setAdding(true)} /> : null}
      </div>
      {own ? (
        <Dialog open={adding} onClose={() => setAdding(false)} label={t("trends.add")}>
          {adding ? <AddMetricDialog space={own} onClose={() => setAdding(false)} onAdded={(message) => setStatus(message)} /> : null}
        </Dialog>
      ) : null}
    </Page>
  );
}

function TrendsOf({ own, onAdd }: { own: Space; onAdd: () => void }) {
  const { t } = usePreferences();
  const { user } = useSession();
  const today = useToday(timeZoneOf(user));
  const metrics = useSpaceMetrics(own.id);
  const all = metrics.data ?? [];
  const numbers = all.filter(isNumberMetric);
  const open = numbers.filter((metric) => metric.archivedAt === null);
  const flows = all.filter((metric) => isFlow(metric) && metric.archivedAt === null);
  const archived = all.filter((metric) => (isNumberMetric(metric) || isFlow(metric)) && metric.archivedAt !== null);
  const from = addDays(today, -(TREND_DAYS - 1));
  const lines = useDaysOf(own.id, open, { from, to: today, by: "day" });

  if (metrics.data === undefined) {
    return (
      <Card className="min-h-[160px] justify-center">
        {metrics.isError ? (
          <EmptyState
            title={t("trends.loadFailed")}
            action={
              <Button size="sm" onClick={() => void metrics.refetch()}>
                <RefreshCw size={14} aria-hidden="true" />
                {t("trends.retry")}
              </Button>
            }
          />
        ) : (
          <p className="text-center text-fg-3">{t("trends.loading")}</p>
        )}
      </Card>
    );
  }

  if (open.length === 0 && flows.length === 0 && archived.length === 0) {
    return (
      <Card className="min-h-[200px] justify-center">
        <EmptyState
          icon={<TrendingUp size={20} />}
          title={t("trends.empty")}
          action={
            <Button size="sm" variant="primary" aria-haspopup="dialog" onClick={onAdd}>
              <Plus size={14} aria-hidden="true" />
              {t("trends.add")}
            </Button>
          }
        >
          {t("trends.emptyHint")}
        </EmptyState>
      </Card>
    );
  }

  return (
    <>
      {open.length > 0 ? (
        <Card data-testid="trends">
          <ul className="flex flex-col">
            {open.map((metric, index) => (
              <TrendRow key={metric.id} spaceId={own.id} metric={metric} from={from} today={today} days={lines[index]} />
            ))}
          </ul>
        </Card>
      ) : null}
      {flows.length > 0 ? (
        <TrendSection title={t("trends.money")}>
          {flows.map((metric) => (
            <PlainRow key={metric.id} spaceId={own.id} metric={metric} name={flowName(metric, t)} />
          ))}
        </TrendSection>
      ) : null}
      {archived.length > 0 ? (
        <TrendSection title={t("trends.archived")}>
          {archived.map((metric) => (
            <PlainRow key={metric.id} spaceId={own.id} metric={metric} name={isFlow(metric) ? flowName(metric, t) : metricName(metric, t)} />
          ))}
        </TrendSection>
      ) : null}
    </>
  );
}

/** A heading over a card of rows: Spending and Income, or those archived. */
function TrendSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-sm font-semibold text-fg-2">
        {title}
      </h2>
      <Card>
        <ul className="flex flex-col">{children}</ul>
      </Card>
    </section>
  );
}

/** The link that names a row, stretched over the whole of it: the row opens the metric's page wherever it is tapped. */
const ROW_LINK = "after:absolute after:inset-0 after:content-[''] hover:underline";

/** A metric with its latest value and its line of the last 30 days. */
function TrendRow({
  spaceId,
  metric,
  from,
  today,
  days,
}: {
  spaceId: string;
  metric: NumberMetric;
  from: string;
  today: string;
  days: ReturnType<typeof useDaysOf>[number] | undefined;
}) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const name = metricName(metric, t);
  const values = shownValues(metric, user, t, locale);
  const periods = days?.data?.periods ?? [];
  const points = periods.map((period) => ({ day: period.start, value: values.shown(period.value), met: period.met }));
  const latest = points[points.length - 1];
  const target = metric.target !== null && metric.targetPer === "day" ? { value: values.shown(metric.target), better: metric.better } : null;

  return (
    <li className="relative flex min-h-14 items-center gap-3 border-t border-line py-2 first:border-t-0" data-metric={metric.id}>
      <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-[currentColor]" style={colorStyle(metric.color)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Link to={metricPath(spaceId, metric.id)} className={cx("font-medium [overflow-wrap:anywhere]", ROW_LINK)}>
          {name}
        </Link>
        {/* Broken at the dot, if at all: never inside the day, "Dec" and "2" or "12月" and "2日"; a word too long for the line anywhere. */}
        <span className={cx("num text-xs text-fg-2", latest && "break-keep wrap-anywhere")}>
          {latest
            ? `${values.format(latest.value)} · ${formatShortDay(latest.day, locale).replaceAll(" ", "\u00a0")}`
            : days?.isError
              ? t("trends.loadFailed")
              : days?.data
                ? t("chart.empty")
                : ""}
        </span>
      </div>
      {/* With no values, the row says so in words, and no empty image says it again. */}
      {points.length > 0 ? (
        <Sparkline
          className="w-[120px] flex-none @max-[360px]/main:w-[96px]"
          points={points}
          from={from}
          to={today}
          color={metric.color}
          title={chartTitle(name, { from, to: today }, "day", t, locale)}
          summary={chartSummary(points, { by: "day", target, format: values.format }, t, locale)}
          formatValue={values.format}
          formatDay={(day) => formatShortDay(day, locale)}
          labels={chartLabels("day", name, t)}
        />
      ) : null}
      <ChevronRight size={16} aria-hidden="true" className="flex-none text-fg-3" />
    </li>
  );
}

/** A row with no line: Spending or Income, or an archived metric. */
function PlainRow({ spaceId, metric, name }: { spaceId: string; metric: Metric; name: string }) {
  return (
    <li className="relative flex min-h-11 items-center gap-3 border-t border-line py-2 first:border-t-0" data-metric={metric.id}>
      <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-[currentColor]" style={colorStyle(metric.color)} />
      <Link to={metricPath(spaceId, metric.id)} className={cx("min-w-0 flex-1 font-medium [overflow-wrap:anywhere]", ROW_LINK)}>
        {name}
      </Link>
      <ChevronRight size={16} aria-hidden="true" className="flex-none text-fg-3" />
    </li>
  );
}
