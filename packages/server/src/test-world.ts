/**
 * A small world for the server's tests: four people, their personal spaces
 * and one group. Sample data only. Not part of the running server.
 */
import type { Db } from "./db/database";
import { createUserWithPersonalSpace } from "./db/people";
import { OWNER_EMAIL, testDatabase } from "./testing";

export const NOW = "2026-01-01T00:00:00.000Z";

export const SAM = OWNER_EMAIL;
export const LIN = "lin@example.com";
export const KIM = "kim@example.com";
export const NOA = "noa@example.com";

/**
 * Sam owns the server and the group "family". Lin and Kim are plain members
 * of it, Lin the earlier. Noa is on the server but not in the family.
 */
export function family(db: Db = testDatabase()) {
  const sam = createUserWithPersonalSpace(db, { email: SAM, locale: "en" });
  const lin = createUserWithPersonalSpace(db, { email: LIN, locale: "zh" });
  const kim = createUserWithPersonalSpace(db, { email: KIM, locale: "en" });
  const noa = createUserWithPersonalSpace(db, { email: NOA, locale: "en" });
  const personal = (userId: string) =>
    (
      db
        .prepare("SELECT id FROM spaces WHERE created_by = ? AND kind = 'personal'")
        .get(userId) as { id: string }
    ).id;
  db.prepare(
    "INSERT INTO spaces (id, kind, name, created_by, created_at) VALUES ('family', 'group', 'Family', ?, ?)",
  ).run(sam.id, "2026-01-02T00:00:00.000Z");
  const join = db.prepare("INSERT INTO space_members (space_id, user_id, role, created_at) VALUES ('family', ?, ?, ?)");
  join.run(sam.id, "owner", "2026-01-02T00:00:00.000Z");
  join.run(lin.id, "member", "2026-01-03T00:00:00.000Z");
  join.run(kim.id, "member", "2026-01-04T00:00:00.000Z");
  return {
    db,
    sam,
    lin,
    kim,
    noa,
    family: "family",
    samsSpace: personal(sam.id),
    linsSpace: personal(lin.id),
    kimsSpace: personal(kim.id),
    noasSpace: personal(noa.id),
  };
}
