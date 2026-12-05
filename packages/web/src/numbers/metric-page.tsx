/**
 * A metric's page (`/trends/:spaceId/:metricId`, docs/quantified.md,
 * "Pages", step 10).
 *
 * - Of every kind but Wealth's, in the person's own space: "Week", "Month",
 *   "Year", "All"; the span's chart with its target's band, bars for a kind
 *   whose days add up and a line for any other; "Average", "On target",
 *   "Current streak" and "Best streak"; a year of dots; the span's entries,
 *   each with "Change" and "Delete"; "Ask about this"; and its settings,
 *   then archiving it and deleting it with its history.
 * - Spending and Income, of the person's own space or a group's (reached
 *   from Wealth): a month at a time, back to earlier ones, what was spent
 *   or earned, "By category", and for Spending each category against its
 *   "Budget", as budgets are now, since they keep no history; the month's
 *   entries, each with "Change", which changes an amount and its currency
 *   together, and "Delete", for its writer or a group's owner; "Ask about
 *   this"; and Wealth's own dialog for its settings, for whoever may change
 *   it. Not a line: a day's entries in two currencies add up to no one
 *   number.
 * - An account, whose balances are kept on Wealth, which it points to.
 *
 * "Ask about this" opens the chat in the metric's space with a question
 * about it in the box, unsent (`chat/ask.ts`). "Show on a leaderboard…"
 * comes with the leaderboard (step 14).
 */
import { FLOW_KINDS, timeZoneOf, type Entry, type Metric, type MonthFlow, type Period, type Space } from "@hearth/shared";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, ListOrdered, MessageCircle, ReceiptText, RefreshCw, Settings2, Tags } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { askAbout } from "../chat/ask";
import { Card, CardHeader } from "../components/card";
import { Page } from "../components/shell/page";
import type { PlainMessageKey } from "../i18n";
import { cx } from "../lib/cx";
import { useToday } from "../lib/use-today";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Dialog, EmptyState, IconButton, Row, Rows, Segmented, Tag, buttonClass } from "../ui";
import { deleteEntry } from "../wealth/api";
import { FlowDialog } from "../wealth/flow-dialog";
import { BudgetLine, MoneyText } from "../wealth/month";
import { formatDayOf, formatMoney, formatMonthOf, formatShortDay } from "../wealth/money";
import { wealthPath } from "../wealth/page";
import { useWealthMonth } from "../wealth/queries";
import { accountName, categoryName, flowName, mayChange, nextDay } from "../wealth/rules";
import type { DaysAsked } from "./api";
import { BarChart } from "./bar-chart";
import type { ChartTarget } from "./chart";
import { addDays, addMonths, monthOf, monthStart, weekdayOf } from "./days";
import { chartLabels, chartSummary, chartTitle, dotsSummary, formatWeek, metricName, shownValues, type ShownValues } from "./describe";
import { MoneyEntryDialog, NumberEntryDialog, type FlowMetric } from "./entry-dialog";
import { LineChart } from "./line-chart";
import { MetricSettings } from "./metric-form";
import { TRENDS_PATH } from "./paths";
import { useDays, useMetricChange, useMetricEntries, useSpaceMetrics } from "./queries";
import { isNumberMetric, type NumberMetric } from "./units";
import { YearDots } from "./year-dots";

/** The spans of a metric's chart. */
export type Span = "week" | "month" | "year" | "all";
const SPANS: readonly Span[] = ["week", "month", "year", "all"];
const SPAN_NAMES: Readonly<Record<Span, PlainMessageKey>> = { week: "metric.week", month: "metric.month", year: "metric.year", all: "metric.all" };

/** Where "All" reads from: before anyone's first entry, as one read of months holds it (3,700 at most). */
export const ALL_FROM = "1900-01-01";

/** The days a span reads, to the person's today: a week and a month by day, a year by week, all of it by month. */
export function spanAsked(span: Span, today: string): DaysAsked {
  if (span === "week") return { from: addDays(today, -6), to: today, by: "day" };
  if (span === "month") return { from: addDays(today, -29), to: today, by: "day" };
  if (span === "year") return { from: addDays(today, -364), to: today, by: "week" };
  return { from: ALL_FROM, to: today, by: "month" };
}

