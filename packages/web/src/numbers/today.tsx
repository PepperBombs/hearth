/**
 * Today (`/`, docs/quantified.md, "Pages", step 10, in place of the stub):
 * the person's day, dated by their own zone and not the device's, from one
 * answer (`GET /api/today`), read again when their day changes.
 *
 * - Their tiles, "Not logged yet" first, then those logged today: each
 *   metric's name, today's value, its target, its last seven days and its
 *   streak. A tap anywhere on a tile opens step 9's sheet, its field focused
 *   in the tap's own handler (`openSheet`), so that a number is logged in
 *   two taps on a phone. A count of one's own adds one on its tile, with
 *   Undo for five seconds.
 * - "Start tracking" on a first visit, with kinds to start with, and "Add a
 *   metric" for any other.
 * - "Net worth", their own, opening Wealth; "This week"; and at the foot
 *   GitHub Trending's card, in their own space, the only one it is in.
 *
 * "Ask" opens the chat in their own space. A tile that moves between "Not
 * logged yet" and the rest once logged takes the focus with it.
 *
 * Logs go through the device's queue (`./queue.ts`): what waits on the
 * device shows on its tile, "Waiting to send: 6.5 h". Started with no
 * network, or with Today not answered for want of one, the page is drawn
 * from the metrics the device kept (`../session/device.tsx`), marked
 * "Offline": a tile for each, with nothing of their history, each logging
 * into the queue (docs/quantified.md, "Offline, a cold start, and signing
 * in").
 */
import { timeZoneOf, type Entry, type Metric, type Space, type TodayTile } from "@hearth/shared";
import { ArrowRight, CalendarCheck, ChevronRight, CloudOff, Flame, MessageCircle, Plus, RefreshCw, Sparkles, Undo2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Card, CardHeader } from "../components/card";
import { Page } from "../components/shell/page";
import { GithubCard } from "../github/card";
import { cx } from "../lib/cx";
import { joinNames, type Translate } from "../i18n";
import { formatToday } from "../lib/date";
import { useToday } from "../lib/use-today";
import { failureCode } from "../session/api";
import { useDevice, useKeptCopy, useQueueState, useSignInEnded } from "../session/device";
import { usePreferences } from "../session/preferences";
import { useSession, useSessionKept } from "../session/session";
import { Button, Chip, Dialog, EmptyState, Tag, buttonClass } from "../ui";
import { createMetric, deleteEntry } from "../wealth/api";
import { WealthCard } from "../wealth/card";
import { formatShortDay } from "../wealth/money";
import { newKey } from "../wealth/rules";
import { colorStyle } from "./chart";
import { addDays } from "./days";
import { KIND_NAMES, chartLabels, chartSummary, chartTitle, metricName, shownValues } from "./describe";
import { AddMetricDialog } from "./metric-form";
import { TRENDS_PATH, metricPath } from "./paths";
import { useLog } from "./log";
import { todayKey, useNumbersChange, useTodayNumbers } from "./queries";
import { entryLog, type Logged } from "./queue";
import { NumberSheet, numberSheetLabel, openSheet } from "./sheet";
import { Sparkline } from "./sparkline";
import { streakText, targetText, weekTexts, type WeekText } from "./today-text";
import { isNumberMetric, type NumberKind, type NumberMetric } from "./units";

/** The kinds "Start tracking" offers; "Add a metric" has every other, and one's own. */
export const START_KINDS: readonly NumberKind[] = ["sleep", "steps", "weight", "mood", "workout", "study", "focus", "mindful_minutes"];

/** How long "Undo" stays after a count of one's own was added to. */
export const UNDO_MS = 5000;

/** A tile of a metric whose values are numbers: every tile Today has. */
type NumberTile = TodayTile & { metric: NumberMetric };

const isNumberTile = (tile: TodayTile): tile is NumberTile => isNumberMetric(tile.metric);

