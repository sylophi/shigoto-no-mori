// Tells each connected host this window is looking at it, so the host
// keeps its background sweep ticking, renewed within the lease it hands
// back while this window stays focused.
import {
  isModuleOutdatedError,
  isPeerRefusal,
} from "@shigomori/contracts/errors";
import { documentFocused, onWindowFocus } from "@/lib/focus";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { remoteDevicesAtom } from "./devices";
import type { PeerFollower } from "./remoteDeviceSync";

type Deps = {
  sweep: (deviceId: string, renewal: boolean) => Promise<{ leaseMs: number }>;
  // One that dropped is asked again by its landing, not by a retry.
  connected: (deviceId: string) => boolean;
};

// A failed ask is asked again at the next renewal. A refusal (commands or
// sharing off on the peer) waits for the next focus or landing.
function makeSweepRenewals(deps: Deps, attendedAtStart: boolean) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  // The answer to a superseded ask schedules nothing.
  const latest = new Map<string, number>();
  let asked = 0;
  let attended = attendedAtStart;
  // Half the host's lease, once an answer says it.
  let renewMs = 60_000;

  const cancel = (deviceId: string): void => {
    clearTimeout(timers.get(deviceId));
    timers.delete(deviceId);
  };

  const ask = (deviceId: string, renewal = false): void => {
    cancel(deviceId);
    asked += 1;
    const id = asked;
    latest.set(deviceId, id);
    const later = (next: boolean) => {
      cancel(deviceId);
      timers.set(
        deviceId,
        setTimeout(() => ask(deviceId, next), renewMs),
      );
    };
    deps.sweep(deviceId, renewal).then(
      ({ leaseMs }) => {
        if (latest.get(deviceId) !== id) return;
        renewMs = leaseMs / 2;
        if (attended) later(true);
      },
      (error: unknown) => {
        if (latest.get(deviceId) !== id) return;
        if (
          !attended ||
          !deps.connected(deviceId) ||
          isPeerRefusal(error) ||
          isModuleOutdatedError(error)
        ) {
          return;
        }
        later(renewal);
      },
    );
  };

  const stop = (): void => {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    latest.clear();
  };

  return {
    attend: (next: boolean, connectedDevices: readonly string[]): void => {
      if (next === attended) return;
      attended = next;
      if (!attended) return stop();
      for (const deviceId of connectedDevices) ask(deviceId);
    },
    landed: (deviceId: string): void => {
      if (attended) ask(deviceId);
    },
    stop,
  };
}

export function startRemoteSweepRequests(
  api: RendererApi,
  registry: AtomRegistry.AtomRegistry,
  signal: AbortSignal,
): PeerFollower {
  const connectedDevices = () =>
    registry
      .get(remoteDevicesAtom)
      .filter((device) => device.status.phase === "connected")
      .map((device) => device.deviceId);
  const renewals = makeSweepRenewals(
    {
      sweep: (deviceId, renewal) => {
        const peer = api.peerApi(deviceId);
        return peer.run(peer.git.sweep({ renewal }));
      },
      connected: (deviceId) => connectedDevices().includes(deviceId),
    },
    documentFocused(),
  );
  const unfocus = onWindowFocus((focused) =>
    renewals.attend(focused, connectedDevices()),
  );
  signal.addEventListener(
    "abort",
    () => {
      unfocus();
      renewals.stop();
    },
    { once: true },
  );
  return {
    sessionLanded: renewals.landed,
    accountLeft: renewals.stop,
  };
}
