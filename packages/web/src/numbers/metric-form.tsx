/**
 * Defining a metric and changing it (docs/quantified.md, "Pages", step 10):
 * "Add a metric", from Trends and from Today's "Start tracking", and a
 * metric's settings on its page: its name, its target a day, a week or a
 * month and which way is better, its colour and what the person's own model
 * may do with it, then "Archive" and "Delete with its history". Every kind
 * but Wealth's, which Wealth's own page defines; in the person's own space,
 * the only one that keeps them. A target is typed in the person's units and
 * kept in the kind's.
 */
import {
  DAILY,
  KINDS,
  METRIC_COLORS,
  METRIC_KINDS,
  MODEL_LEVELS,
  PERIODS,
  type Better,
  type CreateMetricRequest,
  type Daily,
  type MetricColor,
  type MetricPatch,
  type ModelLevel,
  type Period,
  type Space,
  type User,
} from "@hearth/shared";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { PlainMessageKey, Translate } from "../i18n";
import { cx } from "../lib/cx";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, DialogBody, Field, Input } from "../ui";
import { createMetric, deleteMetric, patchMetric } from "../wealth/api";
import { colorStyle } from "./chart";
import { KIND_NAMES, metricName } from "./describe";
import { useMetricChange } from "./queries";
import { isNumberKind, parseNumber, shownUnitOf, toShown, toStored, typedNumber, unitLabel, type NumberKind, type NumberMetric } from "./units";

/** The kinds a person may add here: every kind but Wealth's, in the contract's order, their own last. */
export const ADDABLE_KINDS: readonly NumberKind[] = METRIC_KINDS.filter(isNumberKind);

/** The look of a native drop-down beside the kit's `Input`, as wide as its words. */
const SELECT_LOOK = "h-9 rounded-ctl border border-line bg-surface px-2 text-fg max-md:h-11 max-md:text-lg";
/** The same, as wide as its field. Of two widths, the stylesheet's order would pick `w-full`: one is given, never two. */
const SELECT_CLASS = `${SELECT_LOOK} w-full`;

const PER_NAMES: Readonly<Record<Period, PlainMessageKey>> = { day: "metric.perDay", week: "metric.perWeek", month: "metric.perMonth" };
const BETTER_NAMES: Readonly<Record<Better, PlainMessageKey>> = { higher: "metric.higher", lower: "metric.lower", neither: "metric.neither" };
const DAILY_NAMES: Readonly<Record<Daily, PlainMessageKey>> = { sum: "metric.dailySum", mean: "metric.dailyMean", last: "metric.dailyLast" };
const MODEL_NAMES: Readonly<Record<ModelLevel, PlainMessageKey>> = { hidden: "metric.modelHidden", log: "metric.modelLog", read: "metric.modelRead" };
const COLOR_NAMES: Readonly<Record<MetricColor, PlainMessageKey>> = {
  green: "color.green",
  purple: "color.purple",
  teal: "color.teal",
  amber: "color.amber",
  pink: "color.pink",
  orange: "color.orange",
  blue: "color.blue",
};

/** The largest target the server keeps, in the stored unit: under 10^12, as money is. */
const MOST_TARGET = KINDS.balance.max;

/** A target as typed, in the person's units: a number of 0 or more, or nothing for none. Undefined when it is neither. */
function readTarget(text: string, kind: NumberKind, user: Pick<User, "units" | "jin">): number | null | undefined {
  const typed = text.trim();
  if (typed === "") return null;
  const shown = parseNumber(typed, false);
  if (shown === null) return undefined;
  const stored = toStored(shown, shownUnitOf(kind, user));
  return stored <= MOST_TARGET ? stored : undefined;
}

