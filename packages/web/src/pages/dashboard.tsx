import { LayoutDashboard, MessageCircle } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { Card } from "../components/card";
import { Page } from "../components/shell/page";
import { formatToday } from "../lib/date";
import { useToday } from "../lib/use-today";
import { useI18n } from "../session/preferences";
import { useSession } from "../session/session";
import { GithubCard } from "../github/card";
import { EmptyState, buttonClass } from "../ui";
import { WealthCard } from "../wealth/card";

/**
 * Home, a stub until Today takes its place (docs/quantified.md, "What
 * goes"): the date, the chat, and a card for each new form as it lands:
 * Wealth's, the person's own net worth (step 6, in place of Money's note),
 * and GitHub Trending's (step 8, in place of the note that it comes back).
 */
export function Dashboard() {
  const session = useSession();
  const { locale, t } = useI18n();
  const date = useToday();
  const today = useMemo(() => formatToday(date, locale), [date, locale]);
  const own = session.spaces.find((space) => space.kind === "personal");

  return (
    <Page
      title={t("dashboard.title")}
      note={<span className="num">{today}</span>}
      actions={
        // The chat, on phones too, where the sidebar is not shown.
        <Link to="/chat" className={buttonClass({ size: "sm" })}>
          <MessageCircle size={16} aria-hidden="true" />
          {t("dashboard.chat")}
        </Link>
      }
    >
      <div className="flex max-w-[760px] flex-col gap-[var(--hearth-gap)]">
        <Card className="min-h-[320px] justify-center">
          <EmptyState icon={<LayoutDashboard size={20} />} title={t("dashboard.emptyTitle")}>
            {t("dashboard.emptyBody")}
          </EmptyState>
        </Card>
        {own ? <WealthCard space={own} /> : null}
        {own ? <GithubCard space={own} /> : null}
      </div>
    </Page>
  );
}
