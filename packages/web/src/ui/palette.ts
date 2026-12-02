/**
 * The names the kit draws with: the icons `Icon` draws and the seven colours
 * an icon may have, each colour backed by a `--hearth-app-*` token in
 * `src/styles/tokens.css`, in light and dark.
 *
 * It imports nothing, so that the contrast test (`tests/contrast.test.ts`),
 * which runs in Node, reads the colours from here.
 */

/**
 * Icons `Icon` draws, each with the Lucide icon of the same name. Adding one
 * here without drawing it there is a type error.
 */
export const ICONS = [
  "bookmark",
  "box",
  "calendar",
  "chart-column",
  "chart-line",
  "clock",
  "cloud-sun",
  "credit-card",
  "file-text",
  "heart",
  "image",
  "link",
  "list-checks",
  "music",
  "notebook-text",
  "shopping-bag",
  "star",
  "trending-up",
  "users",
  "utensils",
  "wallet",
] as const;
export type IconName = (typeof ICONS)[number];

/** Colours an icon may have, each backed by a `--hearth-app-*` token. */
export const COLORS = ["green", "purple", "teal", "amber", "pink", "orange", "blue"] as const;
export type ColorName = (typeof COLORS)[number];