/** A count of one's own, cups or pages, whose tile adds one with a tap. */
export const countsOne = (metric: Pick<Metric, "kind" | "daily">) => metric.kind === "own" && metric.daily === "sum";

/** The look of a link that holds only an icon, as the kit's `IconButton`. */
const ICON_LINK =
  "inline-flex size-[34px] flex-none items-center justify-center rounded-ctl text-fg-2 hover:bg-hover hover:text-fg max-md:size-11";

export function TodayPage() {
  const { t, locale } = usePreferences();
  const { user, spaces } = useSession();
  const own = spaces.find((space) => space.kind === "personal") ?? null;
  // The person's own today, which their numbers are logged on, whatever this device's zone.
  const day = useToday(timeZoneOf(user));
  const date = useMemo(() => formatToday(day, locale), [day, locale]);
  // Drawn from the device's copy, Hearth asks for nothing until the server answers the session.
  const kept = useSessionKept();
  const today = useTodayNumbers(own?.id ?? "", day, own !== null && !kept);
  const copy = useKeptCopy();
  const keptMetrics = copy?.userId === user.id ? copy.metrics : null;
  // With no network: the metrics the device kept, as long as Today has no answer of its own.
  const offline = own !== null && today.data === undefined && keptMetrics !== null && (kept || failureCode(today.error) === "network") ? keptMetrics : null;

  return (
    <Page
      title={t("today.title")}
      note={<span className="num">{date}</span>}
      tag={offline ? <Tag>{t("today.offline")}</Tag> : undefined}
      actions={
        // The chat in the person's own space, on phones too, where the sidebar is not shown.
        <Link to={own ? `/chat?space=${encodeURIComponent(own.id)}` : "/chat"} className={buttonClass({ size: "sm" })}>
          <MessageCircle size={16} aria-hidden="true" />
          {t("today.ask")}
        </Link>
      }
    >
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        {own ? <TodayNumbers own={own} day={day} today={today} offline={offline} /> : null}
        {own && offline === null ? <GithubCard space={own} /> : null}
      </div>
    </Page>
  );
}

/** What was just added to a count of one's own, which "Undo" takes back. */
type Added = { metricId: string; name: string; entry: Entry };

/** A tile drawn from a metric the device kept: its definition, and nothing of its values. */
const keptTile = (metric: NumberMetric): NumberTile => ({
  metric,
  value: null,
  days: [],
  period: null,
  last: null,
  streak: { per: "day", current: 0, best: 0 },
});

type TodayNumbersProps = {
  own: Space;
  /** The person's today, in their zone. */
  day: string;
  today: ReturnType<typeof useTodayNumbers>;
  /** The metrics the device kept, while Today is drawn from them with no network; null otherwise. */
  offline: readonly Metric[] | null;
};

