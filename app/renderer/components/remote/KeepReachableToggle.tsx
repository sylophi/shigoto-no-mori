import { clientSetting } from "@shigomori/contracts/schemas/config";
import { useClientConfigValue } from "@/hooks/config/useClientConfig";
import { useClientConfigPatch } from "@/hooks/config/useClientConfigPatch";
import { KeepReachableToggleView } from "@shigomori/ui/views/remote/KeepReachableToggleView.tsx";

export function KeepReachableToggle() {
  const on = useClientConfigValue((config) =>
    clientSetting(config ?? {}, "keepReachable"),
  );
  // Takes effect at once rather than on Save: the main-side write handler
  // registers or clears the OS login item as the value changes.
  const update = useClientConfigPatch(
    (next: boolean) => ({ keepReachable: next }),
    "Couldn't update device reachability",
  );
  return (
    <KeepReachableToggleView
      on={on}
      pending={update.isPending}
      onChange={(next) => update.mutate(next)}
    />
  );
}
