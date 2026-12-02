import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { PreferencesPatch, Session } from "@hearth/shared";
import { patchPreferences } from "./api";
import { SESSION_QUERY_KEY } from "./session";

/**
 * Saves preferences that live with the person on the server alone, such as
 * their time zone, units and currency (docs/quantified.md, "Days, weeks and
 * units"), unlike the theme and language, which the browser also keeps
 * (`PreferencesProvider`). Rejects when the server refuses. Once the server
 * has a change, the session shows it at once and is read anew, so that a
 * reading of it that set out before cannot bring the old value back.
 */
export function useSaveMe(): (patch: PreferencesPatch) => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(
    async (patch: PreferencesPatch) => {
      await patchPreferences(patch);
      queryClient.setQueryData<Session>(SESSION_QUERY_KEY, (session) =>
        session ? { ...session, user: { ...session.user, ...patch } } : session,
      );
      void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
    },
    [queryClient],
  );
}