/** A target, a day, a week or a month, and which way is better: one row of fields. */
function TargetFields({
  kind,
  unit,
  target,
  per,
  better,
  invalid,
  onTarget,
  onPer,
  onBetter,
}: {
  kind: NumberKind;
  unit: string | null;
  target: string;
  per: Period;
  better: Better;
  invalid: boolean;
  onTarget: (text: string) => void;
  onPer: (per: Period) => void;
  onBetter: (better: Better) => void;
}) {
  const { t } = usePreferences();
  const { user } = useSession();
  const perId = useId();
  const label = unitLabel(shownUnitOf(kind, user), { unit }, t);
  return (
    <>
      <Field label={t("metric.target")} hint={t("metric.targetHint")} className="items-stretch">
        {({ id, hintId }) => (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={id}
              aria-describedby={hintId}
              aria-invalid={invalid || undefined}
              value={target}
              inputMode="decimal"
              autoComplete="off"
              className="num w-28 flex-none"
              onChange={(event) => onTarget(event.target.value)}
            />
            <span className="text-fg-2 [overflow-wrap:anywhere]">{label}</span>
            <label htmlFor={perId} className="sr-only">
              {t("metric.targetPer")}
            </label>
            <select id={perId} className={SELECT_LOOK} value={per} onChange={(event) => onPer(event.target.value as Period)}>
              {PERIODS.map((period) => (
                <option key={period} value={period}>
                  {t(PER_NAMES[period])}
                </option>
              ))}
            </select>
          </div>
        )}
      </Field>
      <Field label={t("metric.better")} className="items-stretch">
        {({ id }) => (
          <select id={id} className={SELECT_CLASS} value={better} onChange={(event) => onBetter(event.target.value as Better)}>
            {(["higher", "lower", "neither"] as const).map((way) => (
              <option key={way} value={way}>
                {t(BETTER_NAMES[way])}
              </option>
            ))}
          </select>
        )}
      </Field>
    </>
  );
}

export type AddMetricDialogProps = {
  /** The person's own space. */
  space: Space;
  /** The kind chosen at first. */
  kind?: NumberKind;
  onClose: () => void;
  /** Says what was added, for the page's status line, with the new metric's ID. */
  onAdded: (message: string, metricId: string) => void;
};

