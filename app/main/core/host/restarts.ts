export const CRASH_WINDOW_MS = 60_000;
const CRASHES_ALLOWED = 3;

export function restartLedger() {
  let crashes: number[] = [];
  return {
    exited(
      now: number,
    ):
      | { readonly kind: "restart" }
      | { readonly kind: "give-up"; readonly crashes: number } {
      crashes = [...crashes.filter((at) => at >= now - CRASH_WINDOW_MS), now];
      if (crashes.length > CRASHES_ALLOWED) {
        return { kind: "give-up", crashes: crashes.length };
      }
      return { kind: "restart" };
    },
    retried(): void {
      crashes = [];
    },
  };
}
