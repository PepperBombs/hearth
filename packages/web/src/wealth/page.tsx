/**
 * Wealth (docs/quantified.md, "Wealth"): `/wealth`, the person's own, or
 * `/wealth/:spaceId`, a group's they see money of, switched between at its
 * top. Net worth today, ≈ in the person's currency at the space's rate,
 * with assets and debts; the month's spending and income, with Spending's
 * budgets (./month.tsx); net worth's line over 3 months, a year or all of
 * it, with what changed since its first day; the accounts, with "Update
 * balances"; the space's rate; and for its owners what a move of Money's
 * data did, until one of them closes it. Never across spaces: each space's
 * own.
 */
import { WEALTH_RANGES, timeZoneOf, type Currency, type Space, type Wealth, type WealthAccount, type WealthNotice, type WealthRange } from "@hearth/shared";
import { History, Landmark, Plus, RefreshCw, Scale, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Card, CardHeader } from "../components/card";
import { Page } from "../components/shell/page";
import { joinNames, type PlainMessageKey } from "../i18n";
import { cx } from "../lib/cx";
import { LineChart } from "../numbers/line-chart";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Dialog, EmptyState, Field, IconButton, Input, Row, Rows, Segmented, Tag, chipClass } from "../ui";
import { AccountDialog } from "./account-dialog";
import { closeNotices, putRate } from "./api";
import { MonthCard } from "./month";
import { formatDayOf, formatMomentDay, formatMoney, formatRate, isOwed } from "./money";
import { useWealth, useWealthChange, useWealthGroups } from "./queries";
import { TYPE_LABELS, accountName, mayChange } from "./rules";
import { UpdateBalances, accountsToUpdate } from "./update-balances";

const RANGE_LABELS: Readonly<Record<WealthRange, PlainMessageKey>> = {
  "3m": "wealth.range3m",
  "1y": "wealth.range1y",
  all: "wealth.rangeAll",
};

/** The address of a space's Wealth: the person's own at `/wealth`. */
export const wealthPath = (space: Pick<Space, "id" | "kind">) => (space.kind === "personal" ? "/wealth" : `/wealth/${encodeURIComponent(space.id)}`);

/** An amount in one currency in another, at yuan to a dollar; null without a rate. */
function converted(cents: number, from: Currency, to: Currency, rate: number | null): number | null {
  if (from === to) return cents;
  if (rate === null) return null;
  return from === "CNY" ? Math.round(cents / rate) : Math.round(cents * rate);
}

export function WealthPage() {
  const { t } = usePreferences();
  const session = useSession();
  const { spaceId } = useParams();
  const own = session.spaces.find((space) => space.kind === "personal");
  const space = spaceId === undefined ? own : session.spaces.find((candidate) => candidate.id === spaceId);
  const groups = useWealthGroups(session.spaces);
  const switchable = [...(own ? [own] : []), ...groups.filter((group) => group.id !== own?.id)];

  return (
    <Page title={t("wealth.title")}>
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        {switchable.length > 1 ? (
          <nav aria-label={t("wealth.whose")} className="flex flex-wrap gap-1.5">
            {switchable.map((choice) => (
              <Link
                key={choice.id}
                to={wealthPath(choice)}
                aria-current={choice.id === space?.id ? "page" : undefined}
                className={chipClass("max-w-full")}
              >
                <span className="clip">{choice.kind === "personal" ? t("wealth.yours") : choice.name}</span>
              </Link>
            ))}
          </nav>
        ) : null}
        {space ? (
          <SpaceWealth key={space.id} space={space} />
        ) : (
          <Card>
            <EmptyState icon={<Landmark size={20} />} title={t("wealth.loadFailed")} />
          </Card>
        )}
      </div>
    </Page>
  );
}

