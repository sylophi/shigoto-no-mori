import { useAtomValue } from "@effect/atom-react";
import type { HubStatus, TunnelState } from "@shigomori/contracts/modules/hub";
import * as Atom from "effect/reactivity/Atom";
import { hubStatusAtom } from "@/lib/remote/remoteDeviceSync";

export function useHubStatus(): HubStatus | null {
  return useAtomValue(hubStatusAtom);
}

export function useHubStatusKnown(): boolean {
  return useAtomValue(hubStatusAtom, (status) => status !== null);
}

// A selector, so roster and socket transitions leave readers alone.
// Undefined on a platform with no host half (the web bridge runs no
// cloudflared).
export function useTunnelState(): TunnelState | undefined {
  return useAtomValue(hubStatusAtom, (status) => status?.tunnel);
}

// Every snapshot is a fresh object, so equality on the read fields keeps
// roster and presence traffic from re-rendering the readers.
type HubBlock = Extract<HubStatus["socket"], { phase: "blocked" }>;

const hubBlockAtom = Atom.readable((get): HubBlock | null => {
  const socket = get(hubStatusAtom)?.socket;
  return socket?.phase === "blocked" ? socket : null;
}).pipe(
  Atom.withEquality(
    (last: HubBlock | null, next: HubBlock | null) =>
      last === next ||
      (last !== null &&
        next !== null &&
        last.reason === next.reason &&
        last.message === next.message),
  ),
);

export function useHubBlock(): HubBlock | null {
  return useAtomValue(hubBlockAtom);
}
