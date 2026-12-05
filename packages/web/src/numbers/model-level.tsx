/**
 * What a person's own model may do with one metric in the chat
 * (docs/quantified.md, decision 11 and "Chat tools"): Hidden, it is not told
 * of it; Log only, it logs to it and cannot read it; Log and read. Chosen
 * in a metric's settings, and in Wealth's dialogs for an account, a
 * Spending or an Income; a group's are its owners' to choose, for each
 * member's own model alike. Under the choice, what no level takes back: a
 * conversation keeps what was said in it, and sends it again.
 */
import { MODEL_LEVELS, type ModelLevel } from "@hearth/shared";
import type { PlainMessageKey } from "../i18n";
import { usePreferences } from "../session/preferences";
import { Field } from "../ui";

/** The levels by name, as the settings and the Assistant card on Me say them. */
export const MODEL_NAMES: Readonly<Record<ModelLevel, PlainMessageKey>> = { hidden: "metric.modelHidden", log: "metric.modelLog", read: "metric.modelRead" };

/** The look of a native drop-down beside the kit's `Input`, as wide as its field. */
const SELECT_CLASS = "h-9 w-full rounded-ctl border border-line bg-surface px-2 text-fg max-md:h-11 max-md:text-lg";

export type ModelLevelFieldProps = {
  value: ModelLevel;
  onChange: (level: ModelLevel) => void;
  /** A group's metric: its level is every member's model's, not the reader's alone. */
  group?: boolean;
};

export function ModelLevelField({ value, onChange, group = false }: ModelLevelFieldProps) {
  const { t } = usePreferences();
  return (
    <div className="flex flex-col gap-1.5">
      <Field label={t(group ? "metric.modelGroup" : "metric.model")} hint={t(group ? "metric.modelGroupHint" : "metric.modelHint")} className="items-stretch">
        {({ id, hintId }) => (
          <select id={id} aria-describedby={hintId} className={SELECT_CLASS} value={value} onChange={(event) => onChange(event.target.value as ModelLevel)}>
            {MODEL_LEVELS.map((level) => (
              <option key={level} value={level}>
                {t(MODEL_NAMES[level])}
              </option>
            ))}
          </select>
        )}
      </Field>
      <p className="text-xs text-fg-3">{t("metric.modelKept")}</p>
    </div>
  );
}
