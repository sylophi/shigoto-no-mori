import { useSetSharing, useSharing } from "@/hooks/account/useSharing";
import { ShareDataToggleView } from "@shigomori/ui/views/remote/ShareDataToggleView.tsx";

export function ShareDataToggle() {
  const { data: on, isError } = useSharing();
  const setSharing = useSetSharing();
  return (
    <ShareDataToggleView
      on={on}
      disabled={(on === undefined && !isError) || setSharing.isPending}
      onChange={(next) => setSharing.mutate(next)}
    />
  );
}
