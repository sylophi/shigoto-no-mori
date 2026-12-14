import type { SidebarView } from "@shigomori/contracts/schemas";
import {
  clientConfigNow,
  useClientConfigValue,
} from "@/hooks/config/useClientConfig";
import { useClientConfigPatch } from "@/hooks/config/useClientConfigPatch";
import { useKeymapAction } from "@/hooks/ui/useKeymap";
import { useRegistry } from "@/lib/runtime/viewHooks";

// Kept in the client config so a hostless client has one as the desktop does.
export function useSidebarView(): SidebarView {
  return useClientConfigValue((config) => config?.sidebarView ?? "projects");
}

export function useSidebarViewSettled(): boolean {
  return useClientConfigValue((_config, isLoading) => !isLoading);
}

// Optimistic: the whole sidebar re-lays-out on this value, so a round trip
// would read as a hang.
export function useSetSidebarView() {
  return useClientConfigPatch<SidebarView>(
    (view) => ({ sidebarView: view }),
    "Couldn't save the sidebar layout",
  );
}

// The caller turns it off in arrange mode, so the tree isn't swapped out
// from under a drag. Taking bare Tab costs the window forward focus
// traversal. Shift+Tab and pointer focus are untouched.
export function useSidebarViewHotkey(enabled: boolean): void {
  const registry = useRegistry();
  const { mutate: setView } = useSetSidebarView();

  useKeymapAction(
    "sidebarLayout",
    () => {
      // Read at press time: the rendered value lags the optimistic write, so
      // two quick presses would write the same layout twice.
      const view = clientConfigNow(registry)?.sidebarView ?? "projects";
      setView(view === "inbox" ? "projects" : "inbox");
    },
    { enabled },
  );
}
