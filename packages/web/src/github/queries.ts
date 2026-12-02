/**
 * What GitHub Trending reads, and how it keeps up: the person's own, read
 * again every 5 seconds while a run goes on and every minute otherwise, and
 * after every change, whether the server made it or turned it down. A look
 * (the page or the card) asks for a run once it is due, once for each time
 * it becomes due (`useRunWhenDue`).
 */
import type { Github } from "@hearth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiRequestError } from "../session/api";
import { fetchGithub, postRun } from "./api";

/** The key of the person's GitHub Trending. */
export const githubKey = (spaceId: string) => ["github", spaceId] as const;

/** A dropped connection is worth two more tries; what the server refused is not. */
function worthRetrying(failures: number, error: unknown): boolean {
  return failures < 2 && error instanceof ApiRequestError && error.code === "network";
}

export function useGithub(spaceId: string) {
  return useQuery({
    queryKey: githubKey(spaceId),
    queryFn: ({ signal }) => fetchGithub(spaceId, signal),
    refetchInterval: (query) => (query.state.data?.run.running ? 5_000 : 60_000),
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/** A change to it; it counts as finished once GitHub Trending is read again. */
export function useGithubChange<Input, Result = void>(spaceId: string, change: (input: Input) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => client.invalidateQueries({ queryKey: githubKey(spaceId) }),
  });
}

/**
 * Asks for a run when what was read says one is due: once each time it
 * becomes due, after a start it was not due after before (an hour on, or a
 * run cut off). What was read again after asking says the same until
 * something changed, so a refusal, or a request that failed, does not ask
 * again and again.
 */
export function useRunWhenDue(spaceId: string, github: Github | undefined): void {
  const client = useQueryClient();
  const due = github?.run.due === true;
  const after = github?.run.startedAt ?? "";
  useEffect(() => {
    if (!due) return;
    postRun(spaceId, false)
      .catch(() => false)
      .finally(() => void client.invalidateQueries({ queryKey: githubKey(spaceId) }));
  }, [due, after, spaceId, client]);
}
