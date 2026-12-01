const CRASH_LOOP = { windowMs: 30_000, max: 3 };

// Counted rather than timed so wall-clock jumps across restarts cannot distort
// the limit.
export const FATAL_RELAUNCH = { max: 2, stableMs: 3 * 60_000 };

export const relaunchAllowed = (relaunches: number): boolean =>
  relaunches < FATAL_RELAUNCH.max;

function decide(
  recent: readonly number[],
  now: number,
  policy: { windowMs: number; max: number },
): { allow: boolean; recent: number[] } {
  const within = recent.filter((t) => now - t < policy.windowMs);
  if (within.length >= policy.max) return { allow: false, recent: within };
  return { allow: true, recent: [...within, now] };
}

// Coalesces windows killed together (e.g. OS memory pressure) into one budget
// hit.
const GONE_TOGETHER_MS = 1_000;

// Only the app's own teardown explains a gone renderer. An exit's reason
// doesn't: an outside signal also reads as "killed" or "clean-exit".
export function rendererGone(input: {
  readonly ownTeardown: boolean;
  readonly recent: readonly number[];
  readonly now: number;
  readonly lastGiveUp?: number | undefined;
}): {
  verdict: "ignore" | "recreate" | "give-up" | "give-up-quietly";
  recent: number[];
} {
  const recent = [...input.recent];
  if (input.ownTeardown) return { verdict: "ignore", recent };
  const last = recent.at(-1);
  if (last !== undefined && input.now - last < GONE_TOGETHER_MS) {
    return { verdict: "recreate", recent };
  }
  const decided = decide(recent, input.now, CRASH_LOOP);
  if (decided.allow) return { verdict: "recreate", recent: decided.recent };
  const quietly =
    input.lastGiveUp !== undefined &&
    input.now - input.lastGiveUp < GONE_TOGETHER_MS;
  return {
    verdict: quietly ? "give-up-quietly" : "give-up",
    recent: decided.recent,
  };
}
