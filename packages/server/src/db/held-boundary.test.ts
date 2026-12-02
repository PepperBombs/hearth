/**
 * What the deleted apps left that Hearth keeps for Money and GitHub
 * Trending's return (docs/quantified.md, "Held until moved") is named in
 * two source files only: the migrations, which hold and will drop it, and
 * `groups/members.ts`, which reads it for the session and the people route
 * and deletes it with a group. Nothing else may read or write it, so this
 * test fails when another file names one of the held tables at all, in
 * code or in a comment. It goes with the tables, in migration 18.
 *
 * Left out: test files, which look at the tables directly.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELD_TABLES = /\b(app_access|app_rows|app_settings|held_apps|space_apps)\b/;
const ALLOWED = ["db/migrations.ts", "groups/members.ts"];

/** Every TypeScript file below a folder, as a path relative to SOURCE with forward slashes. */
function sourceFiles(folder = SOURCE): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.tsx?$/.test(entry.name) ? [path.relative(SOURCE, file).split(path.sep).join("/")] : [];
  });
}

const names = (file: string) => HELD_TABLES.test(readFileSync(path.join(SOURCE, file), "utf8"));

describe("the held tables", () => {
  const files = sourceFiles();
  const checked = files.filter((file) => !file.endsWith(".test.ts") && !ALLOWED.includes(file));

  it("are looked for in the whole of the server's source", () => {
    expect(files).toEqual(expect.arrayContaining(["app.ts", "main.ts", "db/people.ts", "model/chats.ts", "outbound.ts", ...ALLOWED]));
    expect(checked.length).toBeGreaterThan(20);
    for (const file of ALLOWED) expect(checked).not.toContain(file);
  });

  it("would be found: the two files that may name them do", () => {
    for (const file of ALLOWED) expect(names(file), file).toBe(true);
    for (const statement of [
      "DELETE FROM app_rows WHERE space_id = ?",
      "SELECT data FROM app_settings",
      "JOIN held_apps h ON h.space_id = m.space_id",
      "DELETE FROM space_apps WHERE space_id = ?",
      "-- an exception in app_access",
    ]) {
      expect(HELD_TABLES.test(statement), statement).toBe(true);
    }
  });

  it("are named in db/migrations.ts and groups/members.ts, and nowhere else", () => {
    expect(checked.filter(names)).toEqual([]);
  });
});
