/**
 * Wealth's card on the stub (docs/quantified.md, step 6, in place of
 * Money's note): the person's own net worth, ≈ in their currency at their
 * rate, with its line over three months, opening Wealth. Today takes it
 * over in step 10.
 */
import type { Space } from "@hearth/shared";
import { ArrowRight, Landmark } from "lucide-react";
import { Link } from "react-router";
import { Card, CardFooter, CardHeader } from "../components/card";
import { LineChart } from "../numbers/line-chart";
import { usePreferences } from "../session/preferences";
import { buttonClass } from "../ui";
import { formatDayOf, formatMoney, formatRate } from "./money";
import { useWealth } from "./queries";

export function WealthCard({ space }: { space: Space }) {
  const { t, locale } = usePreferences();
  const wealth = useWealth(space.id, "3m");
  const data = wealth.data;
  const worth = data?.worth ?? null;
  const points = data?.line?.points ?? [];
  const first = points[0];
  const last = points[points.length - 1];
  const currency = data?.line?.currency ?? worth?.currency ?? "USD";
  const day = (value: string) => formatDayOf(value, locale);

  return (
    <Card data-testid="wealth-card">
      <CardHeader icon={<Landmark size={16} aria-hidden="true" />} title={t("wealth.netWorth")} />
      {data === undefined ? (
        <p className="text-fg-3">{wealth.isError ? t("wealth.loadFailed") : t("wealth.loading")}</p>
      ) : data.accounts.length === 0 ? (
        <p className="text-fg-2">{t("wealth.cardEmptyHint")}</p>
      ) : worth === null ? (
        <p className="text-fg-2">{t("wealth.needRate")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="num text-2xl font-semibold">
            {worth.approximate && data.rate !== null
              ? t("wealth.approx", { amount: formatMoney(worth.total, worth.currency, locale), rate: formatRate(data.rate, locale) })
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
              labels={{ values: t("wealth.chartValues"), day: t("wealth.chartDay"), value: t("wealth.netWorth") }}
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