/** The first day of each period from `from` to `to`, both included, which start periods of `by`. */
export function periodStarts(from: string, to: string, by: Period): string[] {
  const starts: string[] = [];
  if (by === "month") {
    for (let month = monthOf(from); monthStart(month) <= to; month = addMonths(month, 1)) starts.push(monthStart(month));
    return starts;
  }
  const step = by === "week" ? 7 : 1;
  for (let day = from; day <= to; day = addDays(day, step)) starts.push(day);
  return starts;
}

const isFlowMetric = (metric: Metric): metric is FlowMetric => (FLOW_KINDS as readonly string[]).includes(metric.kind);

/** How many days, weeks or months: "1 day", "12 weeks". */
const COUNTS = {
  day: { one: "metric.oneDay", other: "metric.days" },
  week: { one: "metric.oneWeek", other: "metric.weeks" },
  month: { one: "metric.oneMonth", other: "metric.months" },
} as const;
/** How many of them met a target: "5 of 7 days". */
const MET_OF = {
  day: { one: "metric.metOfOneDay", other: "metric.metOfDays" },
  week: { one: "metric.metOfOneWeek", other: "metric.metOfWeeks" },
  month: { one: "metric.metOfOneMonth", other: "metric.metOfMonths" },
} as const;

/** The month names over a year of dots: "Dec", "12月". */
const monthNames = new Map<string, Intl.DateTimeFormat>();
function shortMonth(day: string, locale: "en" | "zh"): string {
  let format = monthNames.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale === "zh" ? "zh-Hans-CN" : "en-US", { month: "short", timeZone: "UTC" });
    monthNames.set(locale, format);
  }
  return format.format(new Date(`${day}T00:00:00Z`));
}

export function MetricPage() {
  const { spaceId = "", metricId = "" } = useParams();
  const { spaces } = useSession();
  const space = spaces.find((candidate) => candidate.id === spaceId);
  if (!space) return <Gone back={TRENDS_PATH} />;
  // Another metric is another page, drawn afresh.
  return <MetricOf key={`${space.id}/${metricId}`} space={space} metricId={metricId} />;
}

/** "Back to Trends", or to the group's Wealth, which its Spending and Income are reached from. */
function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <div>
      <Link to={to} className="inline-flex min-h-7 items-center gap-1 text-sm text-fg-2 hover:text-fg max-md:min-h-11">
        <ArrowLeft size={16} aria-hidden="true" />
        {children}
      </Link>
    </div>
  );
}

/**
 * "Ask about this": the chat in the metric's space, with "How was my Sleep this week?" in its box, in the
 * reader's language, for them to send or change. Not for a metric its person hid from their model, nor for an
 * archived one: the model is told of neither.
 */
function AskAbout({ space, metric, name }: { space: Space; metric: Metric; name: string }) {
  const { t } = usePreferences();
  if (metric.model === "hidden" || metric.archivedAt !== null) return null;
  return (
    <div>
      <Link {...askAbout(space.id, t("metric.askDraft", { name }))} className={buttonClass({ size: "sm" })}>
        <MessageCircle size={16} aria-hidden="true" />
        {t("metric.ask")}
      </Link>
    </div>
  );
}

/** A metric that is not there, or that the person does not see: the same to them. */
function Gone({ back }: { back: string }) {
  const { t } = usePreferences();
  return (
    <Page title={t("trends.title")}>
      <div className="max-w-[760px]">
        <Card className="min-h-[200px] justify-center">
          <EmptyState
            title={t("metric.gone")}
            action={
              <Link to={back} className={buttonClass({ size: "sm" })}>
                {back === TRENDS_PATH ? t("metric.back") : t("wealth.open")}
              </Link>
            }
          />
        </Card>
      </div>
    </Page>
  );
}

