/**
 * The Assistant card in Settings: what the assistant may do in each of the
 * person's spaces. The assistant is each person's own model, which they
 * save under "Your model" (`ModelCard`, src/chat/model-card.tsx) and talk to
 * in the chat (docs/chat.md, "The chat").
 *
 * Each space's owners choose its level (Off, Read only, Read and change);
 * everyone else sees what they chose. Off refuses the chat there; until the
 * chat has tools of its own again, the other two only let it talk.
 */
import type { MemberAccess, Space } from "@hearth/shared";
import { Segmented } from "@hearth/sdk/web";
import { focusManager, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useEffect } from "react";
import { Card, CardHeader } from "../components/card";
import { LinkedText } from "../components/linked-text";
import { setAssistantLevel } from "../groups/api";
import { useGroupChange } from "../groups/queries";
import type { PlainMessageKey } from "../i18n";
import { useI18n } from "../session/preferences";
import { SESSION_QUERY_KEY, useSession } from "../session/session";

const LEVELS: readonly { value: MemberAccess; label: PlainMessageKey }[] = [
  { value: "none", label: "assistant.levelNone" },
  { value: "view", label: "assistant.levelView" },
  { value: "edit", label: "assistant.levelEdit" },
];

/** A session read less than this long ago is not read again: opening Settings as the first page asks once. */
const SESSION_FRESH_MS = 5_000;

/**
 * Reads the session again when the card comes on screen and whenever the
 * window is looked at again. The web app loads the session once, and a
 * space's level may have been changed since, by another owner, from the
 * chat or on another device: the card must not go on showing "Off" for a
 * space the assistant may now change, nor the other way round.
 */
function useSessionReadAgain(): void {
  const client = useQueryClient();
  useEffect(() => {
    const readAgain = () => {
      const readAt = client.getQueryState(SESSION_QUERY_KEY)?.dataUpdatedAt ?? 0;
      if (Date.now() - readAt < SESSION_FRESH_MS) return;
      // One reading on its way serves.
      void client.invalidateQueries({ queryKey: SESSION_QUERY_KEY }, { cancelRefetch: false });
    };
    readAgain();
    return focusManager.subscribe((focused) => {
      if (focused) readAgain();
    });
  }, [client]);
}

/**
 * Where a failure is said. It is on the page before there is anything to
 * say: a screen reader announces text that comes into a region it already
 * knows, and often not a region that arrives with its text.
 */
function Problem({ children }: { children: string | null }) {
  return (
    <p role="status" className="text-xs text-down">
      {children ? <span className="mt-1 block">{children}</span> : null}
    </p>
  );
}

export function AssistantCard() {
  const { t } = useI18n();
  const session = useSession();
  useSessionReadAgain();

  return (
    <Card aria-label={t("assistant.title")}>
      <CardHeader icon={<ShieldCheck size={16} aria-hidden="true" />} title={t("assistant.title")} />
      <div className="flex flex-col gap-4">
        <p className="text-fg-2">
          <LinkedText text={t("assistant.intro")} to="/chat" />
        </p>

        <div className="flex flex-col gap-4 border-t border-line pt-4">
          <div className="flex flex-col gap-0.5">
            <h3 className="font-medium">{t("assistant.spacesTitle")}</h3>
            <p className="text-xs text-fg-3">{t("assistant.youAlways")}</p>
          </div>
          {session.spaces.map((space) => (
            <SpaceLevel key={space.id} space={space} />
          ))}
        </div>
      </div>
    </Card>
  );
}

function SpaceLevel({ space }: { space: Space }) {
  const { t } = useI18n();
  const personal = space.kind === "personal";
  const name = personal ? t("nav.personal") : space.name;
  const change = useGroupChange(space.id, (level: MemberAccess) => setAssistantLevel(space.id, level));
  // What was asked for shows at once; the session says what was saved once it is loaded again.
  const level = change.isPending ? change.variables : space.assistant;
  const levelName = t(LEVELS.find((entry) => entry.value === level)!.label);
  // Any name fits the card: a long one without a space wraps where it must.
  const named = <span className="min-w-0 font-medium wrap-anywhere">{name}</span>;

  if (space.role !== "owner") {
    return (
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5" data-testid={`assistant-space-${space.id}`}>
        {named}
        <span className="flex flex-col items-end">
          <span>{levelName}</span>
          <span className="text-xs text-fg-3">{t("assistant.levelSetBy")}</span>
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid={`assistant-space-${space.id}`}>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {named}
          <Segmented<MemberAccess>
            label={personal ? t("assistant.levelLabelPersonal") : t("assistant.levelLabel", { space: name })}
            value={level}
            onChange={(next) => change.mutate(next)}
            options={LEVELS.map((entry) => ({ value: entry.value, label: t(entry.label) }))}
          />
        </div>
        <Problem>{change.isError ? t("assistant.saveFailed") : null}</Problem>
      </div>
    </div>
  );
}