function TodayNumbers({ own, day, today, offline }: TodayNumbersProps) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const device = useDevice();
  const queue = useQueueState();
  const signInEnded = useSignInEnded();
  const [sheet, setSheet] = useState<NumberTile | null>(null);
  const [adding, setAdding] = useState(false);
  // "Start tracking" stays for the rest of a visit once a kind was picked from it, for the next pick.
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState("");
  const [added, setAdded] = useState<Added | null>(null);
  // What to give the focus to once drawn, when it was lost: a tile that moved between "Not logged yet" and
  // the rest is drawn anew, and the button that had the focus went with the old one.
  const [refocus, setRefocus] = useState<{ selector: string } | null>(null);
  const client = useQueryClient();
  const data = today.data;

  // "Undo" goes after five seconds; another +1 starts them again.
  useEffect(() => {
    if (added === null) return;
    const timer = setTimeout(() => setAdded(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [added]);

  // After the dialog closed, which gives the focus back to what had it: to nothing, when that is gone. Once,
  // as soon as the page draws the last Today read: a change the server took settles only once Today was read
  // again, and that read can be drawn after the change's own words, so the page drawn with it holds the tile
  // wherever it moved; and a later read takes the focus from no one.
  useEffect(() => {
    if (refocus === null || data !== client.getQueryData(todayKey(own.id, day))) return;
    const active = document.activeElement;
    if (active === null || active === document.body) document.querySelector<HTMLElement>(refocus.selector)?.focus();
    setRefocus(null);
  }, [refocus, data, client, own.id, day]);

  // What a start offline draws: the metrics of the person's Today, their definitions alone. Theirs only: a Today
  // the server answered for someone who signed in on the device since, in another tab, is not kept under their name.
  const answered = data?.spaceId === own.id ? data.tiles : undefined;
  useEffect(() => {
    if (answered) void device.keepMetrics(user.id, answered.map((tile) => tile.metric));
  }, [device, user.id, answered]);

  // On the day the person's Today was answered for, or, with no answer, their own today on this device.
  const addOne = useLog(own.id, (tile: NumberTile) => entryLog(own.id, tile.metric.id, { key: newKey(), day: data?.today ?? day, value: 1 }));
  const undo = useNumbersChange(own.id, (done: Added) => deleteEntry(own.id, done.entry.id));

  // What waits on the device for a metric, while it waits: "Waiting to send: 6.5 h", or the sign-in it waits for.
  const waits = queue.stuck !== null || !queue.live;
  const signIn = signInEnded || queue.stuck === "signIn";
  const waitingFor = (metric: NumberMetric): string | null => {
    if (!waits) return null;
    const values = shownValues(metric, user, t, locale);
    const texts = queue.waiting.flatMap((item) =>
      item.send.kind === "entry" && item.send.metricId === metric.id ? [values.format(values.shown(item.send.body.value))] : [],
    );
    if (texts.length === 0) return null;
    return t(signIn ? "today.signInValues" : "today.waitingValues", { values: joinNames(texts, locale) });
  };

  if (data === undefined && offline === null) {
    return (
      <Card className="min-h-[160px] justify-center">
        {today.isError ? (
          <EmptyState
            title={t("today.loadFailed")}
            action={
              <Button size="sm" onClick={() => void today.refetch()}>
                <RefreshCw size={14} aria-hidden="true" />
                {t("today.retry")}
              </Button>
            }
          />
        ) : (
          <p className="text-center text-fg-3">{t("today.loading")}</p>
        )}
      </Card>
    );
  }

  // With no answer, the metrics the device kept, with nothing of their values: they log on the person's own today.
  const tiles = data ? data.tiles.filter(isNumberTile) : (offline ?? []).filter(isNumberMetric).map(keptTile);
  const theDay = data?.today ?? day;
  const waiting = new Set(data?.notLogged ?? []);
  const notLogged = tiles.filter((tile) => waiting.has(tile.metric.id));
  const logged = tiles.filter((tile) => !waiting.has(tile.metric.id));
  const yesterday = addDays(theDay, -1);
  const metrics = new Map(tiles.map((tile) => [tile.metric.id, tile.metric]));

  // Each change first takes away what the last one said, so that the same words said again are heard again: a
  // live region speaks only when its words change.
  // Called in the tap's own handler, so that a phone raises its keypad for the sheet's field.
  const open = (tile: NumberTile) =>
    openSheet(() => {
      setStatus("");
      setSheet(tile);
    });
  const close = () => {
    if (sheet) setRefocus({ selector: `[data-log="${CSS.escape(sheet.metric.id)}"]` });
    setSheet(null);
  };
  const plusOne = (tile: NumberTile) => {
    setStatus("");
    const name = metricName(tile.metric, t);
    addOne.mutate(tile, {
      onSuccess: (done) => {
        setRefocus({ selector: `[data-add-one="${CSS.escape(tile.metric.id)}"]` });
        // Undo is for an entry the server has: one that waits on the device has none to take back yet.
        if (done.outcome === "kept" && done.entry) setAdded({ metricId: tile.metric.id, name, entry: done.entry });
        setStatus(addedText(done, name, t));
      },
      onError: () => setStatus(t("today.addFailed")),
    });
  };
  const takeBack = (done: Added) => {
    setStatus("");
    undo.mutate(done, {
      onSuccess: () => {
        setAdded(null);
        setStatus(t("today.undone"));
        setRefocus({ selector: `[data-add-one="${CSS.escape(done.metricId)}"]` });
      },
      onError: () => setStatus(t("today.undoFailed")),
    });
  };
  const startedOne = (message: string) => {
    setStarting(true);
    setStatus(message);
  };

  const tileOf = (tile: NumberTile) => (
    <Tile
      key={tile.metric.id}
      tile={tile}
      spaceId={own.id}
      today={theDay}
      known={data !== undefined}
      onOpen={() => open(tile)}
      onAddOne={countsOne(tile.metric) ? () => plusOne(tile) : null}
      onUndo={added !== null && added.metricId === tile.metric.id ? () => takeBack(added) : null}
      busy={addOne.isPending || undo.isPending}
      waiting={waitingFor(tile.metric)}
    />
  );

  return (
    <>
      {data ? (
        <>
          {tiles.length === 0 || starting ? <StartCard own={own} tiles={tiles} onAdded={startedOne} onMore={() => setAdding(true)} /> : null}
          {notLogged.length > 0 ? <TileSection title={t("today.notLogged")}>{notLogged.map(tileOf)}</TileSection> : null}
          {logged.length > 0 ? <TileSection title={t("today.loggedToday")}>{logged.map(tileOf)}</TileSection> : null}
        </>
      ) : (
        <>
          <Card data-testid="offline-card">
            <CardHeader icon={<CloudOff size={16} aria-hidden="true" />} title={t("today.offlineTitle")} />
            <p className="text-fg-2">{t(tiles.length > 0 ? "today.offlineBody" : "today.offlineEmpty")}</p>
          </Card>
          {tiles.length > 0 ? <TileSection title={t("today.yourMetrics")}>{tiles.map(tileOf)}</TileSection> : null}
        </>
      )}
      {/* In the tree when empty: a live region that appears with its words is not announced. */}
      <p role="status" className="text-xs text-fg-2 empty:hidden">
        {status}
      </p>
      {data && tiles.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <Link to={TRENDS_PATH} className={buttonClass({ size: "sm" })}>
            {t("today.allTrends")}
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
          {starting ? null : (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus size={14} aria-hidden="true" />
              {t("trends.add")}
            </Button>
          )}
        </div>
      ) : null}
      {data ? <WealthCard wealth={data.wealth} /> : null}
      {data && tiles.length > 0 ? <WeekCard lines={weekTexts(data.thisWeek, metrics, user, t, locale)} /> : null}
      <Dialog open={sheet !== null} onClose={close} label={sheet ? numberSheetLabel(sheet.metric, t) : ""}>
        {sheet ? (
          <NumberSheet
            space={own}
            metric={sheet.metric}
            today={theDay}
            last={sheet.last}
            yesterday={sheet.days.find((period) => period.start === yesterday)?.value ?? null}
            onClose={close}
            onLogged={setStatus}
          />
        ) : null}
      </Dialog>
      <Dialog open={adding} onClose={() => setAdding(false)} label={t("trends.add")}>
        {adding ? <AddMetricDialog space={own} onClose={() => setAdding(false)} onAdded={(message) => setStatus(message)} /> : null}
      </Dialog>
    </>
  );
}

/** What Today's status line says once a count of one's own was added to: kept, waiting on the device, or not added. */
function addedText(done: Logged, name: string, t: Translate): string {
  if (done.outcome === "kept") return t("today.addedOne", { name });
  if (done.outcome === "waiting") return t("today.addedOneKept", { name });
  if (done.outcome === "signIn") return t("today.addedOneSignIn", { name });
  return t("today.addFailed");
}

/** "Not logged yet", or the tiles logged today. */
function TileSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-sm font-semibold text-fg-2">
        {title}
      </h2>
      <div className="grid grid-cols-1 gap-[var(--hearth-gap)] @min-[640px]/main:grid-cols-2">{children}</div>
    </section>
  );
}

