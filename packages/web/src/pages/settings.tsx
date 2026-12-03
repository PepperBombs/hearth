import { LogOut, Moon, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  CURRENCIES,
  LOCALES,
  THEMES,
  UNITS,
  currencyOf,
  preferencesPatchSchema,
  type Currency,
  type Locale,
  type PreferencesPatch,
  type Theme,
  type Units,
} from "@hearth/shared";
import { Page } from "../components/shell/page";
import { Avatar } from "../components/avatar";
import { Card, CardHeader } from "../components/card";
import { AssistantCard } from "../assistant/assistant-card";
import { ModelCard } from "../chat/model-card";
import { GroupsSection } from "../groups/groups";
import { RestDaysCard } from "../numbers/rest-days";
import { YourDataCard } from "../numbers/your-data";
import type { PlainMessageKey } from "../i18n";
import { HTML_LANG, LOCALE_NAMES } from "../i18n/locale";
import { sameZone, useDeviceZone } from "../lib/zone";
import { useDevice } from "../session/device";
import { usePreferences } from "../session/preferences";
import { useSaveMe } from "../session/save-me";
import { useSession } from "../session/session";
import { signOut, waitingToSend } from "../session/sign-out";
import { Button, Checkbox, Dialog, DialogBody, Field, Input, Segmented } from "../ui";

const THEME_LABELS: Readonly<Record<Theme, PlainMessageKey>> = {
  light: "settings.themeLight",
  dark: "settings.themeDark",
  system: "settings.themeSystem",
};

const UNIT_LABELS: Readonly<Record<Units, PlainMessageKey>> = {
  metric: "settings.unitsMetric",
  us: "settings.unitsUs",
};

const CURRENCY_LABELS: Readonly<Record<Currency, PlainMessageKey>> = {
  USD: "settings.currencyUsd",
  CNY: "settings.currencyCny",
};

/** The preferences of the Appearance card that live on the server alone. */
type OwnChoices = Pick<PreferencesPatch, "units" | "jin" | "currency" | "timeZone">;

export function Settings() {
  const { t } = usePreferences();
  const { spaces } = useSession();
  const own = spaces.find((space) => space.kind === "personal") ?? null;
  return (
    <Page title={t("settings.title")} note={t("settings.autosave")}>
      <div className="flex max-w-[760px] flex-col gap-4">
        <AppearanceCard />
        {/* The days the person's streaks skip (step 10), theirs whatever space is read. */}
        {own ? <RestDaysCard own={own} /> : null}
        {/* The person's own numbers as a file, or all of them deleted (step 12). */}
        {own ? <YourDataCard own={own} /> : null}
        <AccountCard />
        <ModelCard />
        <AssistantCard />
        <GroupsSection />
      </div>
    </Page>
  );
}

/**
 * Theme and language, which the browser keeps too, then the person's own
 * units, jin, currency and time zone (docs/quantified.md, "Days, weeks and
 * units"), which live on the server alone. Each of those shows at once what
 * was chosen, while it is sent; one the server refuses goes back, and the
 * card says so.
 */
