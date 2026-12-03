/**
 * GitHub Trending (`/github`), the person's own, in their own space
 * (docs/quantified.md, "GitHub Trending, as Hearth's own"): the new
 * repositories on GitHub with the most stars of the past day, week and
 * month, of every language and of each one they follow, spam left out.
 * "Updated N min ago" and Refresh now, the banner when the last run
 * failed, the range (the person's own) and the language chips, the list
 * with Hide and "Hid owner/name. Undo" in the hidden one's place, "Hidden
 * (n)" with Show again, and the settings: the languages to follow, Hide
 * descriptions, and Turn off. Until they turn it on, it says what it is.
 *
 * Opening the page is a look: when the last run started an hour ago or
 * more it asks the server for one (`useRunWhenDue`), which goes on when the
 * page closes.
 */
import { GITHUB_FULL_NAME, GITHUB_LANGUAGES, GITHUB_RANGES, type Github, type GithubLanguage, type GithubRange, type GithubRepo } from "@hearth/shared";
import { RefreshCw, Star, TrendingUp, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Card, CardHeader } from "../components/card";
import { Page } from "../components/shell/page";
import type { PlainMessageKey } from "../i18n";
import { cx } from "../lib/cx";
import { ApiRequestError } from "../session/api";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Checkbox, Chip, EmptyState, Segmented, Switch } from "../ui";
import { hideRepo, patchPrefs, postRun, putGithub, showRepo } from "./api";
import { ageText, failureText, formatDateAndTime, formatWhole, updatedText, useNow } from "./format";
import { LANGUAGE_NAMES } from "./languages";
import { useGithub, useGithubChange, useRunWhenDue } from "./queries";

/** The name of each range: "Past day", whose "Today" would read as the Today page. */
export const RANGE_LABELS: Readonly<Record<GithubRange, PlainMessageKey>> = {
  day: "github.rangeDay",
  week: "github.rangeWeek",
  month: "github.rangeMonth",
};

/** One list of the lists, or none. */
export const listOf = (github: Github, range: GithubRange, language: "" | GithubLanguage): GithubRepo[] =>
  github.lists.find((list) => list.range === range && list.language === language)?.repos ?? [];

export function GithubPage() {
  const { t } = usePreferences();
  const own = useSession().spaces.find((space) => space.kind === "personal");
  return (
    <Page title={t("github.title")}>
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        {own ? (
          <OwnGithub spaceId={own.id} />
        ) : (
          <Card>
            <EmptyState icon={<TrendingUp size={20} />} title={t("github.loadFailed")} />
          </Card>
        )}
      </div>
    </Page>
  );
}

function OwnGithub({ spaceId }: { spaceId: string }) {
  const { t } = usePreferences();
  const github = useGithub(spaceId);
  const data = github.data;
  useRunWhenDue(spaceId, data);

  if (data === undefined) {
    return (
      <Card className="min-h-[200px] justify-center">
        {github.isError ? (
          <EmptyState
            icon={<TrendingUp size={20} />}
            title={t("github.loadFailed")}
            action={
              <Button size="sm" onClick={() => void github.refetch()}>
                <RefreshCw size={14} aria-hidden="true" />
                {t("github.retry")}
              </Button>
            }
          />
        ) : (
          <p className="text-center text-fg-3">{t("github.loading")}</p>
        )}
      </Card>
    );
  }
  if (!data.on) return <TurnOn spaceId={spaceId} github={data} />;
  return (
    <>
      <Lists spaceId={spaceId} github={data} />
      <Settings spaceId={spaceId} github={data} />
    </>
  );
}

/**
 * Before it is turned on, or once turned off: what it is, the languages to
 * follow (those it had, at first), what a look does, and Turn on, whose
 * first look then searches for every language chosen.
 */