/** "Add a metric": its kind, its name, a unit and how a day adds up for one of one's own, and its target. Mounted each time its dialog opens. */
export function AddMetricDialog({ space, kind: first = "sleep", onClose, onAdded }: AddMetricDialogProps) {
  const { t } = usePreferences();
  const { user } = useSession();
  const titleId = useId();
  const [kind, setKind] = useState<NumberKind>(first);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [daily, setDaily] = useState<Daily>("sum");
  const [target, setTarget] = useState("");
  const [per, setPer] = useState<Period>("day");
  const [better, setBetter] = useState<Better>(KINDS[first].better);
  const [problem, setProblem] = useState<PlainMessageKey | null>(null);
  const [invalid, setInvalid] = useState<"name" | "target" | null>(null);
  const own = kind === "own";
  const kindName = t(KIND_NAMES[kind]);

  const add = useMetricChange(space.id, (body: CreateMetricRequest) => createMetric(space.id, body));

  const chooseKind = (next: NumberKind) => {
    setKind(next);
    setBetter(KINDS[next].better);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (add.isPending) return;
    const trimmed = name.trim();
    if (own && trimmed === "") {
      setInvalid("name");
      return setProblem("metric.needName");
    }
    const stored = readTarget(target, kind, user);
    if (stored === undefined) {
      setInvalid("target");
      return setProblem("metric.needTarget");
    }
    setInvalid(null);
    setProblem(null);
    const body: CreateMetricRequest = {
      kind,
      ...(trimmed === "" ? {} : { name: trimmed }),
      ...(own ? { daily, ...(unit.trim() === "" ? {} : { unit: unit.trim() }) } : {}),
      better,
      targetPer: per,
      ...(stored === null ? {} : { target: stored }),
    };
    add.mutate(body, {
      onSuccess: (id) => {
        onAdded(t("today.added", { name: trimmed === "" ? kindName : trimmed }), id);
        onClose();
      },
      onError: (error) => setProblem(failureCode(error) === "network" ? "metric.changeFailed" : "metric.changeRefused"),
    });
  };

  return (
    <form noValidate onSubmit={submit} aria-labelledby={titleId} className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <h2 id={titleId} className="text-md font-semibold">
          {t("trends.add")}
        </h2>
        <Field label={t("metric.kind")} className="items-stretch">
          {({ id }) => (
            <select id={id} className={SELECT_CLASS} value={kind} onChange={(event) => chooseKind(event.target.value as NumberKind)}>
              {ADDABLE_KINDS.map((choice) => (
                <option key={choice} value={choice}>
                  {t(KIND_NAMES[choice])}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t("metric.name")} hint={own ? undefined : t("metric.nameHint", { kind: kindName })} className="items-stretch">
          {({ id, hintId }) => (
            <Input
              id={id}
              aria-describedby={hintId}
              aria-invalid={invalid === "name" || undefined}
              value={name}
              maxLength={60}
              placeholder={own ? t("metric.ownNamePlaceholder") : kindName}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        {own ? (
          <>
            <Field label={t("metric.unit")} hint={t("metric.unitHint")} className="items-stretch">
              {({ id, hintId }) => <Input id={id} aria-describedby={hintId} value={unit} maxLength={16} onChange={(event) => setUnit(event.target.value)} />}
            </Field>
            <Field label={t("metric.daily")} className="items-stretch">
              {({ id }) => (
                <select id={id} className={SELECT_CLASS} value={daily} onChange={(event) => setDaily(event.target.value as Daily)}>
                  {DAILY.map((way) => (
                    <option key={way} value={way}>
                      {t(DAILY_NAMES[way])}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </>
        ) : null}
        <TargetFields
          kind={kind}
          unit={own ? unit : null}
          target={target}
          per={per}
          better={better}
          invalid={invalid === "target"}
          onTarget={setTarget}
          onPer={setPer}
          onBetter={setBetter}
        />
        <p role="status" className="text-xs text-down empty:hidden">
          {problem ? t(problem) : ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{t("metric.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={add.isPending}>
            {t("metric.add")}
          </Button>
        </div>
      </DialogBody>
    </form>
  );
}

/** A target as the person typed it last: in their units, with no grouping. */
function typedTarget(metric: NumberMetric, user: Pick<User, "units" | "jin">): string {
  if (metric.target === null) return "";
  const unit = shownUnitOf(metric.kind, user);
  return typedNumber(toShown(metric.target, unit), unit);
}

/** A metric's colour as a name, for whoever cannot see it. */
export function colorName(color: MetricColor, t: Translate): string {
  return t(COLOR_NAMES[color]);
}

export type MetricSettingsProps = {
  /** The person's own space, which keeps the metric. */
  space: Space;
  metric: NumberMetric;
  /** Once it is deleted with its history, before the space's numbers are read again (this page goes with it). */
  onDeleted: () => void;
};

/**
 * A metric's settings on its page, then archiving it, or opening it again, and deleting it with its history.
 * What came of a change is said under "Save changes", where it was asked for.
 */
export function MetricSettings({ space, metric, onDeleted }: MetricSettingsProps) {
  const { t } = usePreferences();
  const { user } = useSession();
  const colorLabel = useId();
  const [name, setName] = useState(metric.name ?? "");
  const [target, setTarget] = useState(() => typedTarget(metric, user));
  const [per, setPer] = useState<Period>(metric.targetPer);
  const [better, setBetter] = useState<Better>(metric.better);
  const [color, setColor] = useState<MetricColor>(metric.color);
  const [model, setModel] = useState<ModelLevel>(metric.model);
  const [message, setMessage] = useState<{ key: PlainMessageKey; bad: boolean } | null>(null);
  const [invalid, setInvalid] = useState<"name" | "target" | null>(null);
  const own = metric.kind === "own";
  const kindName = t(KIND_NAMES[metric.kind]);
  const setProblem = (key: PlainMessageKey) => setMessage({ key, bad: true });
  const onSaved = (key: PlainMessageKey) => setMessage({ key, bad: false });

  const save = useMetricChange(space.id, (patch: MetricPatch) => patchMetric(space.id, metric.id, patch));
  const archive = useMetricChange(space.id, (archived: boolean) => patchMetric(space.id, metric.id, { archived }));

  const failed = (error: unknown) => setProblem(failureCode(error) === "network" ? "metric.changeFailed" : "metric.changeRefused");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const trimmed = name.trim();
    if (own && trimmed === "") {
      setInvalid("name");
      return setProblem("metric.needName");
    }
    // Left as it was, the target is kept exactly, not as rounded for the field.
    const stored = target.trim() === typedTarget(metric, user) ? metric.target : readTarget(target, metric.kind, user);
    if (stored === undefined) {
      setInvalid("target");
      return setProblem("metric.needTarget");
    }
    setInvalid(null);
    setMessage(null);
    save.mutate(
      { name: trimmed === "" ? null : trimmed, target: stored, targetPer: per, better, color, model },
      { onSuccess: () => onSaved("metric.saved"), onError: failed },
    );
  };

  const archived = metric.archivedAt !== null;
  return (
    <div className="flex flex-col gap-4">
      <form noValidate onSubmit={submit} aria-label={t("metric.settings")} className="flex flex-col gap-4">
        <Field label={t("metric.name")} hint={own ? undefined : t("metric.nameHint", { kind: kindName })} className="items-stretch">
          {({ id, hintId }) => (
            <Input
              id={id}
              aria-describedby={hintId}
              aria-invalid={invalid === "name" || undefined}
              value={name}
              maxLength={60}
              placeholder={own ? undefined : kindName}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <TargetFields
          kind={metric.kind}
          unit={metric.unit}
          target={target}
          per={per}
          better={better}
          invalid={invalid === "target"}
          onTarget={setTarget}
          onPer={setPer}
          onBetter={setBetter}
        />
        <fieldset className="flex flex-col gap-1.5">
          <legend id={colorLabel} className="mb-1.5 font-medium">
            {t("metric.color")}
          </legend>
          <div className="flex flex-wrap gap-1">
            {METRIC_COLORS.map((choice) => (
              <label key={choice} className="relative inline-flex size-9 cursor-pointer items-center justify-center max-md:size-11" title={colorName(choice, t)}>
                <input
                  type="radio"
                  name={`color-${metric.id}`}
                  value={choice}
                  checked={color === choice}
                  aria-label={colorName(choice, t)}
                  onChange={() => setColor(choice)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  style={colorStyle(choice)}
                  className="size-6 rounded-full bg-current ring-offset-2 ring-offset-surface peer-checked:ring-2 peer-checked:ring-fg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-accent"
                />
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={t("metric.model")} hint={t("metric.modelHint")} className="items-stretch">
          {({ id, hintId }) => (
            <select id={id} aria-describedby={hintId} className={SELECT_CLASS} value={model} onChange={(event) => setModel(event.target.value as ModelLevel)}>
              {MODEL_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t(MODEL_NAMES[level])}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div>
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {t("metric.save")}
          </Button>
        </div>
        {/* In the tree when empty: a live region that appears with its words is not announced. */}
        <p role="status" className={cx("text-xs empty:hidden", message?.bad ? "text-down" : "text-fg-2")}>
          {message ? t(message.key) : ""}
        </p>
      </form>
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        {archived ? <p className="text-fg-2">{t("metric.archivedNote")}</p> : null}
        <div>
          <Button
            size="sm"
            disabled={archive.isPending}
            onClick={() => {
              // What the last change said goes first, as when saving: a live region speaks only when its words change.
              setMessage(null);
              archive.mutate(!archived, {
                onSuccess: () => onSaved(archived ? "metric.unarchivedDone" : "metric.archivedDone"),
                onError: failed,
              });
            }}
          >
            {archived ? <ArchiveRestore size={14} aria-hidden="true" /> : <Archive size={14} aria-hidden="true" />}
            {t(archived ? "metric.unarchive" : "metric.archive")}
          </Button>
        </div>
      </div>
      <DeleteMetric space={space} metric={metric} onDeleted={onDeleted} />
    </div>
  );
}

/** Deleting a metric with its whole history, after a second "Delete". */
function DeleteMetric({ space, metric, onDeleted }: { space: Space; metric: NumberMetric; onDeleted: () => void }) {
  const { t } = usePreferences();
  const [asking, setAsking] = useState(false);
  // Told before the space's numbers are read again: once they are, this metric and its page are gone.
  const remove = useMetricChange(space.id, async () => {
    await deleteMetric(space.id, metric);
    onDeleted();
  });
  const name = metricName(metric, t);
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      {asking ? (
        <>
          <p className="[overflow-wrap:anywhere]">{t("metric.confirmDelete", { name })}</p>
          {remove.isError ? (
            <p role="status" className="text-xs text-down">
              {t("metric.changeFailed")}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAsking(false)}>{t("metric.keep")}</Button>
            <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t("metric.delete")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" variant="danger" onClick={() => setAsking(true)}>
            <Trash2 size={14} aria-hidden="true" />
            {t("metric.deleteWithHistory")}
          </Button>
        </div>
      )}
    </div>
  );
}
