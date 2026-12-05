/**
 * What the model did with numbers, as a line of its conversation
 * (docs/quantified.md, "Chat tools"): a metric added, a number logged or
 * changed, numbers read, in the reader's language and units, so that the
 * person sees what went to their provider. `actions.ts` words them.
 *
 * "Undo" stands beside a number logged or changed. It is the entry's own
 * routes, as the person's: a number logged is deleted, a change put back as
 * it was. It is there for 24 hours from the action, and only while the
 * entry still is as that action left it, which the card reads from its
 * metric's entries of that day. So of several actions on one entry only the
 * last can be taken back, an action undone shows no Undo when its
 * conversation is opened again, and a day, a value or a currency the person
 * set right since is not undone with it (`asLeft` says what is compared: a
 * note they gave a number the model logged goes with that number). The
 * model deletes nothing: Undo is the person's.
 */
import { timeZoneOf, type ChatAction } from "@hearth/shared";
import { Check, Eye, PencilLine, Plus, Undo2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { labelSeparator } from "../i18n";
import { useToday } from "../lib/use-today";
import { patchEntry } from "../numbers/api";
import { useMetricChange, useMetricEntries } from "../numbers/queries";
import { ApiRequestError } from "../session/api";
import { useI18n } from "../session/preferences";
import { useSession } from "../session/session";
import { Button } from "../ui";
import { deleteEntry } from "../wealth/api";
import { UNDO_MS, actionText, asLeft, undoPatch, undoes, type EntryAction } from "./actions";

const ICONS: Readonly<Record<ChatAction["action"], LucideIcon>> = {
  metric_added: Plus,
  number_logged: Check,
  number_changed: PencilLine,
  numbers_read: Eye,
};

export function ActionCard({ action, spaceId }: { action: ChatAction; spaceId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const today = useToday(timeZoneOf(user));
  const text = actionText(action, { user, today }, t, locale);
  if (action.action === "number_logged" || action.action === "number_changed") return <EntryCard action={action} spaceId={spaceId} text={text} />;
  return <Line action={action} text={text} />;
}

type LineProps = {
  action: ChatAction;
  text: string;
  /** Where Undo says how it went, and what it says: for a number logged or changed. */
  status?: { ref: RefObject<HTMLParagraphElement | null>; text: string; bad: boolean };
  children?: ReactNode;
};

/** The line itself: what was done, and after it whatever the action offers. */
function Line({ action, text, status, children }: LineProps) {
  const { t, locale } = useI18n();
  const Icon = ICONS[action.action];
  return (
    <div data-action={action.action} className="flex max-w-full items-center gap-2.5 self-start rounded-card border border-line bg-surface px-3 py-2 text-sm">
      <span aria-hidden="true" className="inline-flex size-6 flex-none items-center justify-center rounded-full bg-accent-soft text-accent-fg">
        <Icon size={14} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {/* A value and a day stay whole (their spaces do not break), in Chinese too; a name too long for the line breaks anywhere. */}
        <p className="break-keep wrap-anywhere">
          <span className="sr-only">
            {t("chat.model")}
            {labelSeparator(locale)}
          </span>
          {text}
        </p>
        {/* On the page before there is anything to say, so that what comes into it is announced; empty, it takes no room. */}
        {status ? (
          <p ref={status.ref} role="status" tabIndex={-1} className={status.bad ? "text-xs text-down focus:outline-none" : "text-xs text-fg-2 focus:outline-none"}>
            {status.text}
          </p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/**
 * Whether an action is less than 24 hours old, kept right while the page
 * stays open, and a look at the clock for the moment Undo is pressed: a
 * device that slept ran no timer meanwhile. A time that is none is old.
 */
function useFresh(at: string): readonly [boolean, () => boolean] {
  const until = Date.parse(at) + UNDO_MS;
  const [fresh, setFresh] = useState(() => Date.now() < until);
  const look = () => {
    const now = Date.now() < until;
    setFresh(now);
    return now;
  };
  useEffect(() => {
    const left = until - Date.now();
    if (!(left > 0)) {
      setFresh(false);
      return;
    }
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), left);
    return () => clearTimeout(timer);
  }, [until]);
  return [fresh, look];
}

/** A number logged or changed, with Undo while it can be taken back. */
function EntryCard({ action, spaceId, text }: { action: EntryAction; spaceId: string; text: string }) {
  const { t } = useI18n();
  const [fresh, lookAtClock] = useFresh(action.at);
  // A change that left the entry as it was has nothing to put back.
  const offered = fresh && undoes(action);
  // Asked for only while Undo could be offered: an old conversation reads nothing.
  const entries = useMetricEntries(spaceId, action.metricId, { from: action.day, to: action.day }, offered);
  const undo = useMetricChange<void, unknown>(spaceId, () =>
    action.action === "number_logged" ? deleteEntry(spaceId, action.entryId) : patchEntry(spaceId, action.entryId, undoPatch(action)),
  );
  // Gone already, deleted on its metric's page or in another window: there is nothing left to take back.
  const gone = undo.error instanceof ApiRequestError && undo.error.status === 404;
  const done = undo.isSuccess || gone;
  // As the entry reads now, not as it read before this card was drawn: a change made since is not undone with it.
  const left = entries.isSuccess && entries.isFetchedAfterMount && asLeft(action, entries.data);
  const shown = offered && !done && (undo.isPending || left);

  // Undo went with what it did, and the browser left the focus on the page itself: to the line that says how it went.
  const status = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!done || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement === null || document.activeElement === document.body) status.current?.focus();
  }, [done]);

  const press = () => {
    if (!lookAtClock()) return;
    pressed.current = true;
    undo.mutate();
  };
  // Empty while it is tried again, so that the same words said twice are heard twice.
  const said = undo.isSuccess
    ? t(action.action === "number_logged" ? "chat.undoneLogged" : "chat.undoneChanged")
    : gone
      ? t("chat.undoGone")
      : undo.isError
        ? t("chat.undoFailed")
        : "";
  return (
    <Line action={action} text={text} status={{ ref: status, text: said, bad: undo.isError && !gone }}>
      {shown ? (
        <Button size="sm" className="flex-none" aria-label={t("chat.undoNamed", { action: text })} disabled={undo.isPending} onClick={press}>
          <Undo2 size={14} aria-hidden="true" />
          {t("chat.undo")}
        </Button>
      ) : null}
    </Line>
  );
}
