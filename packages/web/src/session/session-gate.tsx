import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { ErrorScreen, LoadingScreen, NotMemberScreen } from "../pages/gate-screens";
import { ApiRequestError, failureCode, fetchSession } from "./api";
import { useDevice, useKeptCopy } from "./device";
import { usePreferences } from "./preferences";
import { SESSION_QUERY_KEY, SessionContext, SessionKeptContext } from "./session";

/** How often the session is asked for again while Hearth is drawn from the device's copy. */
export const RECHECK_MS = 30_000;

/** How long a first answer may take before Hearth starts from the device's copy, as on a network that drops what it sends. */
export const COPY_WAIT_MS = 4000;

/** Server errors and dropped connections are worth another go, while the device is online; "you may not" is not. */
function worthRetrying(failures: number, error: unknown): boolean {
  if (failures >= 2) return false;
  if (!(error instanceof ApiRequestError)) return false;
  if (error.code === "network" && navigator.onLine === false) return false;
  return error.code === "network" || error.status >= 500;
}

/**
 * Loads GET /api/session once and provides it to everything inside.
 * Until it has loaded, shows a loading, "not a member yet" or error screen instead.
 *
 * When no answer comes, or none within `COPY_WAIT_MS`, and this device kept
 * a copy of the last session (`./device.tsx`), Hearth starts from that copy,
 * marked as such (`useSessionKept`), and stays on it, asking again now and
 * then, until the server answers: a later answer of another kind, such as
 * an ended sign-in, is the queue's to say, but one that whoever is signed
 * in is no member ends the copy, which is then someone else's. Entries are
 * sent only once the server has answered.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const { adopt } = usePreferences();
  const device = useDevice();
  const client = useQueryClient();
  const kept = useKeptCopy();
  const query = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: ({ signal }) => fetchSession(signal),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: worthRetrying,
    retryDelay: 600,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Asked with no network too, so that a start offline fails at once and draws the device's copy.
    networkMode: "always",
  });
  const live = query.data;
  // A first answer that is long in coming is taken for none, as a request a network drops never ends.
  const [slow, setSlow] = useState(false);
  const pending = query.isPending;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), COPY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  const noAnswer = live === undefined && ((query.isError && failureCode(query.error) === "network") || (pending && slow));
  // Once drawn from the copy, Hearth stays on it until the server answers the session.
  const [onCopy, setOnCopy] = useState(false);
  const copy = live === undefined && kept && (onCopy || noAnswer) ? kept : null;
  if (copy !== null && !onCopy) setOnCopy(true);
  // An answer that whoever is signed in is no member says the copy is someone else's: Hearth leaves it.
  if (onCopy && live === undefined && query.isError && failureCode(query.error) === "not_a_member") setOnCopy(false);
  const session = live ?? copy?.session ?? null;

  useEffect(() => {
    void device.readCopy();
  }, [device]);

  // The server's stored theme and language win over what this browser remembered.
  const theme = live?.user.theme;
  const locale = live?.user.locale;
  useEffect(() => {
    if (theme && locale) adopt({ theme, locale });
  }, [theme, locale, adopt]);

  // The queue sends a person's entries only under their own session, once the server has answered it.
  const userId = session?.user.id ?? null;
  const answered = live !== undefined;
  useEffect(() => {
    if (userId !== null) void device.queue.show(userId, answered);
  }, [device, userId, answered]);

  // What a start offline draws: the last session the server answered.
  useEffect(() => {
    if (live) void device.keepSession(live);
  }, [device, live]);

  // Drawn from the copy, the session is asked for again now and then, and when the device is back online or shown;
  // a request still waiting, as one a network dropped, which may never end, is given up for the new one.
  const drawnFromCopy = copy !== null;
  useEffect(() => {
    if (!drawnFromCopy) return;
    const again = () =>
      void client.cancelQueries({ queryKey: SESSION_QUERY_KEY }).then(() => client.refetchQueries({ queryKey: SESSION_QUERY_KEY }));
    const onVisible = () => {
      if (document.visibilityState === "visible") again();
    };
    const timer = setInterval(again, RECHECK_MS);
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [drawnFromCopy, client]);

  // Once the server answers after a start offline, everything drawn without it is read anew.
  useEffect(() => {
    if (!answered || !onCopy) return;
    setOnCopy(false);
    void client.invalidateQueries({ predicate: (cached) => cached.queryKey[0] !== SESSION_QUERY_KEY[0] });
  }, [answered, onCopy, client]);

  if (session) {
    return (
      <SessionKeptContext value={!answered}>
        <SessionContext value={session}>{children}</SessionContext>
      </SessionKeptContext>
    );
  }
  // No answer yet, or none, and the copy not read yet: it may be what is drawn.
  if (pending || (noAnswer && kept === undefined)) return <LoadingScreen />;

  const retry = () => void query.refetch();
  const code = failureCode(query.error);
  if (code === "not_a_member") return <NotMemberScreen onRetry={retry} retrying={query.isFetching} />;
  return <ErrorScreen code={code} onRetry={retry} retrying={query.isFetching} />;
}