function MetricOf({ space, metricId }: { space: Space; metricId: string }) {
  const { t } = usePreferences();
  const metrics = useSpaceMetrics(space.id);
  const back = space.kind === "personal" ? TRENDS_PATH : wealthPath(space);
  if (metrics.data === undefined) {
    return (
      <Page title={t("trends.title")}>
        <div className="max-w-[760px]">
          <Card className="min-h-[200px] justify-center">
            {metrics.isError ? (
              <EmptyState
                title={t("metric.loadFailed")}
                action={
                  <Button size="sm" onClick={() => void metrics.refetch()}>
                    <RefreshCw size={14} aria-hidden="true" />
                    {t("metric.retry")}
                  </Button>
                }
              />
            ) : (
              <p className="text-center text-fg-3">{t("metric.loading")}</p>
            )}
          </Card>
        </div>
      </Page>
    );
  }
  const metric = metrics.data.find((candidate) => candidate.id === metricId);
  if (!metric) return <Gone back={back} />;
  if (isNumberMetric(metric)) return <NumberMetricPage space={space} metric={metric} />;
  if (isFlowMetric(metric)) return <FlowMetricPage space={space} metric={metric} back={back} />;
  return <AccountPage space={space} metric={metric} back={back} />;
}

/** The page of a metric of any kind but Wealth's, in the person's own space. */
function NumberMetricPage({ space, metric }: { space: Space; metric: NumberMetric }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const navigate = useNavigate();
  const today = useToday(timeZoneOf(user));
  const [span, setSpan] = useState<Span>("month");
  const name = metricName(metric, t);
  const values = shownValues(metric, user, t, locale);
  const asked = spanAsked(span, today);
  const days = useDays(space.id, metric.id, asked);
  const data = days.data;
  // "On target" of a target per week or per month counts its weeks or months, read by them over the span.
  const judgedBy = metric.target !== null && metric.better !== "neither" && metric.targetPer !== "day" ? metric.targetPer : null;
  const firstDay = span === "all" ? (data?.periods[0]?.start ?? today) : asked.from;
  // Without a target per week or month, the same read as the chart's, which is not made twice.
  const judged = useDays(space.id, metric.id, judgedBy ? { from: firstDay, to: today, by: judgedBy } : asked);

  return (
    <Page title={name}>
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        <BackLink to={TRENDS_PATH}>{t("metric.back")}</BackLink>
        {metric.archivedAt !== null ? <p className="text-fg-2">{t("metric.archivedNote")}</p> : null}
        <Card data-testid="metric-chart">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Segmented<Span>
              label={t("metric.span")}
              value={span}
              onChange={setSpan}
              options={SPANS.map((value) => ({ value, label: t(SPAN_NAMES[value]) }))}
            />
          </div>
          {data === undefined ? (
            days.isError ? (
              <EmptyState
                level={3}
                title={t("metric.loadFailed")}
                action={
                  <Button size="sm" onClick={() => void days.refetch()}>
                    <RefreshCw size={14} aria-hidden="true" />
                    {t("metric.retry")}
                  </Button>
                }
              />
            ) : (
              <p className="py-12 text-center text-fg-3">{t("metric.loading")}</p>
            )
          ) : (
            <div className={cx("flex flex-col gap-4 transition-opacity", days.isPlaceholderData && "opacity-60")}>
              <SpanChart metric={metric} name={name} values={values} span={span} data={data} today={today} />
              <Stats
                metric={metric}
                values={values}
                data={data}
                today={today}
                judged={judgedBy ? (judged.data?.by === judgedBy && !judged.isPlaceholderData ? judged.data.periods : null) : null}
              />
            </div>
          )}
        </Card>
        <YearCard space={space} metric={metric} name={name} values={values} today={today} />
        <NumberEntries space={space} metric={metric} values={values} from={span === "all" ? ALL_FROM : asked.from} today={today} />
        <AskAbout space={space} metric={metric} name={name} />
        <Card data-testid="metric-settings">
          <CardHeader icon={<Settings2 size={16} aria-hidden="true" />} title={t("metric.settings")} />
          {/* Gone with its history: so is this page, which leaves for Trends first. */}
          <MetricSettings space={space} metric={metric} onDeleted={() => void navigate(TRENDS_PATH, { replace: true })} />
        </Card>
      </div>
    </Page>
  );
}

type Days = NonNullable<ReturnType<typeof useDays>["data"]>;

/**
 * The chart of a span: bars for a kind whose days add up, every period of
 * the span with or without one, and a line for any other. A target's band
 * where the target is per the chart's period, or per day for a kind whose
 * weeks and months are the mean of their days.
 */