function AppearanceCard() {
  const { t, theme, setTheme, locale, setLocale } = usePreferences();
  const { user } = useSession();
  const save = useSaveMe();
  const device = useDeviceZone();
  const jinHint = useId();
  /** What was chosen and is on its way to the server. */
  const [sending, setSending] = useState<OwnChoices>({});
  const [failed, setFailed] = useState(false);

  const choose = (patch: OwnChoices) => {
    setSending((now) => ({ ...now, ...patch }));
    setFailed(false);
    // Once settled, the session says what is saved; a newer choice still on its way stays.
    const settle = () =>
      setSending((now) => {
        const rest = { ...now };
        for (const key of Object.keys(patch) as (keyof OwnChoices)[]) if (rest[key] === patch[key]) delete rest[key];
        return rest;
      });
    save(patch).then(settle, () => {
      settle();
      setFailed(true);
    });
  };

  const units = sending.units ?? user.units;
  const jin = sending.jin ?? user.jin;
  // Until the person chooses, the currency follows their language.
  const currency = sending.currency ?? currencyOf({ currency: user.currency, locale });
  const zone = sending.timeZone ?? user.timeZone;

  return (
    <Card>
      <CardHeader icon={<Moon size={16} aria-hidden="true" />} title={t("settings.appearance")} />
      <div className="flex flex-col gap-4">
        <Field label={t("settings.theme")} hint={t("settings.themeHint")}>
          <Segmented<Theme>
            label={t("settings.theme")}
            value={theme}
            onChange={setTheme}
            options={THEMES.map((value) => ({ value, label: t(THEME_LABELS[value]) }))}
          />
        </Field>
        <Field label={t("settings.language")} hint={t("settings.languageHint")}>
          <Segmented<Locale>
            label={t("settings.language")}
            value={locale}
            onChange={setLocale}
            options={LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value], lang: HTML_LANG[value] }))}
          />
        </Field>
        <Field label={t("settings.units")} hint={t("settings.unitsHint")}>
          <Segmented<Units>
            label={t("settings.units")}
            value={units}
            onChange={(value) => choose({ units: value })}
            options={UNITS.map((value) => ({ value, label: t(UNIT_LABELS[value]) }))}
          />
        </Field>
        <div className="flex flex-col items-start gap-1.5">
          <Checkbox checked={jin} onChange={(checked) => choose({ jin: checked })} aria-describedby={jinHint}>
            {t("settings.jin")}
          </Checkbox>
          <span id={jinHint} className="text-xs text-fg-3">
            {t("settings.jinHint")}
          </span>
        </div>
        <Field label={t("settings.currency")} hint={t("settings.currencyHint")}>
          <Segmented<Currency>
            label={t("settings.currency")}
            value={currency}
            onChange={(value) => choose({ currency: value })}
            options={CURRENCIES.map((value) => ({ value, label: t(CURRENCY_LABELS[value]) }))}
          />
        </Field>
        <Field label={t("settings.timeZone")} hint={t("settings.timeZoneHint")} className="items-stretch">
          <div className="flex flex-col items-start gap-1.5" data-testid="time-zone">
            {zone === null ? (
              <p>{t("settings.timeZoneUnset")}</p>
            ) : device !== null && sameZone(zone, device) ? (
              <p className="wrap-anywhere">{t("settings.timeZoneHere", { zone })}</p>
            ) : (
              <>
                <p className="font-medium wrap-anywhere">{zone}</p>
                {device !== null ? <p className="text-fg-2 wrap-anywhere">{t("zone.differs", { device, zone })}</p> : null}
              </>
            )}
            {device !== null && (zone === null || !sameZone(zone, device)) ? (
              <Button size="sm" onClick={() => choose({ timeZone: device })}>
                {t("zone.follow")}
              </Button>
            ) : null}
          </div>
        </Field>
        {/* In the tree when empty: a live region that appears with its words is not announced. */}
        <p role="status" className="text-xs text-down empty:-mt-4">
          {failed ? t("settings.changeFailed") : ""}
        </p>
      </div>
    </Card>
  );
}

type NameStatus = "idle" | "saving" | "saved" | "error" | "invalid";

