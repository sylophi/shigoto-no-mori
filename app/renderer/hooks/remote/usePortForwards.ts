import { capitalized } from "@shigomori/contracts/words";
import { useRemoteDeviceLabel } from "@/hooks/remote/useDevices";
import { refreshQueries } from "@/lib/askAgain";
import { type QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import {
  errorMessageOf,
  isChannelRefusedError,
  isCommandRefusedError,
  isRemoteCallError,
} from "@shigomori/contracts/errors";
import {
  portForwardContract,
  type PortForwardSummary,
  type PortForwardWorktree,
} from "@shigomori/contracts/modules/portForward";
import { queryKeys } from "@/lib/queryKeys";
import { notifyError } from "@/lib/toast";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { useHasLocalHost } from "@/lib/localHost";
import { onHostReturn } from "@/lib/runtime/hostAnswering";
import { type RendererApi, useApi } from "@/lib/runtime/pageApi";

export function useCanForwardPorts(): boolean {
  return useHasLocalHost();
}

// Subscribed once at boot so multiple peer surfaces do not multiply
// invalidations. Mutations rely on this push.
export function watchPortForwards(
  api: RendererApi,
  queryClient: QueryClient,
  signal: AbortSignal,
): void {
  const refresh = () =>
    refreshQueries(queryClient, { queryKey: queryKeys.portForwards() });
  api.listen(api.pushes(portForwardContract, "changed"), refresh);
  onHostReturn(refresh, signal);
}

type PortForwardList = { readonly forwards: readonly PortForwardSummary[] };

function usePortForwardList<T = PortForwardList>(
  select?: (list: PortForwardList) => T,
) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.portForwards(),
    queryFn: ({ signal }) => api.run(api.portForward.list(), { signal }),
    select,
    // Web clients have no local TCP listener host.
    enabled: api.isElectron,
    meta: { silentError: true },
  });
}

export function describeForwardError(
  error: unknown,
  ports: { remotePort: number; localPort?: number },
  deviceLabel: string,
): string {
  if (isCommandRefusedError(error)) {
    return peerReadOnlyNote(deviceLabel);
  }
  const code = isRemoteCallError(error) ? error.code : undefined;
  if (code === "EADDRINUSE") {
    return `localhost:${ports.localPort ?? ports.remotePort} is already taken on this machine. Pick another local port.`;
  }
  if (code === "EACCES") {
    return `localhost:${ports.localPort ?? ports.remotePort} needs elevated privileges here. Pick a port above 1024.`;
  }
  if (isChannelRefusedError(error) && error.reason === "too-many-conns") {
    return `${capitalized(deviceLabel)} already has as many forwarded connections open as it allows.`;
  }
  return errorMessageOf(error);
}

export function usePortForwardStop() {
  const api = useApi();
  return useMutation({
    mutationFn: (forwardId: string) =>
      api.run(api.portForward.stop({ forwardId })),
    meta: { errorTitle: "Couldn't stop forwarding" },
  });
}

export function usePortForwards(deviceId: string) {
  const api = useApi();
  const deviceLabel = useRemoteDeviceLabel(deviceId);
  const { data } = usePortForwardList();
  const start = useMutation({
    mutationFn: (input: { remotePort: number; localPort?: number }) =>
      api.run(api.portForward.start({ deviceId, ...input })),
    // Command refusals are toasted centrally in queryClientOptions.
    onError: (err, input) => {
      if (!isCommandRefusedError(err)) {
        notifyError(
          "Couldn't forward the port",
          describeForwardError(err, input, deviceLabel),
        );
      }
    },
    meta: { silentError: true },
  });
  const stop = usePortForwardStop();
  return {
    forwards: (data?.forwards ?? []).filter(
      (forward) => forward.deviceId === deviceId,
    ),
    start,
    stop,
  };
}

export function usePortForwardCount(): number {
  return usePortForwardList((list) => list.forwards.length).data ?? 0;
}

export function useAllPortForwards(): readonly PortForwardSummary[] {
  return usePortForwardList().data?.forwards ?? NO_FORWARDS;
}

const NO_FORWARDS: readonly PortForwardSummary[] = [];

export function useWorktreeForwardTip(
  deviceId: string,
  worktree: { projectId: string; id: string },
): string | undefined {
  const { data } = usePortForwardList((list) => {
    const pairs = list.forwards
      .filter(
        (forward) =>
          forward.deviceId === deviceId &&
          forward.worktree?.projectId === worktree.projectId &&
          forward.worktree.worktreeId === worktree.id,
      )
      .map(
        (forward) => `${forward.remotePort} to localhost:${forward.localPort}`,
      );
    return pairs.length > 0 ? `Forwarding ${pairs.join(", ")}` : undefined;
  });
  return data;
}

export function usePortForwardControl(
  deviceId: string,
  remotePort: number,
  worktree: PortForwardWorktree,
) {
  const api = useApi();
  const deviceLabel = useRemoteDeviceLabel(deviceId);
  const { data } = usePortForwardList();
  const forward = data?.forwards.find(
    (entry) => entry.deviceId === deviceId && entry.remotePort === remotePort,
  );
  const apply = useMutation({
    mutationFn: async (
      target: { on: false } | { on: true; localPort: number },
    ) => {
      if (target.on) {
        await api.run(
          api.portForward.start({
            deviceId,
            remotePort,
            localPort: target.localPort,
            worktree,
          }),
        );
      } else if (forward !== undefined) {
        await api.run(api.portForward.stop({ forwardId: forward.forwardId }));
      }
    },
    meta: { silentError: true },
  });
  const failed = apply.error;
  return {
    forward,
    apply: apply.mutate,
    isPending: apply.isPending,
    error:
      failed === null
        ? null
        : describeForwardError(
            failed,
            {
              remotePort,
              localPort: apply.variables?.on
                ? apply.variables.localPort
                : undefined,
            },
            deviceLabel,
          ),
    clearError: apply.reset,
  };
}
