/**
 * "Rest days" on Me (docs/quantified.md, "Pages", and "Numbers", "Streaks
 * and rest", step 10): the runs of days the person rests, for every metric
 * of their own space or one of them, with a reason or none; their streaks
 * skip them. The list, the latest first, each run taken away with a tap,
 * and under it "Add rest days": the first day and the last, both included,
 * what they are for and why. A run holds 366 days at the most, and a person
 * keeps 50 runs (`MAX_REST_DAYS`, `MAX_REST_RUNS`). Days are the person's
 * own dates, before or after their today.
 */
import { MAX_REST_DAYS, MAX_REST_RUNS, REST_REASONS, timeZoneOf, type Locale, type RestDay, type RestReason, type Space } from "@hearth/shared";
import { BedDouble, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Card } from "../components/card";
import type { PlainMessageKey, Translate } from "../i18n";
import { cx } from "../lib/cx";
import { useToday } from "../lib/use-today";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Field, IconButton, Input, Row, Rows } from "../ui";
import { formatDayOf } from "../wealth/money";
import { deleteRestDays, postRestDays } from "./api";
import { dayNumber } from "./days";
import { metricName } from "./describe";
import { useRestDays, useRestDaysChange, useSpaceMetrics } from "./queries";
import { isNumberMetric } from "./units";

/** The look of a native drop-down beside the kit's `Input`. */
const SELECT_CLASS = "h-9 w-full rounded-ctl border border-line bg-surface px-2 text-fg max-md:h-11 max-md:text-lg";

const REASON_NAMES: Readonly<Record<RestReason, PlainMessageKey>> = { ill: "rest.ill", travel: "rest.travel" };

/** A day as a date field gives it. */
const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text);

/** What is wrong with a run of days as typed, or null: both days, in order, at most 366 days. */
export function restProblem(from: string, to: string): PlainMessageKey | null {
  if (!isDay(from) || !isDay(to)) return "rest.needDates";
  if (to < from) return "rest.order";
  if (dayNumber(to) - dayNumber(from) + 1 > MAX_REST_DAYS) return "rest.tooLong";
  return null;
}

/** "Dec 24, 2026", or "Dec 24, 2026 to Jan 2, 2027" for a run of more than one day. */
export function restRange(rest: Pick<RestDay, "from" | "to">, t: Translate, locale: Locale): string {
  const from = formatDayOf(rest.from, locale);
  return rest.from === rest.to ? from : t("rest.range", { from, to: formatDayOf(rest.to, locale) });
}

/** What came of a change, said under the list. */
type Said = { key: PlainMessageKey; bad: boolean };

