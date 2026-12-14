import { useAtomValue } from "@effect/atom-react";
import { capitalized } from "@shigomori/contracts/words";
import { useRemoteDeviceLabel } from "@/hooks/remote/useDevices";
import { useMutation } from "@tanstack/react-query";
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { notifyError } from "@/lib/toast";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { Api } from "@/lib/runtime/Api";
import { clientAtoms, noView } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { useView } from "@/lib/runtime/viewHooks";

const forwardsAtom = clientAtoms.atom(
  Stream.unwrap(
    Effect.map(Api, (api) => api.view(portForwardContract, "watch", undefined)),
  ).pipe(Stream.retry(Schedule.spaced("1 second"))),
);

const NO_FORWARDS: readonly PortForwardSummary[] = [];

export function useAllPortForwards(): readonly PortForwardSummary[] {
  // Web clients have no local TCP listener host.
  const { data } = useView(useApi().isElectron ? forwardsAtom : null);
  return data?.forwards ?? NO_FORWARDS;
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
  const forwards = useAllPortForwards();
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
    forwards: forwards.filter((forward) => forward.deviceId === deviceId),
    start,
    stop,
  };
}

export function usePortForwardCount(): number {
  return useAllPortForwards().length;
}

export function useWorktreeForwardTip(
  deviceId: string,
  worktree: { projectId: string; id: string },
  enabled = true,
): string | undefined {
  const { isElectron } = useApi();
  const active = enabled && isElectron;
  return useAtomValue(active ? forwardsAtom : noView, (result) => {
    if (!active || !AsyncResult.isSuccess(result)) return undefined;
    const pairs = result.value.forwards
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
}

export function usePortForwardControl(
  deviceId: string,
  remotePort: number,
  worktree: PortForwardWorktree,
) {
  const api = useApi();
  const deviceLabel = useRemoteDeviceLabel(deviceId);
  const forward = useAllPortForwards().find(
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
