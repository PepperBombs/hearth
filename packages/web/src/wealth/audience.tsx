/**
 * Who sees one of a group's money metrics (an account, Spending or Income)
 * and who logs it, as its owners choose (docs/quantified.md, "Wealth"):
 * "Who sees it", the chosen people, "Who logs it", and who of those who see
 * it may log where its owners do. The server's rules decide
 * (src/numbers/checks.ts there); this draws the choice and sends `people`.
 */
import type { Loggers, Metric, MetricPerson, SeenBy, Space } from "@hearth/shared";
import { usePreferences } from "../session/preferences";
import { Checkbox, Field, Segmented } from "../ui";

/** Who sees a metric and who logs it, as a group's owners choose. */
export type Audience = { seenBy: SeenBy; loggers: Loggers; chosen: ReadonlySet<string>; mayLog: ReadonlySet<string> };

/** A metric's audience as it is, or everyone's for a new one. */
export function audienceOf(metric: Pick<Metric, "seenBy" | "loggers" | "people"> | null): Audience {
  return {
    seenBy: metric?.seenBy ?? "members",
    loggers: metric?.loggers ?? "members",
    chosen: new Set(metric?.people.map((person) => person.userId) ?? []),
    mayLog: new Set(metric?.people.filter((person) => person.mayLog).map((person) => person.userId) ?? []),
  };
}

/** The people an audience names: who sees it where it is seen by chosen people, and who logs it where its owners log it. */
export function peopleOf(audience: Audience, members: readonly string[]): MetricPerson[] {
  const logs = (userId: string) => audience.loggers === "owners" && audience.mayLog.has(userId);
  if (audience.seenBy === "owners") return [];
  if (audience.seenBy === "listed") return members.filter((id) => audience.chosen.has(id)).map((userId) => ({ userId, mayLog: logs(userId) }));
  return members.filter(logs).map((userId) => ({ userId, mayLog: true }));
}

export type AudienceFieldsProps = {
  space: Space;
  audience: Audience;
  onChange: (change: (now: Audience) => Audience) => void;
  /** What a person named to log is said to do: "May update balances" for an account, "May log" for Spending and Income. */
  mayLogTitle: string;
  mayLogNamed: (name: string) => string;
};

/** The choice of who sees a group's metric and who logs it. */
export function AudienceFields({ space, audience, onChange, mayLogTitle, mayLogNamed }: AudienceFieldsProps) {
  const { t } = usePreferences();
  const members = space.members.filter((member) => member.role === "member");
  const seenByMembers = (id: string) => audience.seenBy === "members" || (audience.seenBy === "listed" && audience.chosen.has(id));
  const toggle = (set: ReadonlySet<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };

  return (
    <>
      <Field label={t("wealth.seenBy")}>
        <Segmented<SeenBy>
          label={t("wealth.seenBy")}
          value={audience.seenBy}
          onChange={(seenBy) => onChange((now) => ({ ...now, seenBy }))}
          options={[
            { value: "members", label: t("wealth.seenByMembers", { group: space.name }) },
            { value: "owners", label: t("wealth.seenByOwners") },
            { value: "listed", label: t("wealth.seenByListed") },
          ]}
        />
      </Field>
      {audience.seenBy === "listed" ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 font-medium">{t("wealth.chosenPeople")}</legend>
          {members.length === 0 ? <p className="text-fg-3">{t("wealth.noOneToChoose", { group: space.name })}</p> : null}
          {members.map((member) => (
            <Checkbox
              key={member.id}
              checked={audience.chosen.has(member.id)}
              onChange={(on) => onChange((now) => ({ ...now, chosen: toggle(now.chosen, member.id, on) }))}
            >
              <span className="[overflow-wrap:anywhere]">{member.name}</span>
            </Checkbox>
          ))}
        </fieldset>
      ) : null}
      {audience.seenBy !== "owners" ? (
        <Field label={t("wealth.loggers")}>
          <Segmented<Loggers>
            label={t("wealth.loggers")}
            value={audience.loggers}
            onChange={(loggers) => onChange((now) => ({ ...now, loggers }))}
            options={[
              { value: "members", label: t("wealth.loggersMembers") },
              { value: "owners", label: t("wealth.loggersOwners") },
            ]}
          />
        </Field>
      ) : null}
      {audience.seenBy !== "owners" && audience.loggers === "owners" && members.some((member) => seenByMembers(member.id)) ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 font-medium">{mayLogTitle}</legend>
          {members
            .filter((member) => seenByMembers(member.id))
            .map((member) => (
              <Checkbox
                key={member.id}
                checked={audience.mayLog.has(member.id)}
                onChange={(on) => onChange((now) => ({ ...now, mayLog: toggle(now.mayLog, member.id, on) }))}
              >
                <span className="[overflow-wrap:anywhere]">{mayLogNamed(member.name)}</span>
              </Checkbox>
            ))}
        </fieldset>
      ) : null}
    </>
  );
}