export function RestDaysCard({ own }: { own: Space }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const today = useToday(timeZoneOf(user));
  const rest = useRestDays();
  const metrics = useSpaceMetrics(own.id);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [metricId, setMetricId] = useState("");
  const [reason, setReason] = useState<RestReason | "">("");
  const [said, setSaid] = useState<Said | null>(null);
  const [invalid, setInvalid] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Rest days are for the person's own metrics that are open; a run kept for one archived since still names it.
  const all = (metrics.data ?? []).filter(isNumberMetric);
  const open = all.filter((metric) => metric.archivedAt === null);
  const runs = rest.data ?? [];

  const add = useRestDaysChange(own.id, () =>
    postRestDays({ from, to, ...(metricId === "" ? {} : { metricId }), ...(reason === "" ? {} : { reason }) }),
  );
  const remove = useRestDaysChange(own.id, (run: RestDay) => deleteRestDays(run.id));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (add.isPending) return;
    const problem = restProblem(from, to);
    if (problem) {
      setInvalid(true);
      return setSaid({ key: problem, bad: true });
    }
    if (runs.length >= MAX_REST_RUNS) return setSaid({ key: "rest.tooMany", bad: true });
    setInvalid(false);
    setSaid(null);
    add.mutate(undefined, {
      onSuccess: () => setSaid({ key: "rest.added", bad: false }),
      onError: (error) => {
        const code = failureCode(error);
        setSaid({ key: code === "network" ? "rest.failed" : code === "conflict" ? "rest.tooMany" : "rest.refused", bad: true });
      },
    });
  };

  // What the last change said goes first, as when adding: a live region speaks only when its words change, and
  // "Rest days removed." is said again for the next run taken away.
  const takeAway = (run: RestDay) => {
    setSaid(null);
    remove.mutate(run, {
      onSuccess: () => {
        setSaid({ key: "rest.removed", bad: false });
        // Its row is gone, and its button with it.
        heading.current?.focus();
      },
      onError: (error) => setSaid({ key: failureCode(error) === "network" ? "rest.failed" : "rest.refused", bad: true }),
    });
  };

  // A run for one metric names it once the metrics are read; until then, or when they cannot be, it says nothing
  // of what it is for rather than "Every metric".
  const forWhat = (run: RestDay) => {
    if (run.metricId === null) return t("rest.every");
    const metric = all.find((candidate) => candidate.id === run.metricId);
    return metric ? metricName(metric, t) : null;
  };

  return (
    <Card data-testid="rest-days">
      <div className="mb-2.5 flex min-h-6 items-center gap-2 text-fg-2">
        <BedDouble size={16} aria-hidden="true" />
        <h2 ref={heading} tabIndex={-1} className="font-semibold text-[length:var(--hearth-title-size)] text-[color:var(--hearth-title-color)] outline-none">
          {t("rest.title")}
        </h2>
      </div>
      <div className="flex flex-col gap-4">
        <p className="text-fg-2">{t("rest.hint")}</p>
        {rest.data === undefined ? (
          <p className="text-fg-3">{rest.isError ? t("rest.loadFailed") : t("rest.loading")}</p>
        ) : runs.length === 0 ? (
          <p className="text-fg-3">{t("rest.empty")}</p>
        ) : (
          <Rows aria-label={t("rest.title")} className="max-h-80 overflow-y-auto">
            {runs.map((run) => {
              const dates = restRange(run, t, locale);
              return (
                <Row key={run.id} data-rest={run.id}>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="num">{dates}</span>
                    <span className="text-xs text-fg-3 [overflow-wrap:anywhere]">
                      {[forWhat(run), run.reason ? t(REASON_NAMES[run.reason]) : null].filter((part) => part).join(" · ")}
                    </span>
                  </div>
                  <IconButton label={t("rest.remove", { dates })} disabled={remove.isPending} onClick={() => takeAway(run)}>
                    <Trash2 size={14} aria-hidden="true" />
                  </IconButton>
                </Row>
              );
            })}
          </Rows>
        )}
        <form noValidate onSubmit={submit} aria-label={t("rest.add")} className="flex flex-col gap-3 border-t border-line pt-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("rest.from")} className="items-stretch">
              {({ id }) => <Input id={id} type="date" value={from} className="num" aria-invalid={invalid || undefined} onChange={(event) => setFrom(event.target.value)} />}
            </Field>
            <Field label={t("rest.to")} className="items-stretch">
              {({ id }) => (
                <Input id={id} type="date" value={to} min={from || undefined} className="num" aria-invalid={invalid || undefined} onChange={(event) => setTo(event.target.value)} />
              )}
            </Field>
            <Field label={t("rest.for")} className="items-stretch">
              {({ id }) => (
                <select id={id} className={SELECT_CLASS} value={metricId} onChange={(event) => setMetricId(event.target.value)}>
                  <option value="">{t("rest.every")}</option>
                  {open.map((metric) => (
                    <option key={metric.id} value={metric.id}>
                      {metricName(metric, t)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t("rest.reason")} className="items-stretch">
              {({ id }) => (
                <select id={id} className={SELECT_CLASS} value={reason} onChange={(event) => setReason(event.target.value as RestReason | "")}>
                  <option value="">{t("rest.noReason")}</option>
                  {REST_REASONS.map((value) => (
                    <option key={value} value={value}>
                      {t(REASON_NAMES[value])}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <div>
            <Button type="submit" disabled={add.isPending}>
              <Plus size={14} aria-hidden="true" />
              {t("rest.add")}
            </Button>
          </div>
        </form>
        {/* In the tree when empty: a live region that appears with its words is not announced. */}
        <p role="status" className={cx("text-xs empty:-mt-4", said?.bad ? "text-down" : "text-fg-2")}>
          {said ? t(said.key) : ""}
        </p>
      </div>
    </Card>
  );
}