function TurnOn({ spaceId, github }: { spaceId: string; github: Github }) {
  const { t } = usePreferences();
  const [chosen, setChosen] = useState<readonly GithubLanguage[]>(github.languages);
  const turnOn = useGithubChange(spaceId, () => putGithub(spaceId, { on: true, languages: GITHUB_LANGUAGES.filter((key) => chosen.includes(key)) }));
  return (
    <Card data-testid="github-off">
      <CardHeader icon={<TrendingUp size={16} aria-hidden="true" />} title={t("github.title")} />
      <div className="flex flex-col items-start gap-3">
        <p className="text-fg-2">{t("github.description")}</p>
        {github.off ? <p className="text-fg-2">{t("github.turnedOff")}</p> : null}
        <Languages chosen={chosen} disabled={turnOn.isPending} onChange={(key, on) => setChosen((now) => (on ? [...now, key] : now.filter((other) => other !== key)))} />
        <p className="text-sm text-fg-2">{t("github.searches")}</p>
        <Button variant="primary" disabled={turnOn.isPending} onClick={() => turnOn.mutate()}>
          {t("github.turnOn")}
        </Button>
        {turnOn.isError ? (
          <p role="alert" className="text-sm text-fg-2">
            {t("github.changeFailed")}
          </p>
        ) : null}
      </div>
    </Card>
  );
}

/** A repository on the screen that was just hidden, for "Hid owner/name. Undo" where it stood. */
type Hid = { githubId: number; fullName: string; range: GithubRange; language: "" | GithubLanguage; place: number };

/**
 * Where the keyboard goes once a change to the Hide list is drawn: the
 * first of `keys` (`data-focus`) on the page then, or nowhere, so that it
 * is never taken there later, when the person has gone on.
 */
type FocusNext = { keys: readonly string[]; drawn: (github: Github) => boolean };

const isHidden = (github: Github, githubId: number) => github.hidden.some((entry) => entry.githubId === githubId);

