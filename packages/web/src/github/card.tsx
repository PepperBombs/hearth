/**
 * GitHub Trending's card at the foot of Today (docs/quantified.md, step 8,
 * on the stub until Today took it over in step 10), in the person's own
 * space alone: once they have turned it on, the first five of their own
 * range, of every language, and "Updated N min ago", the run going on, or
 * the failure; before that, what it is. Either way it opens `/github`,
 * which the sidebar does not list until the new shell (step 15). Showing it
 * is a look, as the page is: a run that is due is asked for.
 */
import type { Space } from "@hearth/shared";
import { ArrowRight, Star, TrendingUp } from "lucide-react";
import { useId } from "react";
import { Link } from "react-router";
import { Card, CardFooter, CardHeader } from "../components/card";
import { usePreferences } from "../session/preferences";
import { buttonClass } from "../ui";
import { failureText, formatCompact, formatWhole, updatedText, useNow } from "./format";
import { listOf, RANGE_LABELS, RepoName } from "./page";
import { useGithub, useRunWhenDue } from "./queries";

export function GithubCard({ space }: { space: Space }) {
  const { t, locale } = usePreferences();
  const github = useGithub(space.id);
  const data = github.data;
  const now = useNow();
  const newTab = useId();
  const caption = useId();
  useRunWhenDue(space.id, data);

  let body;
  if (data === undefined) {
    body = <p className="text-fg-3">{github.isError ? t("github.loadFailed") : t("github.loading")}</p>;
  } else if (!data.on) {
    body = (
      <div className="flex flex-col gap-2">
        <p className="text-fg-2">{t("github.description")}</p>
        {data.off ? <p className="text-fg-2">{t("github.turnedOff")}</p> : null}
      </div>
    );
  } else {
    const repos = listOf(data, data.range, "").slice(0, 5);
    const failure = failureText(t, data.run, now, locale);
    const foot = data.run.running
      ? t("github.refreshingCount", { done: Math.min(data.run.done, data.run.total), total: data.run.total })
      : (failure ?? (data.run.updatedAt !== null ? updatedText(t, data.run.updatedAt, now, locale) : null));
    body = (
      <div className="flex flex-col gap-1">
        <p id={caption} className="text-xs text-fg-3">
          {t(RANGE_LABELS[data.range])}
        </p>
        <span id={newTab} hidden>
          {t("github.newTab")}
        </span>
        {repos.length > 0 ? (
          <ul aria-labelledby={caption} className="flex flex-col">
            {repos.map((repo, place) => {
              const stars = t("github.stars", { count: formatWhole(repo.stars, locale) });
              return (
                <li key={repo.githubId} className="flex min-h-9 min-w-0 items-center gap-2.5 border-t border-line py-1.5 first:border-t-0 max-md:min-h-11">
                  <span className="num w-4 flex-none text-right text-xs text-fg-3">{place + 1}</span>
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <RepoName fullName={repo.fullName} newTab={newTab} />
                  </span>
                  <span className="num inline-flex flex-none items-center gap-1 text-xs text-fg-3" title={stars}>
                    <Star size={12} aria-hidden="true" />
                    <span aria-hidden="true">{formatCompact(repo.stars, locale)}</span>
                    <span className="sr-only">{stars}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-2 text-fg-2">{data.run.updatedAt === null ? t("github.emptyFirst") : t("github.emptySet")}</p>
        )}
        {foot !== null ? (
          <p className={failure !== null && !data.run.running ? "num mt-1 rounded-ctl border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-fg" : "num mt-1 text-xs text-fg-3"} data-github-foot="">
            {foot}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <Card data-testid="github-card">
      <CardHeader icon={<TrendingUp size={16} aria-hidden="true" />} title={t("github.title")} />
      {body}
      <CardFooter>
        <Link to="/github" className={buttonClass({ size: "sm" })}>
          {t("github.open")}
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </CardFooter>
    </Card>
  );
}
