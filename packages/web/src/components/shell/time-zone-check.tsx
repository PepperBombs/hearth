import { Clock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { sameZone, useDeviceZone } from "../../lib/zone";
import { noteKept, wasKept, type KeptZone } from "../../session/kept-zones";
import { useI18n } from "../../session/preferences";
import { useSaveMe } from "../../session/save-me";
import { useSession } from "../../session/session";
import { Button } from "../../ui";

const storage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

/**
 * A person's days follow their own time zone, saved with them on the
 * server (docs/quantified.md, "Days, weeks and units"). While they have
 * none, this device's becomes theirs, without asking. On a device in
 * another zone it asks, once for that pair, whether their days follow this
 * device from now on or stay where they are, so that two devices never
 * flip it and a traveller moves their days when they choose. The Appearance
 * card in Settings shows the zone and follows the device whenever asked.
 */
export function TimeZoneCheck() {
  const { user } = useSession();
  const { t } = useI18n();
  const save = useSaveMe();
  const device = useDeviceZone();
  /** The zone sent while the person had none, once in a visit; a refusal is not sent again until the next. */
  const offered = useRef(false);
  /** Answered "Keep" in this visit, which lasts even when the browser keeps nothing. */
  const [kept, setKept] = useState<KeptZone | null>(null);
  const [following, setFollowing] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (user.timeZone !== null || device === null || offered.current) return;
    offered.current = true;
    save({ timeZone: device }).catch(() => {});
  }, [user.timeZone, device, save]);

  const question: KeptZone | null =
    user.timeZone !== null && device !== null && !sameZone(user.timeZone, device)
      ? { userId: user.id, days: user.timeZone, device }
      : null;
  const asked =
    question !== null &&
    !(kept && kept.userId === question.userId && kept.days === question.days && kept.device === question.device) &&
    !wasKept(storage(), question);

  const follow = (zone: string) => {
    setFollowing(true);
    setFailed(false);
    save({ timeZone: zone }).then(
      () => setFollowing(false),
      () => {
        setFollowing(false);
        setFailed(true);
      },
    );
  };

  const keep = (answer: KeptZone) => {
    noteKept(storage(), answer);
    setKept(answer);
    setFailed(false);
  };

  return (
    <div role="status" aria-live="polite">
      {asked ? (
        <div
          data-zone-question=""
          className="flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-line bg-accent-soft px-6 py-2 text-fg max-md:px-4"
        >
          <Clock size={16} aria-hidden="true" className="flex-none" />
          <span className="min-w-0 flex-1 basis-60 wrap-anywhere">
            {t("zone.differs", { device: question.device, zone: question.days })}
            {failed ? <span className="block font-medium">{t("zone.failed")}</span> : null}
          </span>
          <span className="flex flex-none gap-2">
            <Button size="sm" variant="primary" disabled={following} onClick={() => follow(question.device)}>
              {t("zone.follow")}
            </Button>
            <Button size="sm" disabled={following} onClick={() => keep(question)}>
              {t("zone.keep")}
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
