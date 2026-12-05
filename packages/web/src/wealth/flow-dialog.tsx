/**
 * One Spending or Income (docs/quantified.md, "Wealth"): defining it in a
 * group, as its owners do, with who sees it and who logs it; or changing it
 * (its name, closing it, what a person's own model may do with it in the
 * chat, and in a group who sees and logs it), and deleting it with its
 * history. In the person's own space, logging defines it, and this changes
 * it. Mounted each time its dialog opens.
 */
import type { FlowKind, Metric, ModelLevel, Space } from "@hearth/shared";
import { Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import type { PlainMessageKey } from "../i18n";
import { ModelLevelField } from "../numbers/model-level";
import { failureCode } from "../session/api";
import { usePreferences } from "../session/preferences";
import { Button, Checkbox, DialogBody, Field, Input } from "../ui";
import { createMetric, deleteMetric, patchMetric } from "./api";
import { AudienceFields, audienceOf, peopleOf, type Audience } from "./audience";
import { useWealthChange } from "./queries";
import { KIND_LABELS, flowName } from "./rules";

export type FlowDialogProps = {
  space: Space;
  kind: FlowKind;
  /** The one to change; none to define a new one. */
  metric: Metric | null;
  onClose: () => void;
  /** Says what was saved, for the page's status line. */
  onSaved: (message: string) => void;
  /**
   * Once it is deleted with its history, before the space is read again: its own page (on Trends, step 10)
   * goes with it, and leaves.
   */
  onDeleted?: () => void;
};

export function FlowDialog({ space, kind, metric, onClose, onSaved, onDeleted }: FlowDialogProps) {
  const { t } = usePreferences();
  const titleId = useId();
  const [name, setName] = useState(metric?.name ?? "");
  const [closed, setClosed] = useState(metric !== null && metric.archivedAt !== null);
  // A new one starts at Log only, as every metric does: its level is chosen once it is there.
  const [model, setModel] = useState<ModelLevel>(metric?.model ?? "log");
  const [audience, setAudience] = useState<Audience>(() => audienceOf(metric));
  const [problem, setProblem] = useState<PlainMessageKey | null>(null);
  const group = space.kind === "group";
  const kindName = t(KIND_LABELS[kind]);

  const save = useWealthChange(space.id, async (): Promise<void> => {
    const trimmed = name.trim();
    const members = space.members.filter((member) => member.role === "member").map((member) => member.id);
    const shared = group ? { seenBy: audience.seenBy, loggers: audience.loggers, people: peopleOf(audience, members) } : {};
    if (metric === null) {
      await createMetric(space.id, { kind, ...(trimmed === "" ? {} : { name: trimmed }), ...shared });
    } else {
      await patchMetric(space.id, metric.id, { name: trimmed === "" ? null : trimmed, archived: closed, model, ...shared });
    }
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setProblem(null);
    save.mutate(undefined, {
      onSuccess: () => {
        onSaved(t("wealth.saved"));
        onClose();
      },
      onError: (error) => setProblem(failureCode(error) === "network" ? "wealth.changeFailed" : "wealth.changeRefused"),
    });
  };

  return (
    <div className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <form noValidate onSubmit={submit} aria-labelledby={titleId} className="flex flex-col gap-4">
          <h2 id={titleId} className="text-md font-semibold [overflow-wrap:anywhere]">
            {metric === null ? t(kind === "income" ? "wealth.addIncome" : "wealth.addSpending") : t("wealth.changeNamed", { name: flowName(metric, t) })}
          </h2>
          <Field label={t("wealth.name")} hint={t("wealth.flowNameHint", { kind: kindName })}>
            {({ id, hintId }) => (
              <Input id={id} aria-describedby={hintId} value={name} maxLength={60} placeholder={kindName} onChange={(event) => setName(event.target.value)} />
            )}
          </Field>
          {metric !== null ? (
            <Checkbox checked={closed} onChange={setClosed}>
              {t("wealth.closed")}
            </Checkbox>
          ) : null}
          {metric !== null ? <ModelLevelField value={model} onChange={setModel} group={group} /> : null}
          {group ? (
            <AudienceFields
              space={space}
              audience={audience}
              onChange={setAudience}
              mayLogTitle={t("wealth.mayLogEntries")}
              mayLogNamed={(person) => t("wealth.mayLogEntriesNamed", { name: person })}
            />
          ) : null}
          <p role="status" className="text-xs text-down empty:hidden">
            {problem ? t(problem) : ""}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={onClose}>{metric === null ? t("wealth.cancel") : t("wealth.close")}</Button>
            <Button type="submit" variant="primary" disabled={save.isPending}>
              {metric === null ? t("wealth.save") : t("wealth.saveChanges")}
            </Button>
          </div>
        </form>
        {metric !== null ? <DeleteFlow space={space} metric={metric} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} /> : null}
      </DialogBody>
    </div>
  );
}

/** Deleting a Spending or Income with its history, after a second "Delete". */
function DeleteFlow({
  space,
  metric,
  onClose,
  onSaved,
  onDeleted,
}: {
  space: Space;
  metric: Metric;
  onClose: () => void;
  onSaved: (message: string) => void;
  onDeleted?: () => void;
}) {
  const { t } = usePreferences();
  const [asking, setAsking] = useState(false);
  const remove = useWealthChange(space.id, async () => {
    await deleteMetric(space.id, metric);
    onDeleted?.();
  });
  const name = flowName(metric, t);
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      {asking ? (
        <>
          <p className="[overflow-wrap:anywhere]">{t("wealth.confirmDeleteFlow", { name })}</p>
          {remove.isError ? (
            <p role="status" className="text-xs text-down">
              {t("wealth.changeFailed")}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setAsking(false)}>{t("wealth.keep")}</Button>
            <Button
              variant="danger"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => {
                    onSaved(t("wealth.saved"));
                    onClose();
                  },
                })
              }
            >
              {t("wealth.delete")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" variant="danger" onClick={() => setAsking(true)}>
            <Trash2 size={14} aria-hidden="true" />
            {t("wealth.deleteFlow")}
          </Button>
        </div>
      )}
    </div>
  );
}
