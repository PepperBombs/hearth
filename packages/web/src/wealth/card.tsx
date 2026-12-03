/**
 * "Net worth" on Today (docs/quantified.md, "Pages", step 10, in place of
 * the stub's card of step 6): the person's own, ≈ in their currency at
 * their rate, with its line over three months, opening Wealth. Drawn from
 * Today's one answer (`GET /api/today`), which carries it.
 */
import type { TodayWealth } from "@hearth/shared";
import { ArrowRight, Landmark } from "lucide-react";
import { Link } from "react-router";
import { Card, CardFooter, CardHeader } from "../components/card";
import { LineChart } from "../numbers/line-chart";
import { usePreferences } from "../session/preferences";
import { buttonClass } from "../ui";
import { formatDayOf, formatMoney, formatRate } from "./money";

export function WealthCard({ wealth }: { wealth: TodayWealth }) {
  const { t, locale } = usePreferences();
  const { worth } = wealth;
  const points = wealth.line?.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  const currency = wealth.line?.currency ?? worth?.currency ?? "USD";
  const day = (value: string) => formatDayOf(value, locale);

  return (
    <Card data-testid="wealth-card">
      <CardHeader icon={<Landmark size={16} aria-hidden="true" />} title={t("wealth.netWorth")} />
      {wealth.accounts === 0 ? (
        <p className="text-fg-2">{t("wealth.cardEmptyHint")}</p>
      ) : worth === null ? (
        <p className="text-fg-2">{t("wealth.needRate")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="num text-2xl font-semibold">
            {worth.approximate && wealth.rate !== null
              ? t("wealth.approx", { amount: formatMoney(worth.total, worth.currency, locale), rate: formatRate(wealth.rate, locale) })
              : formatMoney(worth.total, worth.currency, locale)}
          </p>
          {first && last && points.length > 1 ? (
            <LineChart
              compact
              points={points}
              title={t("wealth.chartTitle", { from: day(first.day), to: day(last.day) })}
              summary={t("wealth.chartSummary", { start: formatMoney(first.value, currency, locale), end: formatMoney(last.value, currency, locale) })}
              formatValue={(value) => formatMoney(value, currency, locale)}
              formatDay={day}
              labels={{ values: t("chart.valuesByDay"), period: t("chart.day"), value: t("wealth.netWorth") }}
            />
          ) : null}
        </div>
      )}
      <CardFooter>
        <Link to="/wealth" className={buttonClass({ size: "sm" })}>
          {t("wealth.open")}
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </CardFooter>
    </Card>
  );
}
