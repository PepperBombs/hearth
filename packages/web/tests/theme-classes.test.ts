/**
 * The theme (`src/styles/index.css`) clears Tailwind's own text sizes,
 * breakpoints, radii and shadows and names its own. A class that names one
 * of Tailwind's the theme does not define, such as `text-2xl` or `sm:`,
 * builds nothing, without a word from the build: a total meant to stand out
 * is drawn at the size of the text around it, a layout meant for wider
 * screens is the phone's everywhere. This finds every such class in the app's
 * own source.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../src");

// Read from disk: the test runner replaces imported CSS with an empty module.
const css = readFileSync(join(SRC, "styles/index.css"), "utf8");
const theme = [...css.matchAll(/@theme[^{]*\{([^}]*)\}/g)].map((block) => block[1] ?? "").join("\n");

/** The names the theme gives in a namespace: `xs` of `--text-xs: 12px`, not `xs--line-height`. */
function defined(namespace: string): Set<string> {
  const names = [...theme.matchAll(new RegExp(`--${namespace}-([\\w-]+):`, "g"))].map((match) => match[1] ?? "");
  return new Set(names.filter((name) => !name.includes("--")));
}

/** Tailwind's own names of sizes, which the theme may or may not define. */
const SIZE = String.raw`(\d*xs|sm|base|md|lg|\d*xl)`;

const CHECKS = [
  { what: "text size", names: defined("text"), pattern: new RegExp(String.raw`(?<![\w-])text-${SIZE}(?![\w-])`, "g") },
  { what: "radius", names: defined("radius"), pattern: new RegExp(String.raw`(?<![\w-])rounded(?:-(?:[trblse]|[tb][lr]|[se][se]))?-${SIZE}(?![\w-])`, "g") },
  { what: "shadow", names: defined("shadow"), pattern: new RegExp(String.raw`(?<![\w-])shadow-${SIZE}(?![\w-])`, "g") },
  // A variant, `sm:` or `max-lg:`, is followed by its class at once; `@sm:` asks a container, whose sizes the theme keeps.
  { what: "breakpoint", names: defined("breakpoint"), pattern: new RegExp(String.raw`(?<![\w@-])(?:max-)?${SIZE}:(?=[\w@![-])`, "g") },
];

/** The app's own source files, its tests left out. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Each class of the source that names what the theme does not define, as "file:line: class (what)". */
function undefinedClasses(files: readonly string[]): string[] {
  const found: string[] = [];
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      for (const { what, names, pattern } of CHECKS) {
        for (const match of line.matchAll(pattern)) {
          if (!names.has(match[1] ?? "")) found.push(`${relative(SRC, file)}:${index + 1}: ${match[0]} (${what})`);
        }
      }
    });
  }
  return found;
}

describe("the theme's classes", () => {
  it("reads the names the theme defines", () => {
    // What the rest of this test measures against: if the theme's file changes shape, this says so first.
    expect([...defined("text")].sort()).toEqual(["2xs", "base", "lg", "md", "sm", "xl", "xs"]);
    expect([...defined("breakpoint")]).toEqual(["md"]);
    expect(defined("radius").has("ctl")).toBe(true);
    expect(defined("shadow").has("card")).toBe(true);
    expect(sources(SRC).length).toBeGreaterThan(50);
  });

  it("finds a class the theme does not define, and passes those it does", () => {
    const sample = [
      `<p className="num text-2xl font-semibold" />`,
      `<div className="grid grid-cols-2 sm:grid-cols-5 max-sm:grid-cols-1" />`,
      `<div className="rounded-lg shadow-md" />`,
      `<p className="text-xl text-fg-2 max-md:text-lg md:block @min-[640px]/main:grid-cols-2 @sm:flex rounded-ctl shadow-card" />`,
      `const SIZES = { sm: "h-7", md: "h-9" };`,
    ];
    const found = sample.flatMap((line) =>
      CHECKS.flatMap(({ names, pattern }) => [...line.matchAll(pattern)].filter((match) => !names.has(match[1] ?? "")).map((match) => match[0])),
    );
    expect(found).toEqual(["text-2xl", "sm:", "max-sm:", "rounded-lg", "shadow-md"]);
  });

  it("finds none in the app", () => {
    expect(undefinedClasses(sources(SRC))).toEqual([]);
  });
});
