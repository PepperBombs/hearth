import { Hourglass, LayoutDashboard, MessageCircle } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { Card } from "../components/card";
import { Page } from "../components/shell/page";
import type { PlainMessageKey } from "../i18n";
import { formatToday } from "../lib/date";
import { useToday } from "../lib/use-today";
import { useI18n } from "../session/preferences";
import { useSession } from "../session/session";
import { EmptyState, buttonClass } from "../ui";
import { WealthCard } from "../wealth/card";

/**
 * Home, a stub until Today takes its place (docs/quantified.md, "What
 * goes"): the date, the chat, a card for each new form as it lands, and a
 * note for what comes back. Wealth's card shows the person's own net worth
 * (step 6, in place of Money's note); GitHub Trending comes back as a page
 * of its own to whoever's own space holds its data (the session's `held`).
 */
export function Dashboard() {
  const session = useSession();
  const { locale, t } = useI18n();
  const date = useToday();
  const today = useMemo(() => formatToday(date, locale), [date, locale]);
  const own = session.spaces.find((space) => space.kind === "personal");
  const notes: PlainMessageKey[] = [];
  if (session.spaces.some((space) => space.kind === "personal" && space.held?.includes("trending"))) notes.push("dashboard.comingBack");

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
        {notes.map((key) => (
          <Card key={key} className="flex-row items-start gap-3" data-held-note="">
            <Hourglass size={16} aria-hidden="true" className="mt-[3px] flex-none text-fg-3" />
            <p className="min-w-0 text-fg-2">{t(key)}</p>
          </Card>
        ))}
      </div>
    </Page>
  );
}
