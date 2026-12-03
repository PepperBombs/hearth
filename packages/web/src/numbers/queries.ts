/**
 * How a change to a space's numbers settles: once it is done, whether the
 * server made it or turned it down, everything read under the space's
 * `numbersKey` is read again, so that what is drawn is what is saved. Today
 * and Trends (step 10 of docs/quantified.md) read under it.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** Every key of a space's numbers starts with this. */
export const numbersKey = (spaceId: string) => ["numbers", spaceId] as const;

/** A change to a space's numbers; it counts as finished once they are read again. */
export function useNumbersChange<Input, Result = void>(spaceId: string, change: (input: Input) => Promise<Result>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => client.invalidateQueries({ queryKey: numbersKey(spaceId) }),
  });
}
