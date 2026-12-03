/**
 * Logging from a page, through the device's queue (`./queue.ts`): the log
 * is kept on the device first, so it is never held back for want of a
 * network, and how it ended is the mutation's answer. Then the space's
 * numbers and Wealth are read again, so that what is drawn is what is
 * saved: before the answer is given, once the server took the log or turned
 * it down; meanwhile, while it waits on the device, since a network that
 * did not answer the log may not answer that either.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDevice } from "../session/device";
import { wealthKey } from "../wealth/queries";
import { numbersKey } from "./queries";
import type { Logged, NewLog } from "./queue";

export function useLog<Input>(spaceId: string, make: (input: Input) => NewLog | Promise<NewLog>) {
  const { queue } = useDevice();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: Input): Promise<Logged> => queue.log(await make(input)),
    networkMode: "always",
    onSettled: async (logged) => {
      // Read again even when the log waits: a Spending its sheet defined on the way is on the server.
      const reading = Promise.all([client.invalidateQueries({ queryKey: numbersKey(spaceId) }), client.invalidateQueries({ queryKey: wealthKey(spaceId) })]);
      if (logged?.outcome === "waiting" || logged?.outcome === "signIn") return;
      await reading;
    },
  });
}
