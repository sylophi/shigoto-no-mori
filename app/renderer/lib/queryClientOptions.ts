import { UNNAMED_DEVICE } from "@shigomori/ui/lib/deviceRoster.ts";
import {
  type FetchQueryOptions,
  isCancelledError,
  MutationCache,
  QueryCache,
  QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import {
  isCommandRefusedError,
  isEntityGoneError,
  isGhUnavailableError,
  isHubRateLimitedError,
  isNoDirectConnectionError,
  isNotSharingError,
  isModuleOutdatedError,
  isPeerRefusal,
} from "@shigomori/contracts/errors";
import { isOwnAppDrop } from "@shared/remote/rpcTransport";
import { notifyError } from "@/lib/toast";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { outdatedCallNote } from "@shigomori/ui/lib/outdatedCopy.ts";

const OWN_APP_DROP_WORDS =
  "The app's background process restarted before this finished. Try again.";

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: { silentError?: boolean; errorTitle?: string };
    mutationMeta: { silentError?: boolean; errorTitle?: string };
  }
}

// Retries when a shared fetch is cancelled because the last mounted observer
// unmounted.
export function throughCancel<A>(
  read: () => Promise<A>,
  rejoins = 3,
): Promise<A> {
  return read().catch((error: unknown) =>
    isCancelledError(error) && rejoins > 0
      ? throughCancel(read, rejoins - 1)
      : Promise.reject(error),
  );
}

// Remote refusals are normal permission state rendered inline, not toast
// errors.
export function gatedHostReadMeta(remote: boolean, errorTitle: string) {
  return remote ? { silentError: true } : { errorTitle };
}

export function prefetchAhead<T, Key extends QueryKey>(
  queryClient: QueryClient,
  options: FetchQueryOptions<T, Error, T, Key>,
): void {
  const shown = queryClient
    .getQueryCache()
    .find({ queryKey: options.queryKey, exact: true });
  if (shown && shown.getObserversCount() > 0) return;
  void queryClient.prefetchQuery({ ...options, meta: { silentError: true } });
}

export function createAppQueryClient(
  deviceLabelOf: (deviceId: string) => string | undefined,
): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // Local host IPC works offline. Remote and hub calls handle their own
      // reconnect.
      queries: {
        networkMode: "always",
        // Needed because networkMode "always" disables refetchOnReconnect by
        // default.
        refetchOnReconnect: true,
        // Use true, not "always", so per-query staleTime opt-outs are
        // respected.
        refetchOnWindowFocus: true,
        refetchOnMount: true,
        staleTime: 0,
        // Retry indefinitely while the local host restarts. Skip retries on
        // deterministic failures, and on the hub's rate limit, which
        // accountDevicesQueryOptions waits out instead.
        retry: (failureCount, error) =>
          isOwnAppDrop(error) ||
          (failureCount < 3 &&
            !isHubRateLimitedError(error) &&
            !isEntityGoneError(error) &&
            !isGhUnavailableError(error) &&
            !isModuleOutdatedError(error) &&
            !isPeerRefusal(error)),
      },
      mutations: { networkMode: "always" },
    },
    queryCache: new QueryCache({
      onError: (err, query) => {
        if (query.meta?.silentError) return;
        // Surfaced by status UI, page missing states, or host band rather than
        // per-query toasts.
        if (isNoDirectConnectionError(err)) return;
        if (isNotSharingError(err)) return;
        if (isModuleOutdatedError(err)) return;
        if (isEntityGoneError(err)) return;
        if (isOwnAppDrop(err)) return;
        notifyError(query.meta?.errorTitle ?? "Something went wrong", err);
      },
    }),
    mutationCache: new MutationCache({
      onError: (err, _vars, _ctx, mutation) => {
        if (isCancelledError(err)) return;
        // Must run before silentError because inline retry prompts do not
        // handle refusals or version mismatches.
        if (isCommandRefusedError(err)) {
          const label =
            err.deviceId === undefined
              ? undefined
              : deviceLabelOf(err.deviceId);
          notifyError(peerReadOnlyNote(label ?? UNNAMED_DEVICE), err);
          return;
        }
        if (isModuleOutdatedError(err)) {
          notifyError(
            mutation.meta?.errorTitle ?? "Something went wrong",
            outdatedCallNote(
              deviceLabelOf(err.older),
              deviceLabelOf(err.newer),
            ) ?? err,
          );
          return;
        }
        if (mutation.meta?.silentError) return;
        notifyError(
          mutation.meta?.errorTitle ?? "Something went wrong",
          isOwnAppDrop(err) ? OWN_APP_DROP_WORDS : err,
        );
      },
    }),
  });
}
