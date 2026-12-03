import type { Locale, Units, User } from "@hearth/shared";
import type { Db } from "./db/database";
import {
  createUserWithPersonalSpace,
  deleteInvitation,
  findUserByEmail,
  hasInvitation,
  joinInvitedSpaces,
} from "./db/people";
import { normaliseEmail } from "./email";

/** The languages of an `Accept-Language` header, the one the browser prefers first, each as a lower-case tag. */
function rankedLanguages(header: string | null | undefined): { tag: string; language: string }[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
      const quality = q ? Number(q.slice(2)) : 1;
      const lower = tag.trim().toLowerCase();
      return {
        tag: lower,
        language: lower.split("-")[0] ?? "",
        quality: Number.isFinite(quality) ? quality : 0,
        index,
      };
    })
    .filter((entry) => entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
}

/**
 * The interface language for a new person: Chinese if their browser ranks
 * Chinese above English, otherwise English.
 */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale {
  const first = rankedLanguages(header).find((entry) => entry.language === "zh" || entry.language === "en");
  return first?.language === "zh" ? "zh" : "en";
}

/**
 * The units for a new person (docs/quantified.md, "Days, weeks and units"):
 * US units, pounds and miles, if the language their browser prefers is
 * American English, otherwise metric. They can change it.
 */
export function unitsFromAcceptLanguage(header: string | null | undefined): Units {
  return rankedLanguages(header)[0]?.tag === "en-us" ? "us" : "metric";
}

/**
 * Finds the user for a verified email address, creating them on first sight
 * if they are the owner or hold an invitation. Returns null for everyone
 * else: they are signed in, but not a member of this server. An address
 * Hearth does not accept (see normaliseEmail) is nobody's.
 *
 * Someone created here also joins every group they were invited to while
 * they were not on the server yet (`space_invitations`), in the same
 * transaction, with the role each invitation names.
 */
export function resolveMember(
  db: Db,
  input: { email: string; ownerEmail: string; acceptLanguage?: string | null },
): User | null {
  const email = normaliseEmail(input.email);
  if (!email) return null;
  // The usual case, and a plain read: no write lock is taken.
  const known = findUserByEmail(db, email);
  if (known) return known;

  return db
    .transaction((): User | null => {
      const existing = findUserByEmail(db, email);
      if (existing) return existing;

      const isOwner = email === normaliseEmail(input.ownerEmail);
      if (!isOwner && !hasInvitation(db, email)) return null;

      const user = createUserWithPersonalSpace(db, {
        email,
        locale: localeFromAcceptLanguage(input.acceptLanguage),
        units: unitsFromAcceptLanguage(input.acceptLanguage),
      });
      joinInvitedSpaces(db, user);
      deleteInvitation(db, email);
      return user;
    })
    .immediate();
}