function SpanChart({ metric, name, values, span, data, today }: { metric: NumberMetric; name: string; values: ShownValues; span: Span; data: Days; today: string }) {
  const { t, locale } = usePreferences();
  const { by, periods } = data;
  // "All" starts at the first period with a value, not at the first it read.
  const from = span === "all" ? (periods[0]?.start ?? monthStart(monthOf(today))) : data.from;
  const to = data.to;
  const banded = metric.target !== null && (metric.targetPer === by || (metric.daily !== "sum" && metric.targetPer === "day"));
  const target: ChartTarget | null = banded && metric.target !== null ? { value: values.shown(metric.target), better: metric.better } : null;
  const title = chartTitle(name, { from, to }, by, t, locale);
  const labels = chartLabels(by, name, t);
  const points = periods.map((period) => ({ day: period.start, value: values.shown(period.value), met: period.met }));
  const summary = chartSummary(points, { by, target, format: values.format }, t, locale);
  const formatPeriod = (start: string) =>
    by === "week" ? formatWeek(start, t, locale) : by === "month" ? formatMonthOf(start, locale) : formatShortDay(start, locale);

  if (metric.daily === "sum") {
    const byStart = new Map(points.map((point) => [point.day, point]));
    const bars = periodStarts(from, to, by).map((start) => {
      const point = byStart.get(start);
      return { start, value: point?.value ?? null, met: point?.met ?? null };
    });
    return (
      <BarChart
        bars={bars}
        color={metric.color}
        target={target}
        title={title}
        summary={summary}
        formatValue={values.format}
        formatPeriod={formatPeriod}
        labels={labels}
      />
    );
  }
  // A line of weeks or months ends at the last one's first day, where its point is and which its label names:
  // "Week of Nov 30", not the span's last day, "Week of Dec 6", which no week starts on.
  const end = by === "day" ? to : (periodStarts(from, to, by).at(-1) ?? to);
  return (
    <LineChart
      points={points}
      from={from}
      to={end}
      color={metric.color}
      target={target}
      title={title}
      summary={summary}
      formatValue={values.format}
      formatDay={by === "day" ? (day) => formatShortDay(day, locale) : formatPeriod}
      labels={labels}
    />
  );
}

/**
 * "Average", "On target", "Current streak", "Best streak". The week or month
 * `today` is in counts on target once it has met its target, and not as
 * missed while it goes on, as a streak skips it (docs/quantified.md,
 * "Streaks and rest"): the server judges it by its value so far.
 */
