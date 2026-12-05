import { useHasLocalHost } from "@/lib/localHost";
import { SidebarHeaderView } from "@shigomori/ui/views/sidebar/SidebarHeaderView.tsx";
import { useApi } from "@/lib/runtime/pageApi";

export function SidebarHeader() {
  const api = useApi();
  const hasLocalHost = useHasLocalHost();
  // Client facts off the preload bridge, not runtime.info: the badges
  // mark this build, never the host it talks to.
  const { isDev, isExperimental } = api;
  return (
    <SidebarHeaderView
      hasLocalHost={hasLocalHost}
      isExperimental={isExperimental}
      isDev={isDev}
    />
  );
}
