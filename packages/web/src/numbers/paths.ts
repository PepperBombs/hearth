/** Where Trends and a metric's page are (docs/quantified.md, "Pages"): `/trends` and `/trends/:spaceId/:metricId`. */
export const TRENDS_PATH = "/trends";

/** The address of a metric's page, in its space: a group's Spending or Income is reached from Wealth. */
export const metricPath = (spaceId: string, metricId: string) => `${TRENDS_PATH}/${encodeURIComponent(spaceId)}/${encodeURIComponent(metricId)}`;
