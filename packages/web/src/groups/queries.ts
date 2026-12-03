/**
 * What the group cards in Settings read and how they change things. The
 * session says which groups a person is in and who is in each; owners also
 * read the group's people (GET /api/spaces/:spaceId/people): addresses,
 * invitations, and how many metrics the group holds. After every change
 * both are loaded again, since every screen draws from them.
 */
import type { Space } from "@hearth/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "../session/api";
import { SESSION_QUERY_KEY } from "../session/session";
import { fetchMyEntries } from "../wealth/api";
import { fetchPeople } from "./api";

/** The key of a group's people in the cache. */
export function peopleKey(spaceId: string): readonly [string, string] {
  return ["people", spaceId];
}

/** A dropped connection is worth two more tries; what the server refused is not. */
function worthRetrying(failures: number, error: unknown): boolean {
  return failures < 2 && error instanceof ApiRequestError && error.code === "network";
}

/** A group's people, as its owners see them. Only asked for while the person owns the group: it is theirs alone. */
export function usePeople(space: Space) {
  return useQuery({
    queryKey: peopleKey(space.id),
    queryFn: ({ signal }) => fetchPeople(space.id, signal),
    enabled: space.role === "owner",
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/** How many entries the person logged in a group's Wealth, which leaving may take along. Asked while `enabled`. */
export function useMyEntries(spaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["my-entries", spaceId],
    queryFn: ({ signal }) => fetchMyEntries(spaceId, signal),
    enabled,
    retry: worthRetrying,
    retryDelay: 600,
  });
}

/**
 * A change to a group, or the creation of one (`spaceId` null). Once the
 * server has answered, whether it made the change or turned it down, the
 * session and the group's people are loaded again; the change counts as
 * finished when they are, so that the screen already shows what is saved.
 */
export function useGroupChange<Input, Result = void>(spaceId: string | null, change: (input: Input) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: SESSION_QUERY_KEY }),
        spaceId === null ? null : client.invalidateQueries({ queryKey: peopleKey(spaceId) }),
      ]),
  });
}