function SpaceWealth({ space }: { space: Space }) {
  const { t } = usePreferences();
  const { user } = useSession();
  const [range, setRange] = useState<WealthRange>("1y");
  const wealth = useWealth(space.id, range);
  const [dialog, setDialog] = useState<{ kind: "update" } | { kind: "account"; account: WealthAccount | null } | null>(null);
  const [saved, setSaved] = useState("");
  const data = wealth.data;

  if (data === undefined) {
    return (
      <Card className="min-h-[200px] justify-center">
        {wealth.isError ? (
          <EmptyState
            icon={<Landmark size={20} />}
            title={t("wealth.loadFailed")}
            action={
              <Button size="sm" onClick={() => void wealth.refetch()}>
                <RefreshCw size={14} aria-hidden="true" />
                {t("wealth.retry")}
              </Button>
            }
          />
        ) : (
          <p className="text-center text-fg-3">{t("wealth.loading")}</p>
        )}
      </Card>
    );
  }

  const changes = mayChange(space);
  const updatable = accountsToUpdate(space, data, user.id);
  const close = () => setDialog(null);
  const dialogLabel =
    dialog === null
      ? ""
      : dialog.kind === "update"
        ? t("wealth.updateBalances")
        : dialog.account === null
          ? t("wealth.newAccount")
          : changes
            ? t("wealth.editAccount")
            : t("wealth.balanceHistory");

  return (
    <>
      {/* One for each Money moved, which migration 15 moved at one moment: their time alone is no key. */}
      {data.notices.map((notice, index) => (
        <MoveNotice key={`${notice.movedAt}:${index}`} space={space} notice={notice} />
      ))}
      <WorthCard
        space={space}
        wealth={data}
        onUpdate={updatable.length > 0 ? () => setDialog({ kind: "update" }) : null}
        onAdd={changes ? () => setDialog({ kind: "account", account: null }) : null}
      />
      {/* In the tree when empty: a live region that appears with its words is not announced. */}
      <p role="status" className="text-xs text-fg-2 empty:hidden">
        {saved}
      </p>
      <MonthCard space={space} wealth={data} onSaved={setSaved} />
      {data.accounts.length > 0 ? (
        <>
          <HistoryCard wealth={data} range={range} onRange={setRange} loading={wealth.isPlaceholderData} />
          <AccountsCard
            space={space}
            wealth={data}
            onOpen={(account) => setDialog({ kind: "account", account })}
            onAdd={changes ? () => setDialog({ kind: "account", account: null }) : null}
          />
        </>
      ) : null}
      <RateCard space={space} wealth={data} />
      {!changes && updatable.length === 0 && data.accounts.length > 0 ? <p className="text-xs text-fg-3">{t("wealth.viewOnly")}</p> : null}
      <Dialog open={dialog !== null} onClose={close} label={dialogLabel}>
        {dialog?.kind === "update" ? (
          <UpdateBalances space={space} wealth={data} onClose={close} onSaved={setSaved} />
        ) : dialog?.kind === "account" ? (
          <AccountDialog space={space} account={dialog.account} today={data.today} onClose={close} onSaved={setSaved} />
        ) : null}
      </Dialog>
    </>
  );
}

