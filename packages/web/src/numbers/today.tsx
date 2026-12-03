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
 */
import { timeZoneOf, type Entry, type Metric, type Space, type TodayTile } from "@hearth/shared";
import { ArrowRight, CalendarCheck, ChevronRight, Flame, MessageCircle, Plus, RefreshCw, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Card, CardHeader } from "../components/card";
import { Page } from "../components/shell/page";
import { GithubCard } from "../github/card";
import { cx } from "../lib/cx";
import { formatToday } from "../lib/date";
import { useToday } from "../lib/use-today";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Chip, Dialog, EmptyState, buttonClass } from "../ui";
import { createMetric, deleteEntry, postEntry } from "../wealth/api";
import { WealthCard } from "../wealth/card";
import { formatShortDay } from "../wealth/money";
import { newKey } from "../wealth/rules";
import { colorStyle } from "./chart";
import { addDays } from "./days";
import { KIND_NAMES, chartLabels, chartSummary, chartTitle, metricName, shownValues } from "./describe";
import { AddMetricDialog } from "./metric-form";
import { TRENDS_PATH, metricPath } from "./paths";
import { useNumbersChange, useTodayNumbers } from "./queries";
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

  return (
    <Page
      title={t("today.title")}
      note={<span className="num">{date}</span>}
      actions={
        // The chat in the person's own space, on phones too, where the sidebar is not shown.
        <Link to={own ? `/chat?space=${encodeURIComponent(own.id)}` : "/chat"} className={buttonClass({ size: "sm" })}>
          <MessageCircle size={16} aria-hidden="true" />
          {t("today.ask")}
        </Link>
      }
    >
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        {own ? <TodayNumbers own={own} day={day} /> : null}
        {own ? <GithubCard space={own} /> : null}
      </div>
    </Page>
  );
}

/** What was just added to a count of one's own, which "Undo" takes back. */
type Added = { metricId: string; name: string; entry: Entry };

function TodayNumbers({ own, day }: { own: Space; day: string }) {
  const { t, locale } = usePreferences();
  const { user } = useSession();
  const today = useTodayNumbers(own.id, day);
  const [sheet, setSheet] = useState<NumberTile | null>(null);
  const [adding, setAdding] = useState(false);
  // "Start tracking" stays for the rest of a visit once a kind was picked from it, for the next pick.
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState("");
  const [added, setAdded] = useState<Added | null>(null);
  // What to give the focus to once drawn, when it was lost: a tile that moved between "Not logged yet" and
  // the rest is drawn anew, and the button that had the focus went with the old one.
  const [refocus, setRefocus] = useState<{ selector: string } | null>(null);
  const data = today.data;

  // "Undo" goes after five seconds; another +1 starts them again.
  useEffect(() => {
    if (added === null) return;
    const timer = setTimeout(() => setAdded(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [added]);

  // After the dialog closed, which gives the focus back to what had it: to nothing, when that is gone. Once,
  // as soon as it is drawn: a change settles only once Today was read again, so the page drawn with it holds
  // the tile wherever it moved; and a later read takes the focus from no one.
  useEffect(() => {
    if (refocus === null) return;
    const active = document.activeElement;
    if (active === null || active === document.body) document.querySelector<HTMLElement>(refocus.selector)?.focus();
    setRefocus(null);
  }, [refocus]);

  const addOne = useNumbersChange(own.id, async (tile: NumberTile): Promise<Added> => {
    const entry = await postEntry(own.id, tile.metric.id, { key: newKey(), day: data?.today ?? day, value: 1 });
    return { metricId: tile.metric.id, name: metricName(tile.metric, t), entry };
  });
  const undo = useNumbersChange(own.id, (done: Added) => deleteEntry(own.id, done.entry.id));

  if (data === undefined) {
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

  const tiles = data.tiles.filter(isNumberTile);
  const waiting = new Set(data.notLogged);
  const notLogged = tiles.filter((tile) => waiting.has(tile.metric.id));
  const logged = tiles.filter((tile) => !waiting.has(tile.metric.id));
  const yesterday = addDays(data.today, -1);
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
    addOne.mutate(tile, {
      onSuccess: (done) => {
        setAdded(done);
        setStatus(t("today.addedOne", { name: done.name }));
        setRefocus({ selector: `[data-add-one="${CSS.escape(done.metricId)}"]` });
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
      today={data.today}
      onOpen={() => open(tile)}
      onAddOne={countsOne(tile.metric) ? () => plusOne(tile) : null}
      onUndo={added !== null && added.metricId === tile.metric.id ? () => takeBack(added) : null}
      busy={addOne.isPending || undo.isPending}
    />
  );

  return (
    <>
      {tiles.length === 0 || starting ? <StartCard own={own} tiles={tiles} onAdded={startedOne} onMore={() => setAdding(true)} /> : null}
      {notLogged.length > 0 ? <TileSection title={t("today.notLogged")}>{notLogged.map(tileOf)}</TileSection> : null}
      {logged.length > 0 ? <TileSection title={t("today.loggedToday")}>{logged.map(tileOf)}</TileSection> : null}
      {/* In the tree when empty: a live region that appears with its words is not announced. */}
      <p role="status" className="text-xs text-fg-2 empty:hidden">
        {status}
      </p>
      {tiles.length > 0 ? (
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
      <WealthCard wealth={data.wealth} />
      {tiles.length > 0 ? <WeekCard lines={weekTexts(data.thisWeek, metrics, user, t, locale)} /> : null}
      <Dialog open={sheet !== null} onClose={close} label={sheet ? numberSheetLabel(sheet.metric, t) : ""}>
        {sheet ? (
          <NumberSheet
            space={own}
            metric={sheet.metric}
            today={data.today}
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
};

/**
 * One metric's tile: a tap anywhere on it opens its sheet, through a button
 * that covers it, under the tile's own controls (+1, Undo and the way to its
 * page), which lie above it.
 */
function Tile({ tile, spaceId, today, onOpen, onAddOne, onUndo, busy }: TileProps) {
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
        <div className="flex items-baseline gap-2">
          {tile.value === null ? (
            <p className="num text-2xl font-semibold text-fg-3">
              <span aria-hidden="true">–</span>
              <span className="sr-only">{t("today.nothingToday")}</span>
            </p>
          ) : (
            <p className="num text-2xl font-semibold">{values.format(values.shown(tile.value))}</p>
          )}
          {streak ? (
            <p className="ml-auto flex flex-none items-center gap-1 text-xs text-fg-2">
              <Flame size={14} aria-hidden="true" className="text-[color:var(--hearth-app-orange)]" />
              {streak}
            </p>
          ) : null}
        </div>
        {target || last ? <p className="text-xs text-fg-2">{[target, last].filter(Boolean).join(" · ")}</p> : null}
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
