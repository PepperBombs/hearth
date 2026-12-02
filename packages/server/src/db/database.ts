import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { APPS_DELETED, MIGRATIONS, type Migration } from "./migrations";

export type Db = Database.Database;

/**
 * Opens the SQLite file (creating its folder), or an in-memory database for
 * ":memory:".
 *
 * The file holds everyone's data. A folder and a file created here are
 * readable by the account that runs the server and by nobody else, whatever
 * the process's umask. SQLite gives the write-ahead log and its index the
 * same permissions as the database file.
 *
 * What is deleted is overwritten with zeros rather than left in free pages
 * (`secure_delete`), from before the first migration on: a deleted row leaves
 * nothing to read in the file (docs/quantified.md, "What goes").
 */
export function openDatabase(path: string): Db {
  const inMemory = path === ":memory:";
  const isNew = !inMemory && !existsSync(path);
  if (!inMemory) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path);
  // Before the first pragma: switching to WAL creates the log files.
  if (isNew) chmodSync(path, 0o600);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("secure_delete = ON");
  return db;
}

/**
 * Applies every migration that has not run yet, each in its own transaction,
 * and returns the ones it applied. Refuses a database that a newer build has
 * already changed, so an older build cannot run against a schema it does not know.
 */
export function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): Migration[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      id         INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    ) STRICT;
  `);

  const ordered = [...migrations].sort((a, b) => a.id - b.id);
  ordered.forEach((migration, index) => {
    const previous = ordered[index - 1];
    if (!Number.isInteger(migration.id) || migration.id < 1 || previous?.id === migration.id) {
      throw new Error(`Migration IDs must be unique positive integers; found ${migration.id}.`);
    }
  });

  const applied = db.prepare("SELECT id, name FROM migrations ORDER BY id").all() as {
    id: number;
    name: string;
  }[];
  const known = new Map(ordered.map((migration) => [migration.id, migration]));
  for (const row of applied) {
    const migration = known.get(row.id);
    if (!migration) {
      throw new Error(
        `The database has migration ${row.id} (${row.name}), which this build does not know. It was probably written by a newer build.`,
      );
    }
    if (migration.name !== row.name) {
      throw new Error(
        `Migration ${row.id} is recorded as "${row.name}" but this build calls it "${migration.name}".`,
      );
    }
  }

  const done = new Set(applied.map((row) => row.id));
  const record = db.prepare("INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)");
  const ran: Migration[] = [];
  for (const migration of ordered) {
    if (done.has(migration.id)) continue;
    db.transaction(() => {
      db.exec(migration.sql);
      record.run(migration.id, migration.name, new Date().toISOString());
    })();
    ran.push(migration);
  }
  return ran;
}

/**
 * What a server does once `migrate` has applied something, before it
 * listens, so that what the migrations deleted stays nowhere in the file
 * (docs/quantified.md, "What goes"):
 *
 * - When it has just applied migration 11, which deletes the apps' data, it
 *   writes the file anew from what is live (`VACUUM`, outside any
 *   transaction): `secure_delete` overwrites what is deleted while it is
 *   on, but what moved inside the file before (a row's old place after a
 *   page split, a page freed then) keeps its bytes. It needs free disk of up
 *   to twice the database's size. Returns true when it did.
 * - Then a checkpoint moves the overwritten pages out of the write-ahead log
 *   into the file and empties the log, which would otherwise hold them until
 *   the next checkpoint.
 */
export function afterMigrating(db: Db, applied: readonly Migration[]): boolean {
  if (applied.length === 0) return false;
  const rewritten = applied.some((migration) => migration.id === APPS_DELETED);
  if (rewritten) db.exec("VACUUM");
  db.pragma("wal_checkpoint(TRUNCATE)");
  return rewritten;
}
