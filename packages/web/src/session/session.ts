import { createContext, useContext } from "react";
import type { Session } from "@hearth/shared";

export const SESSION_QUERY_KEY = ["session"] as const;

export const SessionContext = createContext<Session | null>(null);

/**
 * Whether the session drawn is the copy this device kept, not one the
 * server answered: Hearth was started with no network
 * (docs/quantified.md, "Offline, a cold start, and signing in").
 */
export const SessionKeptContext = createContext(false);

/** The signed-in person and their spaces. Only usable inside the shell. */
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession must be used inside <SessionGate>");
  return session;
}

/** Whether the session is the device's copy, drawn while the server has not answered. */
export function useSessionKept(): boolean {
  return useContext(SessionKeptContext);
}