type TileProps = {
  tile: NumberTile;
  /** The person's own space, which keeps the metric. */
  spaceId: string;
  /** The person's today. */
  today: string;
  /** Opens the sheet; called in the tap's own handler. */
  onOpen: () => void;
  /** Adds one, for a count of one's own; null for any other. */
  onAddOne: (() => void) | null;
  /** Takes back the one just added, while it may be. */
  onUndo: (() => void) | null;
  busy: boolean;
  /** Whether its values are known: not while Today is drawn from what the device kept, with no network. */
  known: boolean;
  /** What of it waits on the device, while it waits: "Waiting to send: 6.5 h"; null for nothing. */
  waiting: string | null;
};

/**
 * One metric's tile: a tap anywhere on it opens its sheet, through a button
 * that covers it, under the tile's own controls (+1, Undo and the way to its
 * page), which lie above it.
 */
function Tile({ tile, spaceId, today, onOpen, onAddOne, onUndo, busy, known, waiting }: TileProps) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const { metric } = tile;
  const name = metricName(metric, t);
  const values = shownValues(metric, user, t, locale);
  const streak = streakText(tile.streak, t);
  const target = targetText(tile, user, t, locale);
  const from = addDays(today, -6);
  const points = tile.days.map((period) => ({ day: period.start, value: values.shown(period.value), met: period.met }));
  const dayTarget = metric.target !== null && metric.targetPer === "day" ? { value: values.shown(metric.target), better: metric.better } : null;
  // The value logged last is the day's own where a day keeps its last or its mean (a weight, a mood); where a
  // day adds up its entries (steps, cups) it is one entry of many, and the line of the last days says more.
  const last =
    tile.value === null && tile.last !== null && metric.daily !== "sum" ? t("today.last", { value: values.format(values.shown(tile.last)) }) : null;

  return (
    <Card className="relative min-h-[148px] gap-1" data-testid="tile" data-metric={metric.id}>
      <button
        type="button"
        aria-label={numberSheetLabel(metric, t)}
        data-log={metric.id}
        onClick={onOpen}
        className="absolute inset-0 rounded-card hover:bg-surface-2"
      />
      <div className="pointer-events-none relative flex min-w-0 flex-col gap-1">
        <div className="flex min-h-6 items-center gap-2">
          <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-[currentColor]" style={colorStyle(metric.color)} />
          <h3 className="clip min-w-0 font-semibold">{name}</h3>
          <Link
            to={metricPath(spaceId, metric.id)}
            aria-label={t("today.openMetric", { name })}
            title={t("today.openMetric", { name })}
            className={cx(ICON_LINK, "pointer-events-auto relative z-10 -my-1 ml-auto -mr-1.5")}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </div>
        {known ? (
          <div className="flex items-baseline gap-2">
            {tile.value === null ? (
              <p className="num text-xl font-semibold text-fg-3">
                <span aria-hidden="true">–</span>
                <span className="sr-only">{t("today.nothingToday")}</span>
              </p>
            ) : (
              <p className="num text-xl font-semibold">{values.format(values.shown(tile.value))}</p>
            )}
            {streak ? (
              <p className="ml-auto flex flex-none items-center gap-1 text-xs text-fg-2">
                <Flame size={14} aria-hidden="true" className="text-[color:var(--hearth-app-orange)]" />
                {streak}
              </p>
            ) : null}
          </div>
        ) : null}
        {target || last ? <p className="text-xs text-fg-2">{[target, last].filter(Boolean).join(" · ")}</p> : null}
        {waiting ? (
          <p className="flex items-center gap-1 text-xs text-fg-2" data-testid="tile-waiting">
            <CloudOff size={14} aria-hidden="true" className="flex-none" />
            {waiting}
          </p>
        ) : null}
        {points.length > 0 ? (
          <Sparkline
            className="mt-auto pt-1"
            points={points}
            from={from}
            to={today}
            color={metric.color}
            title={chartTitle(name, { from, to: today }, "day", t, locale)}
            summary={chartSummary(points, { by: "day", target: dayTarget, format: values.format }, t, locale)}
            formatValue={values.format}
            formatDay={(day) => formatShortDay(day, locale)}
            labels={chartLabels("day", name, t)}
          />
        ) : null}
      </div>
      {onAddOne ? (
        <div className="relative z-10 mt-1 flex flex-wrap items-center gap-2">
          <Button size="sm" aria-label={t("today.addOne", { name })} data-add-one={metric.id} disabled={busy} onClick={onAddOne}>
            <Plus size={14} aria-hidden="true" />1
          </Button>
          {onUndo ? (
            <Button size="sm" aria-label={t("today.undoNamed", { name })} disabled={busy} onClick={onUndo}>
              <Undo2 size={14} aria-hidden="true" />
              {t("today.undo")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

type StartCardProps = {
  own: Space;
  tiles: readonly NumberTile[];
  /** Says what was added, for the page's status line. */
  onAdded: (message: string) => void;
  /** Opens "Add a metric". */
  onMore: () => void;
};

/** "Start tracking": a first visit's kinds, a tap each, and "Add a metric" for the rest; whoever sees their numbers. */
function StartCard({ own, tiles, onAdded, onMore }: StartCardProps) {
  const { t } = usePreferences();
  const [problem, setProblem] = useState(false);
  const tracked = new Set(tiles.map((tile) => tile.metric.kind));
  const start = useNumbersChange(own.id, (kind: NumberKind) => createMetric(own.id, { kind }));

  const pick = (kind: NumberKind) => {
    if (start.isPending || tracked.has(kind)) return;
    setProblem(false);
    start.mutate(kind, {
      onSuccess: () => onAdded(t("today.added", { name: t(KIND_NAMES[kind]) })),
      onError: () => setProblem(true),
    });
  };

  return (
    <Card data-testid="start-card">
      <CardHeader icon={<Sparkles size={16} aria-hidden="true" />} title={t("today.startTitle")} />
      <div className="flex flex-col gap-3">
        <p className="text-fg-2">{t("today.startBody")}</p>
        <p className="text-xs text-fg-3">{t("today.startHint")}</p>
        <div className="flex flex-wrap gap-2">
          {START_KINDS.map((kind) => (
            // Kept in reach once added, which takes the focus from no one: a tracked kind is not added twice.
            // Tall: a tap starts it at once.
            <Chip key={kind} tall pressed={tracked.has(kind)} aria-disabled={tracked.has(kind) || undefined} onClick={() => pick(kind)}>
              {t(KIND_NAMES[kind])}
            </Chip>
          ))}
        </div>
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ? t("today.addFailed") : ""}
        </p>
        <div>
          <Button size="sm" onClick={onMore}>
            <Plus size={14} aria-hidden="true" />
            {t("trends.add")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** "This week": at most three lines, worded from the server's. */
function WeekCard({ lines }: { lines: readonly WeekText[] }) {
  const { t } = usePreferences();
  return (
    <Card data-testid="week-card">
      <CardHeader icon={<CalendarCheck size={16} aria-hidden="true" />} title={t("today.thisWeek")} />
      {lines.length === 0 ? (
        <p className="text-fg-2">{t("today.weekEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lines.map((line) => (
            <li key={line.metricId} className="flex flex-col">
              {line.average ? <span>{line.average}</span> : null}
              {line.onTarget ? <span className="text-xs text-fg-2">{line.onTarget}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
