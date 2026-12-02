/**
 * Time as the server reads it where it waits: given, so that tests need not
 * wait (src/test-clock.ts).
 */

/** Milliseconds and timers, as the pace of requests and the time limits read them. */
export type Clock = {
  /** Milliseconds from a fixed moment, never going back. Only differences are used. */
  now(): number;
  /** Calls `then` once `ms` milliseconds have passed. The function it returns cancels that. */
  after(ms: number, then: () => void): () => void;
};

/** The process's own clock: monotonic, so that setting the system's time neither stretches nor skips a wait. */
export const processClock: Clock = {
  now: () => performance.now(),
  after(ms, then) {
    const timer = setTimeout(then, ms);
    return () => clearTimeout(timer);
  },
};
