import { randomBytes } from "node:crypto";

// 32 characters, so each random byte maps to one character with no bias.
// Lower-case letters and digits only: safe in URLs, file names and shell commands.
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const LENGTH = 24; // 120 bits

/** A random, URL-safe identifier. */
export function newId(): string {
  let id = "";
  for (const byte of randomBytes(LENGTH)) id += ALPHABET[byte & 31];
  return id;
}

/**
 * A short identifier for a row that is unique within its space: the prefix
 * and ten random characters (50 bits), such as "k-3f9x2q7ab4", short enough
 * for the model's prompt to name a metric by. The caller tries again when
 * one is taken in that space, which is rare.
 */
export function shortId(prefix: "k-" | "e-" | "r-"): string {
  let id = prefix;
  for (const byte of randomBytes(10)) id += ALPHABET[byte & 31];
  return id;
}
