/**
 * Spending and Income over the month (docs/quantified.md, "Wealth", step 7),
 * on Wealth's page: "Log spending" and "Log income" on the sheet's money
 * form, its amount focused in the tap's own handler (`openSheet`); each
 * open Spending and Income the person sees, with "Spent this month" or "In
 * this month"; Spending's budgets, each category's spending against its
 * budget, all budgets against what was spent in them, and "Spent outside
 * budgets"; and the month's entries, each deleted by its writer or a
 * group's owner. Money in both currencies shows each one's own, then ≈ in
 * the person's at the space's rate. In a group, its owners add Spending and
 * Income, saying who sees and logs each. A closed one is out of the month,
 * and listed as closed for whoever may open it again. Each one's name opens
 * its page on Trends (step 10): earlier months by category, and its entries
 * to change.
 */
import { FLOW_KINDS, SPENDING_CATEGORIES, type Budget, type Entry, type FlowKind, type Metric, type Money, type MonthFlow, type Space, type Wealth } from "@hearth/shared";
import { Pencil, Plus, ReceiptText, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Card, CardHeader } from "../components/card";
import { cx } from "../lib/cx";
import { metricPath } from "../numbers/paths";
import { MoneySheet, openSheet } from "../numbers/sheet";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Dialog, EmptyState, IconButton, Row, Rows } from "../ui";
import { deleteBudget, deleteEntry } from "./api";
import { BudgetDialog, freeCategories } from "./budget-dialog";
import { FlowDialog } from "./flow-dialog";
import { formatMoney, formatMoneyShort, formatMonthOf, formatRate, formatShortDay } from "./money";
import { useEntries, useMetrics, useWealthChange } from "./queries";
import { categoryName, flowName, mayChange, mayLog } from "./rules";

/** Spending or Income. */
const isFlowKind = (kind: Metric["kind"]): kind is FlowKind => (FLOW_KINDS as readonly string[]).includes(kind);

type Open =
  | { kind: "log"; flow: FlowKind }
  | { kind: "budget"; metric: Metric; budget: Budget | null; taken: string[] }
  | { kind: "flow"; flow: FlowKind; metric: Metric | null }
  | null;

