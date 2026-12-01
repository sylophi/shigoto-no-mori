import { useEffect, useState } from "react";
import { useExternalStore } from "@shigomori/ui/lib/externalStore.ts";
import { HostBandView } from "@shigomori/ui/views/hostBand/HostBandView.tsx";
import { hostAnswering, hostRestarted } from "@/lib/runtime/hostAnswering";

const RESTARTED_SHOWS_MS = 10_000;

export function HostBand() {
  const answering = useExternalStore(hostAnswering);
  const restarted = useExternalStore(hostRestarted);
  const [expired, setExpired] = useState<typeof restarted>(null);

  useEffect(() => {
    if (restarted === null) return;
    const timer = setTimeout(() => setExpired(restarted), RESTARTED_SHOWS_MS);
    return () => clearTimeout(timer);
  }, [restarted]);

  if (!answering) return <HostBandView state={{ kind: "away" }} />;
  if (restarted !== null && restarted !== expired) {
    return (
      <HostBandView state={{ kind: "restarted", reason: restarted.reason }} />
    );
  }
  return null;
}