/** Net worth today, with assets and debts, or each currency's alone where dollars and yuan have no rate to add them. */
function WorthCard({ space, wealth, onUpdate, onAdd }: { space: Space; wealth: Wealth; onUpdate: (() => void) | null; onAdd: (() => void) | null }) {
  const { t, locale } = usePreferences();
  const { worth } = wealth;
  const empty = wealth.accounts.length === 0;
  return (
    <Card data-testid="net-worth">
      <CardHeader
        icon={<Scale size={16} aria-hidden="true" />}
        title={t("wealth.netWorth")}
        aside={
          onUpdate ? (
            <Button size="sm" variant="primary" aria-haspopup="dialog" onClick={onUpdate}>
              {t("wealth.updateBalances")}
            </Button>
          ) : null
        }
      />
      {empty ? (
        <EmptyState
          icon={<Landmark size={20} />}
          title={t("wealth.noAccounts")}
          action={
            onAdd ? (
              <Button size="sm" aria-haspopup="dialog" onClick={onAdd}>
                <Plus size={14} aria-hidden="true" />
                {t("wealth.addAccount")}
              </Button>
            ) : null
          }
        >
          {space.kind === "personal" ? t("wealth.noAccountsHint") : t("wealth.noAccountsGroup")}
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-3">
          {worth ? (
            <>
              <p className="num text-3xl font-semibold" data-testid="worth-total">
                {worth.approximate && wealth.rate !== null
                  ? t("wealth.approx", { amount: formatMoney(worth.total, worth.currency, locale), rate: formatRate(wealth.rate, locale) })
                  : formatMoney(worth.total, worth.currency, locale)}
              </p>
              <dl className="flex flex-wrap gap-x-6 gap-y-1">
                <div className="flex gap-2">
                  <dt className="text-fg-3">{t("wealth.assets")}</dt>
                  <dd className="num">{formatMoney(worth.assets, worth.currency, locale)}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-fg-3">{t("wealth.debts")}</dt>
                  <dd className="num">{formatMoney(worth.debts, worth.currency, locale)}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="text-fg-2">{t("wealth.needRate")}</p>
          )}
          {wealth.byCurrency.length > 1 || worth === null ? (
            <ul className="flex flex-wrap gap-x-6 gap-y-1 text-fg-2" data-testid="by-currency">
              {wealth.byCurrency.map((total) => (
                <li key={total.currency} className="num">
                  {formatMoney(total.total, total.currency, locale)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Card>
  );
}

/** Net worth over time, as a line with a table of its values, and what changed since its first day. */
function HistoryCard({ wealth, range, onRange, loading }: { wealth: Wealth; range: WealthRange; onRange: (range: WealthRange) => void; loading: boolean }) {
  const { t, locale } = usePreferences();
  const line = wealth.line;
  const points = line?.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  const anyBalance = wealth.accounts.some((account) => account.balance !== null);
  const day = (value: string) => formatDayOf(value, locale);

  return (
    <Card>
      <CardHeader icon={<History size={16} aria-hidden="true" />} title={t("wealth.history")} />
      <div className="flex flex-col gap-3">
        <Segmented<WealthRange>
          label={t("wealth.rangeLabel")}
          value={range}
          onChange={onRange}
          options={WEALTH_RANGES.map((value) => ({ value, label: t(RANGE_LABELS[value]) }))}
        />
        {line === null ? (
          <p className="text-fg-2">{t("wealth.needRate")}</p>
        ) : !anyBalance ? (
          <p className="text-fg-2">{t("wealth.noHistory")}</p>
        ) : first && last && points.length > 1 ? (
          <div className={cx("flex flex-col gap-2", loading && "opacity-60")}>
            <p className="num text-fg-2" data-testid="worth-since">
              {t("wealth.since", {
                sign: last.value - first.value > 0 ? "+" : "",
                amount: formatMoney(last.value - first.value, line.currency, locale),
                date: day(first.day),
              })}
            </p>
            <LineChart
              points={points}
              title={t("wealth.chartTitle", { from: day(first.day), to: day(last.day) })}
              summary={t("wealth.chartSummary", {
                start: formatMoney(first.value, line.currency, locale),
                end: formatMoney(last.value, line.currency, locale),
              })}
              formatValue={(value) => formatMoney(value, line.currency, locale)}
              formatDay={day}
              labels={{ values: t("wealth.chartValues"), day: t("wealth.chartDay"), value: t("wealth.netWorth") }}
            />
          </div>
        ) : (
          <p className="text-fg-2">{t("wealth.historySoon")}</p>
        )}
      </div>
    </Card>
  );
}

/** The accounts: assets, then cards and loans, then closed ones, each with its balance today. */
function AccountsCard({
  space,
  wealth,
  onOpen,
  onAdd,
}: {
  space: Space;
  wealth: Wealth;
  onOpen: (account: WealthAccount) => void;
  onAdd: (() => void) | null;
}) {
  const { t, locale } = usePreferences();
  const open = wealth.accounts.filter((account) => account.metric.archivedAt === null);
  const parts: [PlainMessageKey, WealthAccount[]][] = [
    ["wealth.groupAssets", open.filter((account) => !isOwed(account.metric.account))],
    ["wealth.groupDebts", open.filter((account) => isOwed(account.metric.account))],
    ["wealth.groupClosed", wealth.accounts.filter((account) => account.metric.archivedAt !== null)],
  ];
  const changes = mayChange(space);

  return (
    <Card>
      <CardHeader
        icon={<Landmark size={16} aria-hidden="true" />}
        title={t("wealth.accounts")}
        aside={
          onAdd ? (
            <Button size="sm" aria-haspopup="dialog" onClick={onAdd}>
              <Plus size={14} aria-hidden="true" />
              {t("wealth.addAccount")}
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-3">
        {parts
          .filter(([, accounts]) => accounts.length > 0)
          .map(([title, accounts]) => (
            <section key={title} aria-label={t(title)} className="flex flex-col">
              <h3 className="text-xs font-medium text-fg-3">{t(title)}</h3>
              <Rows>
                {accounts.map((account) => {
                  const name = accountName(account.metric, t);
                  const currency = account.metric.currency ?? "USD";
                  const inWorth = wealth.worth ? converted(account.balance ?? 0, currency, wealth.worth.currency, wealth.rate) : null;
                  return (
                    <Row key={account.metric.id} data-account={name}>
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="clip font-medium">{name}</span>
                          {account.metric.archivedAt !== null ? <Tag className="flex-none">{t("wealth.closedTag")}</Tag> : null}
                        </span>
                        <span className="text-xs text-fg-3">{t(TYPE_LABELS[account.metric.account ?? "other"])}</span>
                      </div>
                      <div className="flex flex-none flex-col items-end">
                        <span className={cx("num", (account.balance ?? 0) < 0 && "text-down")}>
                          {account.balance === null ? "—" : formatMoney(account.balance, currency, locale)}
                        </span>
                        {account.balance !== null && wealth.worth && currency !== wealth.worth.currency && inWorth !== null ? (
                          <span className="num text-xs text-fg-3">{t("wealth.accountApprox", { amount: formatMoney(inWorth, wealth.worth.currency, locale) })}</span>
                        ) : null}
                      </div>
                      <Button size="sm" aria-haspopup="dialog" aria-label={changes ? t("wealth.changeNamed", { name }) : undefined} onClick={() => onOpen(account)}>
                        {changes ? t("wealth.change") : t("wealth.balanceHistory")}
                      </Button>
                    </Row>
                  );
                })}
              </Rows>
            </section>
          ))}
      </div>
    </Card>
  );
}

/** The space's rate, yuan to a dollar: typed by its owners, read by everyone else. */
function RateCard({ space, wealth }: { space: Space; wealth: Wealth }) {
  const { t, locale } = usePreferences();
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<PlainMessageKey | null>(null);
  const save = useWealthChange(space.id, (rate: number | null) => putRate(space.id, rate));
  const owner = mayChange(space);
  const text = typed ?? (wealth.rate === null ? "" : String(wealth.rate));

  // Wanted where dollars and yuan may be added up: accounts, spending or income.
  if ((wealth.accounts.length === 0 && wealth.month.flows.length === 0) || (!owner && wealth.rate === null)) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const plain = text.normalize("NFKC").trim();
    const rate = plain === "" ? null : Number(plain);
    if (rate !== null && !(Number.isFinite(rate) && rate >= 0.01 && rate <= 1000)) return setProblem("wealth.rateInvalid");
    setProblem(null);
    save.mutate(rate, {
      onSuccess: () => setTyped(null),
      onError: () => setProblem("wealth.changeFailed"),
    });
  };

  return (
    <Card>
      {owner ? (
        <form noValidate onSubmit={submit} className="flex flex-col gap-2">
          <Field label={t("wealth.rate")} hint={t("wealth.rateHelp")}>
            {({ id, hintId }) => (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={id}
                  aria-describedby={hintId}
                  value={text}
                  inputMode="decimal"
                  autoComplete="off"
                  className="num w-32"
                  aria-invalid={problem === "wealth.rateInvalid" || undefined}
                  onChange={(event) => setTyped(event.target.value)}
                />
                <Button type="submit" size="sm" disabled={save.isPending}>
                  {t("wealth.save")}
                </Button>
              </div>
            )}
          </Field>
          <p role="status" className="text-xs text-down empty:hidden">
            {problem ? t(problem) : ""}
          </p>
        </form>
      ) : (
        <div className="flex flex-col gap-1">
          <p>
            <span className="font-medium">{t("wealth.rate")}</span> <span className="num">{wealth.rate === null ? t("wealth.rateNone") : formatRate(wealth.rate, locale)}</span>
          </p>
          <p className="text-xs text-fg-3">{t("wealth.rateSetBy")}</p>
        </div>
      )}
    </Card>
  );
}

/** What moving Money's data did, for the space's owners, until one of them closes it. */
function MoveNotice({ space, notice }: { space: Space; notice: WealthNotice }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const close = useWealthChange(space.id, () => closeNotices(space.id));
  const names = notice.listed.map((id) => space.members.find((member) => member.id === id)?.name).filter((name): name is string => name !== undefined);
  const lines: string[] = [
    t("wealth.moved", { date: formatMomentDay(notice.movedAt, locale, timeZoneOf(user)), accounts: notice.accounts, entries: notice.entries }),
  ];
  if (notice.upcoming > 0) lines.push(t("wealth.movedUpcoming", { count: notice.upcoming }));
  if (notice.notes > 0) lines.push(t("wealth.movedNotes", { count: notice.notes }));
  if (notice.later > 0) lines.push(t("wealth.movedLater", { count: notice.later, date: formatDayOf(notice.after, locale) }));
  if (notice.unread > 0) lines.push(t("wealth.movedUnread", { count: notice.unread }));
  if (notice.shortened > 0) lines.push(t("wealth.movedShortened", { count: notice.shortened }));
  if (notice.dates > 0) lines.push(t("wealth.movedDates", { count: notice.dates }));
  if (notice.rateDropped) lines.push(t("wealth.movedRate"));
  if (space.kind === "group" && notice.seenBy !== "members") {
    lines.push(
      names.length > 0
        ? t("wealth.movedListed", { group: space.name, names: joinNames(names, locale) })
        : t("wealth.movedOwners", { group: space.name }),
    );
    lines.push(t("wealth.movedChange"));
  }

  return (
    <Card data-testid="move-notice">
      <CardHeader
        icon={<History size={16} aria-hidden="true" />}
        title={t("wealth.noticeTitle")}
        aside={
          <IconButton label={t("wealth.noticeClose")} disabled={close.isPending} onClick={() => close.mutate(undefined)}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        }
      />
      <ul className="flex flex-col gap-1 text-fg-2">
        {lines.map((line) => (
          <li key={line} className="[overflow-wrap:anywhere]">
            {line}
          </li>
        ))}
      </ul>
    </Card>
  );
}
