// Takes effect at once rather than on Save: the main-side write handler
// registers or clears the OS login item as the value changes.
import { useClientConfigPatch } from "./useClientConfigPatch";

export function useKeepReachableUpdate() {
  return useClientConfigPatch(
    (next: boolean) => ({ keepReachable: next }),
    "Couldn't update device reachability",
  );
}