function Stats({
  metric,
  values,
  data,
  today,
  judged,
}: {
  metric: NumberMetric;
  values: ShownValues;
  data: Days;
  /** The person's today. */
  today: string;
  judged: Days["periods"] | null;
}) {
  const { t } = usePreferences();
  const { summary, streak } = data;
  const count = (per: Period, value: number) => (value === 1 ? t(COUNTS[per].one) : t(COUNTS[per].other, { count: value }));
  const metOf = (per: Period, met: number, of: number) => (of === 1 ? t(MET_OF[per].one, { met }) : t(MET_OF[per].other, { met, count: of }));

  let onTarget: string;
  if (metric.target === null) onTarget = t("metric.noTarget");
  // A target where neither way is better is a line to see, which nothing meets or misses.
  else if (metric.better === "neither") onTarget = t("metric.notJudged");
  else if (metric.targetPer === "day") onTarget = summary.daysMet === null || summary.days === 0 ? t("metric.noneYet") : metOf("day", summary.daysMet, summary.days);
  else if (judged === null) onTarget = "…";
  else {
    const current = metric.targetPer === "week" ? addDays(today, -weekdayOf(today)) : monthStart(monthOf(today));
    const counted = judged.filter((period) => period.met === true || (period.met === false && period.start !== current));
    onTarget = counted.length === 0 ? t("metric.noneYet") : metOf(metric.targetPer, counted.filter((period) => period.met).length, counted.length);
  }

  return (
    <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 @min-[640px]/main:grid-cols-4" data-testid="metric-stats">
      <Stat label={t("metric.average")} value={summary.average === null ? t("metric.noneYet") : values.format(values.shown(summary.average))} />
      <Stat label={t("metric.onTarget")} value={onTarget} />
      <Stat label={t("metric.currentStreak")} value={count(streak.per, streak.current)} />
      <Stat label={t("metric.bestStreak")} value={count(streak.per, streak.best)} />
    </dl>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-fg-3">{label}</dt>
      <dd className="num font-semibold [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

/** A year of dots, to today. */
function YearCard({ space, metric, name, values, today }: { space: Space; metric: NumberMetric; name: string; values: ShownValues; today: string }) {
  const { t, locale } = usePreferences();
  const from = addDays(today, -364);
  const year = useDays(space.id, metric.id, { from, to: today, by: "day" });
  const days = (year.data?.periods ?? []).map((period) => ({ day: period.start, value: values.shown(period.value), met: period.met }));
  return (
    <Card data-testid="metric-year">
      <CardHeader icon={<CalendarDays size={16} aria-hidden="true" />} title={t("metric.year")} />
      {year.data === undefined ? (
        <p className="text-fg-3">{year.isError ? t("metric.loadFailed") : t("metric.loading")}</p>
      ) : (
        <YearDots
          days={days}
          from={from}
          to={today}
          color={metric.color}
          title={chartTitle(name, { from, to: today }, "dots", t, locale)}
          summary={dotsSummary(days, t, locale)}
          formatValue={values.format}
          formatDay={(day) => formatShortDay(day, locale)}
          formatMonth={(day) => shortMonth(day, locale)}
          labels={chartLabels("day", name, t)}
        />
      )}
    </Card>
  );
}

/** What came of a change to an entry, said under the list. */
type Said = { text: string; bad: boolean };

/** The span's entries, the newest first, each with "Change" and "Delete". */
function NumberEntries({ space, metric, values, from, today }: { space: Space; metric: NumberMetric; values: ShownValues; from: string; today: string }) {
  const { t, locale } = usePreferences();
  // Up to tomorrow, the latest day an entry may be on.
  const entries = useMetricEntries(space.id, metric.id, { from, to: nextDay(today) });
  const [editing, setEditing] = useState<Entry | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const remove = useMetricChange(space.id, (entry: Entry) => deleteEntry(space.id, entry.id));
  // Each change first takes away what the last one said, so that the same words said again are heard again: a
  // live region speaks only when its words change.
  const change = (entry: Entry) => {
    setSaid(null);
    setEditing(entry);
  };
  const drop = (entry: Entry) => {
    setSaid(null);
    remove.mutate(entry, {
      onSuccess: () => {
        setSaid({ text: t("metric.entryDeleted"), bad: false });
        // Its row is gone, and the button with it.
        heading.current?.focus();
      },
      onError: (error) => setSaid({ text: t(failureCode(error) === "network" ? "metric.changeFailed" : "metric.changeRefused"), bad: true }),
    });
  };

  return (
    <EntriesCard heading={heading} count={entries.data?.length ?? null}>
      {entries.data === undefined ? (
        <p className="text-fg-3">{entries.isError ? t("metric.loadFailed") : t("metric.loading")}</p>
      ) : entries.data.length === 0 ? (
        <p className="text-fg-3">{t("metric.noEntries")}</p>
      ) : (
        <Rows className="max-h-96 overflow-y-auto">
          {entries.data.map((entry) => {
            const date = formatDayOf(entry.day, locale);
            return (
              <Row key={entry.id} data-entry={entry.id}>
                <div className="flex min-w-0 flex-1 flex-col">
                  {/* Each part whole on a line, the line broken between them: never "2026年11" and "月28日". */}
                  <span>
                    <span className="num inline-block">{values.format(values.shown(entry.value))}</span>
                    <span className="text-fg-3"> · </span>
                    <span className="num inline-block text-fg-2">{date}</span>
                  </span>
                  {entry.note ? <span className="text-xs text-fg-3 [overflow-wrap:anywhere]">{entry.note}</span> : null}
                </div>
                <EntryButtons date={date} onChange={() => change(entry)} onDelete={() => drop(entry)} busy={remove.isPending} />
              </Row>
            );
          })}
        </Rows>
      )}
      <p role="status" className={cx("text-xs empty:hidden", said?.bad ? "text-down" : "text-fg-2")}>
        {said?.text ?? ""}
      </p>
      <Dialog open={editing !== null} onClose={() => setEditing(null)} label={t("metric.changeEntryTitle")}>
        {editing ? (
          <NumberEntryDialog
            space={space}
            metric={metric}
            entry={editing}
            today={today}
            onClose={() => setEditing(null)}
            onSaved={(text) => setSaid({ text, bad: false })}
          />
        ) : null}
      </Dialog>
    </EntriesCard>
  );
}

/** The card the entries are listed in. */
function EntriesCard({ heading, count, title, children }: { heading: RefObject<HTMLHeadingElement | null>; count: number | null; title?: string; children: ReactNode }) {
  const { t } = usePreferences();
  const id = useId();
  return (
    <Card data-testid="metric-entries" aria-labelledby={id}>
      <div className="mb-2.5 flex min-h-6 items-center gap-2 text-fg-2">
        <ListOrdered size={16} aria-hidden="true" />
        <h2 id={id} ref={heading} tabIndex={-1} className="font-semibold text-[length:var(--hearth-title-size)] text-[color:var(--hearth-title-color)] outline-none">
          {title ?? t("metric.entries")}
          {count === null ? null : <span className="num font-normal text-fg-3"> ({count})</span>}
        </h2>
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </Card>
  );
}

/** "Change" and "Delete" for one entry, named by its date for whoever cannot see the row. */
function EntryButtons({ date, onChange, onDelete, busy }: { date: string; onChange: () => void; onDelete: () => void; busy: boolean }) {
  const { t } = usePreferences();
  return (
    <div className="flex flex-none items-center gap-1.5">
      <Button size="sm" aria-haspopup="dialog" aria-label={t("metric.changeEntry", { date })} onClick={onChange}>
        {t("metric.change")}
      </Button>
      <Button size="sm" aria-label={t("metric.deleteEntry", { date })} disabled={busy} onClick={onDelete}>
        {t("metric.delete")}
      </Button>
    </div>
  );
}

/** The page of a Spending or an Income: a month at a time, by category, with its entries. */
function FlowMetricPage({ space, metric, back }: { space: Space; metric: FlowMetric; back: string }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const navigate = useNavigate();
  const client = useQueryClient();
  // Null: the person's own month, the one their today is in.
  const [month, setMonth] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const wealth = useWealthMonth(space.id, month);
  const data = wealth.data;
  const name = flowName(metric, t);
  const spending = metric.kind === "spending";
  const shown = data ? monthOf(data.month.from) : null;
  const current = data ? monthOf(data.today) : null;
  const flow = data?.month.flows.find((candidate) => candidate.metric.id === metric.id) ?? null;
  const changes = mayChange(space);

  return (
    <Page title={name} tag={space.kind === "group" ? <Tag>{space.name}</Tag> : undefined}>
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        <BackLink to={back}>{back === TRENDS_PATH ? t("metric.back") : t("wealth.title")}</BackLink>
        {metric.archivedAt !== null ? <p className="text-fg-2">{t("wealth.closed")}</p> : null}
        <Card data-testid="metric-month">
          <div className="mb-2.5 flex min-h-6 items-center gap-2">
            <ReceiptText size={16} aria-hidden="true" className="text-fg-2" />
            <h2 className="clip min-w-0 flex-1 font-semibold">{data ? formatMonthOf(data.month.from, locale) : name}</h2>
            <IconButton label={t("metric.previousMonth")} disabled={shown === null} onClick={() => shown && setMonth(addMonths(shown, -1))}>
              <ChevronLeft size={18} aria-hidden="true" />
            </IconButton>
            <IconButton
              label={t("metric.nextMonth")}
              disabled={shown === null || current === null || shown >= current}
              onClick={() => shown && setMonth(addMonths(shown, 1))}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </IconButton>
          </div>
          {data === undefined ? (
            wealth.isError ? (
              <EmptyState
                level={3}
                title={t("metric.loadFailed")}
                action={
                  <Button size="sm" onClick={() => void wealth.refetch()}>
                    <RefreshCw size={14} aria-hidden="true" />
                    {t("metric.retry")}
                  </Button>
                }
              />
            ) : (
              <p className="py-8 text-center text-fg-3">{t("metric.loading")}</p>
            )
          ) : (
            <div className={cx("flex flex-col gap-3 transition-opacity", wealth.isPlaceholderData && "opacity-60")}>
              {flow === null || flow.total.byCurrency.length === 0 ? (
                <p className="text-fg-2">{t("metric.monthNothing", { month: formatMonthOf(data.month.from, locale) })}</p>
              ) : (
                <dl className="flex flex-wrap items-baseline gap-x-2">
                  <dt className="text-fg-3">{spending ? t("metric.spent") : t("metric.earned")}</dt>
                  <dd>
                    <MoneyText money={flow.total} rate={data.rate} className="text-lg font-semibold" />
                  </dd>
                </dl>
              )}
              {flow !== null && flow.categories.length > 0 ? <ByCategory flow={flow} spending={spending} rate={data.rate} past={shown !== current} /> : null}
            </div>
          )}
        </Card>
        {data ? (
          <MoneyEntries
            space={space}
            metric={metric}
            range={{ from: data.month.from, to: data.month.to }}
            month={formatMonthOf(data.month.from, locale)}
            today={data.today}
            userId={user.id}
            said={said}
            onSaid={setSaid}
          />
        ) : null}
        <AskAbout space={space} metric={metric} name={name} />
        {changes ? (
          <Card data-testid="metric-settings">
            <CardHeader icon={<Settings2 size={16} aria-hidden="true" />} title={t("metric.settings")} />
            <div>
              <Button
                size="sm"
                aria-haspopup="dialog"
                onClick={() => {
                  // Its "Saved." is said under the entries, where what the last change said goes first.
                  setSaid(null);
                  setSettings(true);
                }}
              >
                {t("wealth.changeNamed", { name })}
              </Button>
            </div>
          </Card>
        ) : null}
      </div>
      <Dialog open={settings} onClose={() => setSettings(false)} label={t("wealth.changeNamed", { name })}>
        {settings ? (
          <FlowDialog
            space={space}
            kind={metric.kind}
            metric={metric}
            onClose={() => setSettings(false)}
            onSaved={(text) => {
              setSaid({ text, bad: false });
              // Wealth's dialog reads Wealth again; this page reads the metric with the space's numbers.
              void client.invalidateQueries({ queryKey: ["numbers", space.id] });
            }}
            onDeleted={() => void navigate(back, { replace: true })}
          />
        ) : null}
      </Dialog>
    </Page>
  );
}

/**
 * "By category": what was spent or earned in each; for Spending, all its budgets against what was spent in
 * them, then each category against its own, as Wealth draws them.
 */
function ByCategory({ flow, spending, rate, past }: { flow: MonthFlow; spending: boolean; rate: number | null; past: boolean }) {
  const { t } = usePreferences();
  const budgeted = spending && flow.budgets !== null;
  return (
    <section aria-label={t("metric.byCategory")} className="flex flex-col gap-1.5 border-t border-line pt-3" data-testid="by-category">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <Tags size={14} aria-hidden="true" />
        {t("metric.byCategory")}
      </h3>
      {budgeted && past ? <p className="text-xs text-fg-3">{t("metric.budgetsNow")}</p> : null}
      <Rows>
        {spending && flow.budgets ? (
          <Row data-total="">
            <BudgetLine
              title={t("metric.budget")}
              spent={flow.budgets.spent}
              limit={flow.budgets.limit}
              approximate={flow.budgets.spent.sum?.approximate === true || flow.budgets.limit.sum?.approximate === true}
            />
          </Row>
        ) : null}
        {flow.categories.map((category) => {
          const title = categoryName(category.category, t);
          const budget = category.budget;
          return (
            <Row key={category.category ?? "\u0000"} data-category={category.category ?? "none"}>
              {spending && budget ? (
                <BudgetLine
                  title={title}
                  spent={category.spent}
                  limit={{
                    byCurrency: [{ currency: budget.currency, amount: budget.amount }],
                    sum: { currency: budget.currency, amount: budget.amount, approximate: false },
                  }}
                  approximate={category.spent.sum?.approximate === true}
                />
              ) : (
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium [overflow-wrap:anywhere]">{title}</span>
                  {spending ? <span className="text-xs text-fg-3">{t("metric.noBudget")}</span> : null}
                </div>
              )}
              {spending && budget ? null : <MoneyText money={category.spent} rate={rate} className="flex-none" />}
            </Row>
          );
        })}
      </Rows>
    </section>
  );
}

/** A month's entries of a Spending or an Income, each with "Change" and "Delete" for its writer or a group's owner. */
function MoneyEntries({
  space,
  metric,
  range,
  month,
  today,
  userId,
  said,
  onSaid,
}: {
  space: Space;
  metric: FlowMetric;
  range: { from: string; to: string };
  month: string;
  today: string;
  userId: string;
  said: Said | null;
  onSaid: (said: Said | null) => void;
}) {
  const { t, locale } = usePreferences();
  const entries = useMetricEntries(space.id, metric.id, range);
  const [editing, setEditing] = useState<Entry | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const remove = useMetricChange(space.id, (entry: Entry) => deleteEntry(space.id, entry.id));
  const mayEdit = (entry: Entry) => space.kind === "personal" || space.role === "owner" || entry.createdBy === userId;
  const writer = (entry: Entry) => {
    const member = space.members.find((person) => person.id === entry.createdBy);
    return member ? t("wealth.by", { name: member.name }) : t("wealth.formerMember");
  };
  // As NumberEntries: what the last change said goes first.
  const change = (entry: Entry) => {
    onSaid(null);
    setEditing(entry);
  };
  const drop = (entry: Entry) => {
    onSaid(null);
    remove.mutate(entry, {
      onSuccess: () => {
        onSaid({ text: t("metric.entryDeleted"), bad: false });
        heading.current?.focus();
      },
      onError: (error) => onSaid({ text: t(failureCode(error) === "network" ? "metric.changeFailed" : "metric.changeRefused"), bad: true }),
    });
  };

  return (
    <EntriesCard heading={heading} count={entries.data?.length ?? null} title={t("metric.monthEntries", { month })}>
      {entries.data === undefined ? (
        <p className="text-fg-3">{entries.isError ? t("metric.loadFailed") : t("metric.loading")}</p>
      ) : entries.data.length === 0 ? (
        <p className="text-fg-3">{t("metric.noEntries")}</p>
      ) : (
        <Rows className="max-h-96 overflow-y-auto">
          {entries.data.map((entry) => {
            const date = formatShortDay(entry.day, locale);
            const detail = [entry.note, space.kind === "group" ? writer(entry) : null].filter((part) => part).join(" · ");
            return (
              <Row key={entry.id} data-entry={entry.id}>
                <div className="flex min-w-0 flex-1 flex-col">
                  {/* Each part whole on a line, the line broken between them: never "Food" and "& dining". */}
                  <span>
                    <span className="num inline-block">{formatMoney(entry.value, entry.currency ?? "USD", locale)}</span>
                    <span className="text-fg-3"> · </span>
                    <span className="num inline-block text-fg-2">{date}</span>
                    <span className="text-fg-3"> · </span>
                    <span className="inline-block text-fg-2 [overflow-wrap:anywhere]">{categoryName(entry.tag, t)}</span>
                  </span>
                  {detail ? <span className="text-xs text-fg-3 [overflow-wrap:anywhere]">{detail}</span> : null}
                </div>
                {mayEdit(entry) ? <EntryButtons date={date} onChange={() => change(entry)} onDelete={() => drop(entry)} busy={remove.isPending} /> : null}
              </Row>
            );
          })}
        </Rows>
      )}
      <p role="status" className={cx("text-xs empty:hidden", said?.bad ? "text-down" : "text-fg-2")}>
        {said?.text ?? ""}
      </p>
      <Dialog open={editing !== null} onClose={() => setEditing(null)} label={t("metric.changeEntryTitle")}>
        {editing ? (
          <MoneyEntryDialog
            space={space}
            metric={metric}
            entry={editing}
            today={today}
            onClose={() => setEditing(null)}
            onSaved={(text) => onSaid({ text, bad: false })}
          />
        ) : null}
      </Dialog>
    </EntriesCard>
  );
}

/** An account's page: its balances are kept on Wealth. */
function AccountPage({ space, metric, back }: { space: Space; metric: Metric; back: string }) {
  const { t } = usePreferences();
  return (
    <Page title={accountName(metric, t)} tag={space.kind === "group" ? <Tag>{space.name}</Tag> : undefined}>
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        <BackLink to={back}>{back === TRENDS_PATH ? t("metric.back") : t("wealth.title")}</BackLink>
        <Card>
          <p className="text-fg-2">{t("metric.onWealth")}</p>
          <div className="mt-3">
            <Link to={wealthPath(space)} className={buttonClass({ size: "sm" })}>
              {t("wealth.open")}
            </Link>
          </div>
        </Card>
      </div>
    </Page>
  );
}
