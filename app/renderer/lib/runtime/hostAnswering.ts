// False from the host link dropping until a dial lands on the host that
// replaces it. Desktop only.
import type { HostRestartReason } from "@shigomori/ui/views/hostBand/HostBandView.tsx";
import type { QueryClient } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { isOwnAppDrop } from "@shared/remote/rpcTransport";
import { createExternalStore } from "@shigomori/ui/lib/externalStore.ts";

export const hostAnswering = createExternalStore(true);

export const hostRestarted = createExternalStore<{
  readonly reason: HostRestartReason;
} | null>(null);

// Said once this window's link lands on the new host, or at once when it
// still reads answering. A window whose link never landed lived through
// no restart: it opened in the gap.
export function followHostRestarts(
  restarted: Stream.Stream<HostRestartReason>,
): { readonly heard: Effect.Effect<void>; readonly landed: () => void } {
  let landedOnce = false;
  let pending: HostRestartReason | null = null;
  return {
    heard: Stream.runForEach(restarted, (reason) =>
      Effect.sync(() => {
        if (!landedOnce) return;
        if (hostAnswering.get()) hostRestarted.publish({ reason });
        else pending = reason;
      }),
    ),
    landed: () => {
      landedOnce = true;
      if (pending === null) return;
      hostRestarted.publish({ reason: pending });
      pending = null;
    },
  };
}

// A read in its retries waits out React Query's backoff otherwise, and
// one that gave up would stay failed until a focus.
export function askAgainOnHostReturn(
  queryClient: QueryClient,
  signal: AbortSignal,
): void {
  onHostReturn(() => {
    const cut = queryClient.getQueryCache().findAll({
      predicate: (query) =>
        isOwnAppDrop(query.state.error) ||
        isOwnAppDrop(query.state.fetchFailureReason),
    });
    // React Query lets a fetch still out run on rather than start another.
    for (const { queryKey } of cut) {
      const exact = { queryKey, exact: true };
      void queryClient
        .cancelQueries(exact)
        .then(() => queryClient.refetchQueries(exact));
    }
  }, signal);
}

export function onHostReturn(listener: () => void, signal: AbortSignal): void {
  let answering = hostAnswering.get();
  const stop = hostAnswering.subscribe(() => {
    const now = hostAnswering.get();
    if (now && !answering) listener();
    answering = now;
  });
  signal.addEventListener("abort", stop, { once: true });
}