function AccountCard() {
  const { user, version } = useSession();
  const { t, saveName } = usePreferences();
  const [name, setName] = useState(user.name);
  const [status, setStatus] = useState<NameStatus>("idle");

  // Follow the saved name when it changes underneath. It changes only when a
  // save succeeds, so after a failed save the field keeps what was typed and
  // Enter, or leaving the field, sends it again.
  useEffect(() => setName(user.name), [user.name]);

  const commit = async () => {
    const parsed = preferencesPatchSchema.safeParse({ name });
    if (!parsed.success || parsed.data.name === undefined) {
      setStatus("invalid");
      return;
    }
    const next = parsed.data.name;
    setName(next);
    if (next === user.name) {
      setStatus((current) => (current === "invalid" || current === "error" ? "idle" : current));
      return;
    }
    setStatus("saving");
    try {
      await saveName(next);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void commit();
  };

  const statusText =
    status === "saved"
      ? t("settings.nameSaved")
      : status === "error"
        ? t("settings.nameError")
        : status === "invalid"
          ? t("settings.nameInvalid")
          : "";
  const failed = status === "error" || status === "invalid";

  return (
    <Card>
      <CardHeader icon={<UserRound size={16} aria-hidden="true" />} title={t("settings.account")} />

      <div className="mb-4 flex min-w-0 items-center gap-3">
        <Avatar name={user.name} size="lg" />
        <div className="flex min-w-0 flex-col">
          <span className="clip font-medium">{user.name}</span>
          <span className="clip text-xs text-fg-3">{user.email}</span>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        <form onSubmit={onSubmit} className="contents">
          <Field label={t("settings.name")} hint={t("settings.nameHint")} className="items-stretch">
            {({ id, hintId }) => (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Input
                  id={id}
                  aria-describedby={hintId}
                  aria-invalid={failed || undefined}
                  className="max-w-[320px]"
                  value={name}
                  maxLength={80}
                  autoComplete="name"
                  enterKeyHint="done"
                  onChange={(event) => {
                    setName(event.target.value);
                    setStatus("idle");
                  }}
                  onBlur={() => void commit()}
                />
                <span role="status" className={failed ? "text-xs text-down" : "text-xs text-fg-3"}>
                  {statusText}
                </span>
              </div>
            )}
          </Field>
        </form>

        <dl className="flex flex-col gap-4">
          <div className="flex flex-col gap-0.5">
            <dt className="font-medium">{t("settings.email")}</dt>
            <dd className="break-all">{user.email}</dd>
            <dd className="text-xs text-fg-3">{t("settings.emailHint")}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="font-medium">{t("settings.version")}</dt>
            <dd className="num font-mono text-sm" data-testid="build-version">
              {version}
            </dd>
            <dd className="text-xs text-fg-3">{t("settings.versionHint")}</dd>
          </div>
        </dl>

        <SignOut />
      </div>
    </Card>
  );
}

/**
 * "Sign out": the device forgets what it keeps of the person, then
 * Cloudflare Access ends their session (`../session/sign-out.ts`). With
 * entries not yet sent, it asks first, since they are forgotten with the rest:
 * those on the device, read afresh, as another tab may have kept some. A
 * button, not a link to Access's sign-out: a link opened in a new tab would
 * end the session with nothing on the device forgotten.
 */
function SignOut() {
  const { t } = usePreferences();
  const { user } = useSession();
  const device = useDevice();
  // How many entries waited when the person was asked: what they answered to.
  const [asked, setAsked] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const counting = useRef(false);

  const leave = () => {
    setAsked(null);
    setLeaving(true);
    void signOut(device, user.id);
  };

  const onClick = () => {
    if (leaving || counting.current) return;
    counting.current = true;
    void waitingToSend(device).then((waiting) => {
      counting.current = false;
      if (waiting > 0) setAsked(waiting);
      else leave();
    });
  };

  const question = asked === 1 ? t("settings.signOutUnsentOne") : t("settings.signOutUnsentMany", { count: asked ?? 0 });

  return (
    <div className="flex flex-col items-start gap-2 border-t border-line pt-4">
      <h3 className="font-medium">{t("settings.signOutTitle")}</h3>
      <p className="text-fg-2">{t("settings.signOutBody")}</p>
      <Button onClick={onClick} aria-disabled={leaving || undefined}>
        <LogOut size={16} aria-hidden="true" />
        {leaving ? t("settings.signingOut") : t("settings.signOut")}
      </Button>
      <Dialog open={asked !== null} onClose={() => setAsked(null)} label={question}>
        <DialogBody>
          <h2 className="text-md font-semibold">{question}</h2>
          <p className="text-fg-2">{t("settings.signOutUnsentBody")}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setAsked(null)}>{t("settings.signOutCancel")}</Button>
            <Button variant="danger" onClick={leave}>
              {t("settings.signOutAnyway")}
            </Button>
          </div>
        </DialogBody>
      </Dialog>
    </div>
  );
}
