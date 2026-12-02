import { createContext, useContext } from "react";
import type { Session } from "@hearth/shared";

export const SESSION_QUERY_KEY = ["session"] as const;

export const SessionContext = createContext<Session | null>(null);

/** The signed-in person and their spaces. Only usable inside the shell. */
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession must be used inside <SessionGate>");
  return session;
}
