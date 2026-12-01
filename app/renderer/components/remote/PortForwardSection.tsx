import { usePortForwards } from "@/hooks/remote/usePortForwards";
import { PortForwardSectionView } from "@shigomori/ui/views/remote/PortForwardSectionView.tsx";

export function PortForwardSection({
  deviceId,
  canStart,
}: {
  deviceId: string;
  canStart: boolean;
}) {
  const { forwards, start, stop } = usePortForwards(deviceId);
  return (
    <PortForwardSectionView
      canStart={canStart}
      forwards={forwards}
      startPending={start.isPending}
      onStart={(remotePort, done) =>
        start.mutate({ remotePort }, { onSuccess: done })
      }
      stopPending={stop.isPending}
      onStop={(forwardId) => stop.mutate(forwardId)}
    />
  );
}