/** The month's card. `onSaved` says what was saved, for the page's status line. */
export function MonthCard({ space, wealth, onSaved }: { space: Space; wealth: Wealth; onSaved: (message: string) => void }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const [open, setOpen] = useState<Open>(null);
  const { month } = wealth;
  const flows = month.flows;
  const changes = mayChange(space);
  const range = { from: month.from, to: month.to };
  const loggable = (kind: FlowKind) => flows.filter((flow) => flow.metric.kind === kind && mayLog(space, flow.metric, user.id)).map((flow) => flow.metric);
  // In one's own space the first log defines Spending or Income; in a group, its owners do.
  const canLog = (kind: FlowKind) => loggable(kind).length > 0 || space.kind === "personal";
  const canAdd = (kind: FlowKind) => space.kind === "group" && changes && !flows.some((flow) => flow.metric.kind === kind);
  // Closed ones are out of the month, but kept for their history: listed for whoever may open them again.
  const metrics = useMetrics(space.id, changes);
  const closed = changes ? (metrics.data ?? []).filter((metric) => isFlowKind(metric.kind) && metric.archivedAt !== null) : [];
  const close = () => setOpen(null);
  const label =
    open === null
      ? ""
      : open.kind === "log"
        ? t(open.flow === "income" ? "wealth.logIncome" : "wealth.logSpending")
        : open.kind === "budget"
          ? open.budget
            ? t("wealth.editBudget")
            : t("wealth.newBudget")
          : open.metric
            ? t("wealth.changeNamed", { name: flowName(open.metric, t) })
            : t(open.flow === "income" ? "wealth.addIncome" : "wealth.addSpending");

  return (
    <Card data-testid="month">
      <CardHeader icon={<ReceiptText size={16} aria-hidden="true" />} title={formatMonthOf(month.from, locale)} />
      <div className="flex flex-col gap-3">
        {canLog("spending") || canLog("income") ? (
          <div className="flex flex-wrap gap-2">
            {canLog("spending") ? (
              <Button size="sm" variant="primary" aria-haspopup="dialog" onClick={() => openSheet(() => setOpen({ kind: "log", flow: "spending" }))}>
                <Plus size={14} aria-hidden="true" />
                {t("wealth.logSpending")}
              </Button>
            ) : null}
            {canLog("income") ? (
              <Button size="sm" aria-haspopup="dialog" onClick={() => openSheet(() => setOpen({ kind: "log", flow: "income" }))}>
                <Plus size={14} aria-hidden="true" />
                {t("wealth.logIncome")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {flows.length === 0 ? (
          <EmptyState icon={<ReceiptText size={20} />} title={t("wealth.noFlows")} level={3} className="py-4">
            {space.kind === "group" ? t("wealth.noFlowsGroup") : null}
          </EmptyState>
        ) : (
          flows.map((flow) => (
            <FlowSection
              key={flow.metric.id}
              space={space}
              flow={flow}
              rate={wealth.rate}
              range={range}
              onChange={changes ? () => setOpen({ kind: "flow", flow: flow.metric.kind === "income" ? "income" : "spending", metric: flow.metric }) : null}
              onBudget={(budget) =>
                setOpen({ kind: "budget", metric: flow.metric, budget, taken: flow.categories.flatMap((category) => (category.budget ? [category.budget.category] : [])) })
              }
            />
          ))
        )}
        {closed.length > 0 ? (
          <section aria-label={t("wealth.groupClosed")} className="flex flex-col border-t border-line pt-3">
            <h3 className="text-xs font-medium text-fg-3">{t("wealth.groupClosed")}</h3>
            <Rows>
              {closed.map((metric) => {
                const name = flowName(metric, t);
                return (
                  <Row key={metric.id} data-closed={metric.id}>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</span>
                    <IconButton
                      label={t("wealth.changeNamed", { name })}
                      aria-haspopup="dialog"
                      onClick={() => setOpen({ kind: "flow", flow: metric.kind === "income" ? "income" : "spending", metric })}
                    >
                      <Pencil size={14} aria-hidden="true" />
                    </IconButton>
                  </Row>
                );
              })}
            </Rows>
          </section>
        ) : null}
        {canAdd("spending") || canAdd("income") ? (
          <div className="flex flex-wrap gap-2">
            {(["spending", "income"] as const).filter(canAdd).map((kind) => (
              <Button key={kind} size="sm" aria-haspopup="dialog" onClick={() => setOpen({ kind: "flow", flow: kind, metric: null })}>
                <Plus size={14} aria-hidden="true" />
                {t(kind === "income" ? "wealth.addIncome" : "wealth.addSpending")}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      <Dialog open={open !== null} onClose={close} label={label}>
        {open?.kind === "log" ? (
          <LogSheet space={space} kind={open.flow} metrics={loggable(open.flow)} today={wealth.today} range={range} onClose={close} onLogged={onSaved} />
        ) : open?.kind === "budget" ? (
          <BudgetDialog space={space} metric={open.metric} budget={open.budget} taken={open.taken} onClose={close} onSaved={onSaved} />
        ) : open?.kind === "flow" ? (
          <FlowDialog space={space} kind={open.flow} metric={open.metric} onClose={close} onSaved={onSaved} />
        ) : null}
      </Dialog>
    </Card>
  );
}

/** The sheet, starting at the category the person chose last this month for the metric it logs to. */
function LogSheet(props: {
  space: Space;
  kind: FlowKind;
  metrics: readonly Metric[];
  today: string;
  range: { from: string; to: string };
  onClose: () => void;
  onLogged: (message: string) => void;
}) {
  const { user } = useSession();
  const { space, metrics, range } = props;
  // Read for the month's list already.
  const first = useEntries(space.id, metrics[0]?.id ?? "", range, metrics.length > 0);
  // What the person chose last is the category of the entry they logged last, whatever its day.
  const lastCategory = (metricId: string | null) => {
    if (metricId === null || metricId !== metrics[0]?.id) return null;
    let last: Entry | null = null;
    for (const entry of first.data ?? []) {
      if (entry.createdBy === user.id && entry.tag !== null && (last === null || entry.createdAt > last.createdAt)) last = entry;
    }
    return last?.tag ?? null;
  };
  // Drawn once what was chosen last is known, so that the form starts at it. Once drawn it stays, also when the
  // page then loads the Spending or Income its first log defined, so that what was typed, and the key it was
  // sent with, are kept for sending it again.
  const waiting = metrics.length > 0 && first.isPending;
  const [drawn, setDrawn] = useState(!waiting);
  if (!drawn && !waiting) setDrawn(true);
  if (!drawn) return null;
  return <MoneySheet {...props} lastCategory={lastCategory} />;
}

/** Money as the page shows it: its sum, ≈ at the rate where converted, after each currency's own where there are two; else each currency's own. */
export function MoneyText({ money, rate, className }: { money: Money; rate: number | null; className?: string }) {
  const { t, locale } = usePreferences();
  const parts = money.byCurrency.map((part) => formatMoney(part.amount, part.currency, locale)).join(" + ");
  if (money.sum === null) return <span className={cx("num", className)}>{parts}</span>;
  const sum = formatMoney(money.sum.amount, money.sum.currency, locale);
  if (!money.sum.approximate) return <span className={cx("num", className)}>{sum}</span>;
  return (
    <span className={cx("num", className)}>
      {money.byCurrency.length > 1 ? `${parts} ` : ""}
      {rate === null ? `≈ ${sum}` : t("wealth.approx", { amount: sum, rate: formatRate(rate, locale) })}
    </span>
  );
}

/** One Spending or Income: its month's total, Spending's budgets, and its entries. */
function FlowSection({
  space,
  flow,
  rate,
  range,
  onChange,
  onBudget,
}: {
  space: Space;
  flow: MonthFlow;
  rate: number | null;
  range: { from: string; to: string };
  onChange: (() => void) | null;
  onBudget: (budget: Budget | null) => void;
}) {
  const { t } = usePreferences();
  const name = flowName(flow.metric, t);
  const spending = flow.metric.kind === "spending";
  const needRate = flow.total.sum === null;
  return (
    <section aria-label={name} data-flow={flow.metric.kind} className="flex flex-col gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="font-medium [overflow-wrap:anywhere]">
            {/* Its page on Trends: by category against budget, month by month, and its entries to change. */}
            <Link to={metricPath(space.id, flow.metric.id)} className="hover:underline">
              {name}
            </Link>
          </h3>
          <dl className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-fg-3">{spending ? t("wealth.monthOut") : t("wealth.monthIn")}</dt>
            <dd>
              <MoneyText money={flow.total} rate={rate} className="text-lg font-semibold" />
            </dd>
          </dl>
          {needRate ? <p className="text-xs text-fg-3">{t("wealth.needRate")}</p> : null}
        </div>
        {onChange ? (
          <IconButton label={t("wealth.changeNamed", { name })} aria-haspopup="dialog" onClick={onChange}>
            <Pencil size={14} aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {spending ? <Budgets space={space} flow={flow} onBudget={onBudget} /> : null}
      <MonthEntries space={space} flow={flow} range={range} />
    </section>
  );
}

/** A bar that fills with what was spent of a budget, red past it. */
function Bar({ spent, limit }: { spent: number; limit: number }) {
  const share = limit > 0 ? Math.min(1, spent / limit) : spent > 0 ? 1 : 0;
  return (
    <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
      <span className={cx("block h-full rounded-full", spent > limit ? "bg-down" : "bg-accent")} style={{ width: `${(share * 100).toFixed(1)}%` }} />
    </div>
  );
}

/** "{spent} of {limit} · {amount} left" for one budget, or all of them, when the two are in one currency. */
export function BudgetLine({ title, spent, limit, approximate }: { title: string; spent: Money; limit: Money; approximate: boolean }) {
  const { t, locale } = usePreferences();
  const both = spent.sum !== null && limit.sum !== null && spent.sum.currency === limit.sum.currency ? { spent: spent.sum, limit: limit.sum } : null;
  const over = both !== null && both.spent.amount > both.limit.amount;
  const rest = both ? Math.abs(both.limit.amount - both.spent.amount) : 0;
  const restText = both ? `${approximate ? "≈ " : ""}${formatMoney(rest, both.limit.currency, locale)}` : "";
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="font-medium [overflow-wrap:anywhere]">{title}</span>
      <span className="text-xs text-fg-2">
        <span className="num">{t("wealth.spentOf", { spent: formatMoneyShort(spent, locale), limit: formatMoneyShort(limit, locale) })}</span>
        {both ? (
          <>
            {" · "}
            <span className={cx("num", over && "text-down")}>{over ? t("wealth.overBy", { amount: restText }) : t("wealth.left", { amount: restText })}</span>
          </>
        ) : null}
      </span>
      {both ? <Bar spent={both.spent.amount} limit={both.limit.amount} /> : null}
    </div>
  );
}

/** Spending's budgets: all of them, each category's, and what was spent outside them; changed by whoever may change the Spending. */
function Budgets({ space, flow, onBudget }: { space: Space; flow: MonthFlow; onBudget: (budget: Budget | null) => void }) {
  const { t, locale } = usePreferences();
  const changes = mayChange(space);
  const remove = useWealthChange(space.id, (budget: Budget) => deleteBudget(space.id, flow.metric.id, budget.category));
  const budgeted = flow.categories.filter((category) => category.budget !== null);
  const taken = budgeted.flatMap((category) => (category.budget ? [category.budget.category] : []));
  const order = (category: string) => {
    const index = (SPENDING_CATEGORIES as readonly string[]).indexOf(category);
    return index < 0 ? SPENDING_CATEGORIES.length : index;
  };
  const outside = flow.outside;

  return (
    <div className="flex flex-col gap-1.5" data-testid="budgets">
      <h4 className="text-xs font-medium text-fg-3">{t("wealth.budgets")}</h4>
      {flow.budgets === null ? (
        <p className="text-fg-2">{t("wealth.noBudgets")}</p>
      ) : (
        <Rows>
          <Row data-budget="">
            <BudgetLine
              title={t("wealth.totalBudget")}
              spent={flow.budgets.spent}
              limit={flow.budgets.limit}
              approximate={flow.budgets.spent.sum?.approximate === true || flow.budgets.limit.sum?.approximate === true}
            />
          </Row>
          {[...budgeted]
            .sort((a, b) => order(a.budget?.category ?? "") - order(b.budget?.category ?? ""))
            .map((category) => {
              const budget = category.budget;
              if (!budget) return null;
              const title = categoryName(budget.category, t);
              const limit: Money = {
                byCurrency: [{ currency: budget.currency, amount: budget.amount }],
                sum: { currency: budget.currency, amount: budget.amount, approximate: false },
              };
              return (
                <Row key={budget.category} data-budget={budget.category}>
                  <BudgetLine title={title} spent={category.spent} limit={limit} approximate={category.spent.sum?.approximate === true} />
                  {changes ? (
                    <div className="flex flex-none items-center">
                      <IconButton label={t("wealth.changeBudgetNamed", { name: title })} aria-haspopup="dialog" onClick={() => onBudget(budget)}>
                        <Pencil size={14} aria-hidden="true" />
                      </IconButton>
                      <IconButton label={t("wealth.deleteBudgetNamed", { name: title })} disabled={remove.isPending} onClick={() => remove.mutate(budget)}>
                        <Trash2 size={14} aria-hidden="true" />
                      </IconButton>
                    </div>
                  ) : null}
                </Row>
              );
            })}
        </Rows>
      )}
      {outside && outside.byCurrency.length > 0 ? (
        <p className="text-xs text-fg-2" data-testid="outside-budgets">
          <span className="num">{t("wealth.unbudgeted", { amount: formatMoneyShort(outside, locale) })}</span>
        </p>
      ) : null}
      {remove.isError ? (
        <p role="status" className="text-xs text-down">
          {t("wealth.changeFailed")}
        </p>
      ) : null}
      {changes && freeCategories(taken).length > 0 ? (
        <div>
          <Button size="sm" aria-haspopup="dialog" onClick={() => onBudget(null)}>
            <Plus size={14} aria-hidden="true" />
            {t("wealth.addBudget")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The month's entries of a Spending or Income, the newest first, each with its writer in a group, and Delete for its writer or an owner. */
function MonthEntries({ space, flow, range }: { space: Space; flow: MonthFlow; range: { from: string; to: string } }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const entries = useEntries(space.id, flow.metric.id, range);
  const remove = useWealthChange(space.id, (entry: Entry) => deleteEntry(space.id, entry.id));
  const writer = (entry: Entry) => {
    const member = space.members.find((person) => person.id === entry.createdBy);
    return member ? t("wealth.by", { name: member.name }) : t("wealth.formerMember");
  };
  const mayDelete = (entry: Entry) => space.kind === "personal" || space.role === "owner" || entry.createdBy === user.id;
  const count = entries.data?.length ?? 0;

  return (
    <details>
      <summary className="cursor-pointer text-xs font-medium text-fg-3">
        {t("wealth.monthEntries")}
        {entries.data ? <span className="num"> ({count})</span> : null}
      </summary>
      {entries.data === undefined ? (
        <p className="text-fg-3">{entries.isError ? t("wealth.loadFailed") : t("wealth.loading")}</p>
      ) : count === 0 ? (
        <p className="text-fg-3">{t("wealth.noEntries")}</p>
      ) : (
        <Rows className="max-h-72 overflow-y-auto">
          {entries.data.map((entry) => (
            <Row key={entry.id} data-entry={entry.id}>
              <div className="flex min-w-0 flex-1 flex-col">
                <span>
                  <span className="num">{formatShortDay(entry.day, locale)}</span>
                  {" · "}
                  <span className="[overflow-wrap:anywhere]">{categoryName(entry.tag, t)}</span>
                </span>
                {entry.note || space.kind === "group" ? (
                  <span className="text-xs text-fg-3 [overflow-wrap:anywhere]">
                    {[entry.note, space.kind === "group" ? writer(entry) : null].filter((part) => part).join(" · ")}
                  </span>
                ) : null}
              </div>
              <span className="num flex-none">{formatMoney(entry.value, entry.currency ?? "USD", locale)}</span>
              {mayDelete(entry) ? (
                <IconButton
                  label={t("wealth.deleteEntry", { date: formatShortDay(entry.day, locale) })}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(entry)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </IconButton>
              ) : null}
            </Row>
          ))}
        </Rows>
      )}
      {remove.isError ? (
        <p role="status" className="text-xs text-down">
          {t("wealth.changeFailed")}
        </p>
      ) : null}
    </details>
  );
}
