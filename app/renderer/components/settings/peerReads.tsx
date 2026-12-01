import {
  errorMessageOf,
  isCommandRefusedError,
} from "@shigomori/contracts/errors";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useScopedDeviceLabel } from "@/hooks/remote/useHostScope";
import { PeerReadErrorView } from "@shigomori/ui/views/settings/PeerReadErrorView.tsx";

// A peer's answer needs no focus refetch: the mutations seed the cache from
// their replies and a landed session re-asks.
export function peerStaleTime(remote: boolean): number {
  return remote ? Number.POSITIVE_INFINITY : 0;
}

// A refusal is the read-only state the page already explains. Locally the toast
// carries the error.
export function PeerReadError({
  error,
  what,
  heading,
}: {
  error: unknown;
  what: string;
  heading?: string;
}) {
  const { remote } = useHostScope();
  const device = useScopedDeviceLabel();
  if (!remote || !error || isCommandRefusedError(error)) return null;
  return (
    <PeerReadErrorView
      what={what}
      device={device}
      message={errorMessageOf(error)}
      heading={heading}
    />
  );
}