function Lists({ spaceId, github }: { spaceId: string; github: Github }) {
  const { t, locale } = usePreferences();
  const now = useNow();
  // The range picked here, shown until the person's own range moves on from what it was then: saved, or changed elsewhere.
  const [picked, setPicked] = useState<{ range: GithubRange; own: GithubRange } | null>(null);
  const [language, setLanguage] = useState<"" | GithubLanguage>("");
  const [hid, setHid] = useState<Hid | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [focusNext, setFocusNext] = useState<FocusNext | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const newTab = useId();

  const range = picked !== null && picked.own === github.range ? picked.range : github.range;
  const shownLanguage = language !== "" && github.languages.includes(language) ? language : "";
  const repos = listOf(github, range, shownLanguage);
  const run = github.run;
  const failure = failureText(t, run, now, locale);

  // Where the keyboard goes once a change is drawn: Undo after Hide, the repository's Hide after Undo, and after
  // Show again the repository's Hide, or "Hidden (n)" when it is not on the list shown.
  useEffect(() => {
    if (focusNext === null || !focusNext.drawn(github)) return;
    setFocusNext(null);
    for (const key of focusNext.keys) {
      const target = rootRef.current?.querySelector<HTMLElement>(`[data-focus="${key}"]`);
      if (target) {
        target.focus();
        return;
      }
    }
  });

  const refresh = useGithubChange(spaceId, () => postRun(spaceId, true));
  const saveRange = useGithubChange(spaceId, (next: GithubRange) => patchPrefs(spaceId, { range: next }));
  const hide = useGithubChange(spaceId, (repo: GithubRepo & { place: number }) => hideRepo(spaceId, repo.githubId, repo.fullName));
  const show = useGithubChange(spaceId, (githubId: number) => showRepo(spaceId, githubId));

  const pickRange = (next: GithubRange) => {
    if (next === range) return;
    setPicked({ range: next, own: github.range });
    setHid(null);
    setNotice(null);
    // The range is the person's own: picked here, it is saved as theirs, so that their card follows. Should
    // that fail, the range picked stays on this page, and theirs as it was.
    saveRange.mutate(next, { onError: () => setNotice(t("github.changeFailed")) });
  };
  const pickLanguage = (next: "" | GithubLanguage) => {
    setLanguage(next);
    setHid(null);
    setNotice(null);
  };
  const askNow = () => {
    setNotice(null);
    refresh.mutate(undefined, {
      onError: (error) => setNotice(error instanceof ApiRequestError && error.code === "conflict" ? t("github.tooSoon") : t("github.startFailed")),
    });
  };
  const hideOne = (repo: GithubRepo, place: number) => {
    setNotice(null);
    hide.mutate(
      { ...repo, place },
      {
        onSuccess: () => {
          setHid({ githubId: repo.githubId, fullName: repo.fullName, range, language: shownLanguage, place });
          setFocusNext({ keys: ["undo"], drawn: (next) => isHidden(next, repo.githubId) });
        },
        onError: (error) => setNotice(error instanceof ApiRequestError && error.code === "conflict" ? t("github.hiddenFull") : t("github.changeFailed")),
      },
    );
  };
  const showOne = (githubId: number, focus: readonly string[]) => {
    setNotice(null);
    show.mutate(githubId, {
      onSuccess: () => {
        if (hid?.githubId === githubId) setHid(null);
        setFocusNext({ keys: focus, drawn: (next) => !isHidden(next, githubId) });
      },
      onError: () => setNotice(t("github.changeFailed")),
    });
  };

  // "Hid owner/name. Undo" stands where the repository was, in the list it was hidden from, while it is hidden.
  const undo = hid !== null && hid.range === range && hid.language === shownLanguage && github.hidden.some((entry) => entry.githubId === hid.githubId) ? hid : null;
  const busy = run.running || refresh.isPending;
  const label = `${t(RANGE_LABELS[range])} · ${shownLanguage === "" ? t("github.all") : LANGUAGE_NAMES[shownLanguage]}`;
  const lines = repos.map((repo, place) => (
    <RepoRow key={repo.githubId} repo={repo} place={place} now={now} newTab={newTab} hideDescriptions={github.hideDescriptions} hiding={hide.isPending} onHide={() => hideOne(repo, place)} />
  ));
  if (undo !== null) {
    lines.splice(
      Math.min(undo.place, lines.length),
      0,
      <li key="undo" className="flex min-h-9 items-center gap-2.5 border-t border-line py-1.5 first:border-t-0 max-md:min-h-11">
        <span className="w-6 flex-none" aria-hidden="true" />
        <p role="status" className="min-w-0 flex-1 text-sm text-fg-2 wrap-anywhere">
          {t("github.hid", { name: undo.fullName })}
        </p>
        <Button size="sm" data-focus="undo" disabled={show.isPending} onClick={() => showOne(undo.githubId, [`hide:${undo.githubId}`])}>
          {t("github.undo")}
        </Button>
      </li>,
    );
  }

  return (
    <div ref={rootRef} className="contents">
      <Card data-testid="github-lists">
        <div className="flex flex-col gap-4">
          <div
            className={cx(
              "flex flex-wrap items-center gap-x-3 gap-y-2",
              failure !== null ? "rounded-ctl border border-line bg-surface-2 px-3 py-2 text-fg" : "text-xs text-fg-3",
            )}
            data-banner={failure !== null ? "" : undefined}
          >
            {failure !== null ? <TriangleAlert size={16} aria-hidden="true" className="flex-none text-fg-2" /> : null}
            <p className="num min-w-0 flex-1">{failure ?? (run.updatedAt !== null ? updatedText(t, run.updatedAt, now, locale) : "")}</p>
            <Button size="sm" aria-disabled={busy} onClick={() => (busy ? undefined : askNow())}>
              {run.running ? t("github.refreshingCount", { done: Math.min(run.done, run.total), total: run.total }) : busy ? t("github.refreshing") : failure !== null ? t("github.retry") : t("github.refresh")}
            </Button>
          </div>

          <div className="flex flex-col items-start gap-3">
            <Segmented label={t("github.range")} value={range} options={GITHUB_RANGES.map((value) => ({ value, label: t(RANGE_LABELS[value]) }))} onChange={pickRange} />
            {github.languages.length > 0 ? (
              <div role="group" aria-label={t("github.language")} className="flex flex-wrap gap-1.5">
                <Chip pressed={shownLanguage === ""} onClick={() => pickLanguage("")}>
                  {t("github.all")}
                </Chip>
                {github.languages.map((key) => (
                  <Chip key={key} pressed={shownLanguage === key} onClick={() => pickLanguage(key)}>
                    {LANGUAGE_NAMES[key]}
                  </Chip>
                ))}
              </div>
            ) : null}
          </div>

          {notice !== null ? (
            <p role="alert" className="flex items-start gap-2 rounded-ctl border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-fg">
              <TriangleAlert size={14} aria-hidden="true" className="mt-[3px] flex-none text-fg-2" />
              <span>{notice}</span>
            </p>
          ) : null}

          <div>
            <span id={newTab} hidden>
              {t("github.newTab")}
            </span>
            {lines.length > 0 ? (
              <ul aria-label={label} className="flex flex-col" data-repos="">
                {lines}
              </ul>
            ) : (
              <EmptyState icon={<TrendingUp size={20} />} title={run.updatedAt === null ? t("github.emptyFirst") : t("github.emptySet")} />
            )}
          </div>
        </div>
      </Card>

      {github.hidden.length > 0 ? (
        <Card data-testid="github-hidden">
          <div className="flex flex-col items-start gap-2">
            <Button
              size="sm"
              data-focus="hidden-toggle"
              aria-expanded={hiddenOpen}
              aria-controls={`${newTab}-hidden`}
              onClick={() => setHiddenOpen((open) => !open)}
            >
              {t("github.hidden", { count: github.hidden.length })}
            </Button>
            <ul id={`${newTab}-hidden`} hidden={!hiddenOpen} className="flex w-full flex-col">
              {github.hidden.map((entry) => (
                <li key={entry.githubId} className="flex min-h-9 min-w-0 items-center gap-2.5 border-t border-line py-1.5 first:border-t-0 max-md:min-h-11">
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <RepoName fullName={entry.fullName} newTab={newTab} strong={false} />
                  </span>
                  <Button size="sm" disabled={show.isPending} onClick={() => showOne(entry.githubId, [`hide:${entry.githubId}`, "hidden-toggle"])}>
                    {t("github.show")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

/** owner/name linked to the repository on GitHub, in a new tab; a name GitHub could not have given is not linked. */
export function RepoName({ fullName, newTab, strong = true, id }: { fullName: string; newTab: string; strong?: boolean; id?: string }) {
  const slash = fullName.indexOf("/");
  if (!GITHUB_FULL_NAME.test(fullName)) return <span id={id}>{fullName}</span>;
  return (
    <a id={id} href={`https://github.com/${fullName}`} target="_blank" rel="noopener noreferrer" aria-describedby={newTab} className="hover:underline">
      <span className="text-fg-2">{fullName.slice(0, slash + 1)}</span>
      <span className={strong ? "font-medium text-fg" : "text-fg"}>{fullName.slice(slash + 1)}</span>
    </a>
  );
}

function RepoRow(props: { repo: GithubRepo; place: number; now: number; newTab: string; hideDescriptions: boolean; hiding: boolean; onHide: () => void }) {
  const { repo, place, now, newTab, hideDescriptions, hiding, onHide } = props;
  const { t, locale } = usePreferences();
  const link = `${newTab}-repo-${repo.githubId}`;
  return (
    <li className="flex min-h-9 min-w-0 items-start gap-2.5 border-t border-line py-1.5 first:border-t-0 max-md:min-h-11">
      <span className="num w-6 flex-none text-right text-fg-3">{place + 1}</span>
      <div className="min-w-0 flex-1">
        <RepoName fullName={repo.fullName} newTab={newTab} id={link} />
        {hideDescriptions || repo.description === null ? null : (
          <p className="truncate text-sm text-fg-2" title={repo.description}>
            {repo.description}
          </p>
        )}
        <p className="num mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-fg-3">
          {repo.language !== null ? <span>{repo.language}</span> : null}
          <span className="inline-flex items-center gap-1">
            <Star size={12} aria-hidden="true" />
            {t("github.stars", { count: formatWhole(repo.stars, locale) })}
          </span>
          <span>{t("github.forks", { count: formatWhole(repo.forks, locale) })}</span>
          <time dateTime={repo.createdAt} title={formatDateAndTime(Date.parse(repo.createdAt), locale)}>
            {ageText(t, repo.createdAt, now)}
          </time>
        </p>
      </div>
      <Button size="sm" data-focus={`hide:${repo.githubId}`} aria-describedby={link} aria-disabled={hiding} onClick={() => (hiding ? undefined : onHide())}>
        {t("github.hide")}
      </Button>
    </li>
  );
}

/** Trending's ten languages to follow, each a tick box, with what each costs. */
function Languages(props: { chosen: readonly GithubLanguage[]; disabled: boolean; onChange: (key: GithubLanguage, on: boolean) => void }) {
  const { t } = usePreferences();
  const help = useId();
  return (
    <fieldset aria-describedby={help} className="flex w-full flex-col gap-2">
      <legend className="mb-1 font-medium">{t("github.languages")}</legend>
      <p id={help} className="text-sm text-fg-3">
        {t("github.languagesHelp")}
      </p>
      {/* Five a line where the page is wide enough for "TypeScript" in each; Tailwind's only breakpoint is md. */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 @min-[640px]/main:grid-cols-5">
        {GITHUB_LANGUAGES.map((key) => (
          <Checkbox key={key} checked={props.chosen.includes(key)} disabled={props.disabled} onChange={(on) => props.onChange(key, on)}>
            {LANGUAGE_NAMES[key]}
          </Checkbox>
        ))}
      </div>
    </fieldset>
  );
}

/** The languages followed, Hide descriptions, what a look does, and Turn off. */
function Settings({ spaceId, github }: { spaceId: string; github: Github }) {
  const { t } = usePreferences();
  const [failed, setFailed] = useState(false);
  const languages = useGithubChange(spaceId, (next: GithubLanguage[]) => putGithub(spaceId, { on: true, languages: next }));
  const descriptions = useGithubChange(spaceId, (hide: boolean) => patchPrefs(spaceId, { hideDescriptions: hide }));
  const off = useGithubChange(spaceId, () => putGithub(spaceId, { on: false, languages: github.languages }));
  const onError = () => setFailed(true);
  const busy = languages.isPending || descriptions.isPending || off.isPending;

  const follow = (key: GithubLanguage, on: boolean) => {
    setFailed(false);
    const next = GITHUB_LANGUAGES.filter((language) => (language === key ? on : github.languages.includes(language)));
    languages.mutate(next, { onError });
  };

  return (
    <Card data-testid="github-settings">
      <CardHeader title={t("github.settings")} />
      <div className="flex flex-col gap-4">
        <Languages chosen={github.languages} disabled={busy} onChange={follow} />
        <div className="flex items-center justify-between gap-3">
          <span aria-hidden="true">{t("github.hideDescriptions")}</span>
          <Switch
            checked={github.hideDescriptions}
            disabled={busy}
            label={t("github.hideDescriptions")}
            onCheckedChange={(hide) => {
              setFailed(false);
              descriptions.mutate(hide, { onError });
            }}
          />
        </div>
        <p className="text-sm text-fg-2">{t("github.searches")}</p>
        {failed ? (
          <p role="alert" className="text-sm text-fg-2">
            {t("github.changeFailed")}
          </p>
        ) : null}
        <div>
          <Button
            disabled={busy}
            onClick={() => {
              setFailed(false);
              off.mutate(undefined, { onError });
            }}
          >
            {t("github.turnOff")}
          </Button>
        </div>
      </div>
    </Card>
  );
}
