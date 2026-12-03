/**
 * "Download my numbers" (docs/quantified.md, "Pages", step 12): every entry
 * of a person's own space as one CSV file, in the shape `@hearth/shared`
 * describes (`NUMBERS_CSV_COLUMNS`). It is read through `SEEN`, as every
 * read of numbers is, a page at a time while it is sent: each page is its
 * own transaction, which the one connection never holds open between two,
 * so the server answers others while a long file goes out. A page starts
 * after the last line of the one before, by day, when it was written and
 * ID; an entry moved to another day while the file is read may be in it
 * twice, or not at all, as a list read in pages is.
 *
 * Nothing in the file is changed from what was written, but that a field
 * of words a spreadsheet would run as a formula has a "'" put before it
 * (`csvText`): every word in it is the person's own, in their own space,
 * which no one else writes in. "Delete all my numbers" is
 * `deleteAllNumbers` in ./store.ts.
 */
import { KINDS, NUMBERS_CSV_COLUMNS, type MetricKind } from "@hearth/shared";
import type { Db } from "../db/database";
import { SEEN, type Looking } from "./seen";
import { MAX_ENTRIES_READ } from "./store";

/** One line of the file as it is read: an entry, with its metric's name, kind and label. */
type CsvRow = {
  id: string;
  metricId: string;
  day: string;
  at: string | null;
  value: number;
  currency: string | null;
  tag: string | null;
  note: string | null;
  source: string;
  createdAt: string;
  updatedAt: string;
  name: string | null;
  kind: string;
  unit: string | null;
};

/** Where a page ends: its last line's day, when that entry was written, and its ID. */
type After = { day: string; createdAt: string; id: string };

/** Before every line: no day is empty. */
const FROM_THE_START: After = { day: "", createdAt: "", id: "" };

/** The next page of the person's own entries after `after`, the oldest day first, then as written. */
function readPage(db: Db, looking: Looking, after: After): CsvRow[] {
  return db
    .prepare(
      `WITH seen AS (${SEEN})
       SELECT e.id, e.metric_id AS metricId, e.day, e.at, e.value, e.currency, e.tag, e.note, e.source,
              e.created_at AS createdAt, e.updated_at AS updatedAt, x.name, x.kind, x.unit
         FROM entries e
         JOIN metrics x ON x.space_id = e.space_id AND x.id = e.metric_id
        WHERE e.space_id = @spaceId
          AND EXISTS (SELECT 1 FROM seen s WHERE s.space_id = e.space_id AND s.metric_id = e.metric_id AND s.detail = 'all')
          AND (e.day, e.created_at, e.id) > (@afterDay, @afterCreatedAt, @afterId)
        ORDER BY e.day, e.created_at, e.id
        LIMIT @limit`,
    )
    .all({
      ...looking,
      afterDay: after.day,
      afterCreatedAt: after.createdAt,
      afterId: after.id,
      limit: MAX_ENTRIES_READ,
    }) as CsvRow[];
}

/** A field that holds a comma, a double quote or a line break goes between double quotes. */
const NEEDS_QUOTES = /[",\r\n]/;

/** One field of the file (RFC 4180): as it is, or between double quotes with each one in it doubled. */
export function csvField(text: string): string {
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** What a spreadsheet takes for the start of a formula: "=", "+", "-" or "@", or a tab or a carriage return. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * A field of words the person wrote (a name, a label, a category, a note):
 * as it is, or after a "'" when a spreadsheet would run it as a formula
 * (OWASP, "CSV Injection"), so that "=1+2" or "-5 off" opened in one is
 * shown as the words it is. Numbers are written as numbers.
 */
export function csvText(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** One line of the file, ended as RFC 4180 ends it. */
export function csvLine(fields: readonly string[]): string {
  return `${fields.map(csvField).join(",")}\r\n`;
}

/** Cents or fen in their currency's own units, with two decimals, exactly: -1250 is "-12.50". */
export function moneyText(cents: number): string {
  const whole = Math.round(Math.abs(cents));
  const sign = cents < 0 && whole > 0 ? "-" : "";
  return `${sign}${Math.floor(whole / 100)}.${String(whole % 100).padStart(2, "0")}`;
}

const isMoney = (kind: string) => kind === "spending" || kind === "income" || kind === "balance";

/** The unit a kind's values are stored in, or none: "own", whose label is its metric's. */
const storedUnit = (kind: string): string => (Object.hasOwn(KINDS, kind) ? (KINDS[kind as MetricKind].stored ?? "") : "");

/** An entry's line: its fields in the order of `NUMBERS_CSV_COLUMNS`. */
function lineOf(row: CsvRow): string {
  const money = isMoney(row.kind);
  const unit = money ? (row.currency ?? "") : row.kind === "own" ? (row.unit ?? "") : storedUnit(row.kind);
  const fields: Record<(typeof NUMBERS_CSV_COLUMNS)[number], string> = {
    day: row.day,
    time: row.at ?? "",
    metric: csvText(row.name ?? ""),
    kind: row.kind,
    value: money ? moneyText(row.value) : String(row.value),
    unit: csvText(unit),
    category: csvText(row.tag ?? ""),
    note: csvText(row.note ?? ""),
    source: row.source,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    entry_id: row.id,
    metric_id: row.metricId,
  };
  return csvLine(NUMBERS_CSV_COLUMNS.map((column) => fields[column]));
}

/**
 * The file of the person's own numbers, read as it is sent: a byte order
 * mark and the line of columns first, then a page of entries each time the
 * reader wants more. A page that cannot be read ends the file with an
 * error, so that a download cut short is never taken for a whole one, and
 * is told to `logError`.
 *
 * A page is read only when the reader asks for it (a high-water mark of
 * 0), never ahead: so a page fails while it is asked for, and the server's
 * writer (@hono/node-server) learns it from that read and cuts the
 * connection off. A page read ahead that failed would be learned first as
 * the end of the stream, and the answer ended there, as if whole, with a
 * line "Error: \u2026" after the last entry.
 */
export function numbersCsv(db: Db, looking: Looking, logError: (error: unknown) => void): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let after = FROM_THE_START;
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controller.enqueue(encoder.encode(`\uFEFF${csvLine(NUMBERS_CSV_COLUMNS)}`));
      },
      pull(controller) {
        let rows: CsvRow[];
        try {
          rows = db.transaction(() => readPage(db, looking, after)).deferred();
        } catch (error) {
          logError(error);
          controller.error(error);
          return;
        }
        const last = rows.at(-1);
        if (last) {
          controller.enqueue(encoder.encode(rows.map(lineOf).join("")));
          after = { day: last.day, createdAt: last.createdAt, id: last.id };
        }
        if (rows.length < MAX_ENTRIES_READ) controller.close();
      },
    },
    { highWaterMark: 0 },
  );
}
