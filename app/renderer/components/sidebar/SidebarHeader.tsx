import { useState } from "react";
import { useHasLocalHost } from "@/lib/localHost";
import { SidebarHeaderView } from "@shigomori/ui/views/sidebar/SidebarHeaderView.tsx";
import { useApi } from "@/lib/runtime/pageApi";

export function SidebarHeader() {
  const api = useApi();
  const hasLocalHost = useHasLocalHost();
  // Client facts off the preload bridge, not runtime.info: the badges
  // mark this build, never the host it talks to.
  const { isDev, isExperimental } = api;
  const [revealProd, setRevealProd] = useState(false);
  return (
    <SidebarHeaderView
      hasLocalHost={hasLocalHost}
      isExperimental={isExperimental}
      showDevStyle={isDev && !revealProd}
      onRevealProd={() => setRevealProd(true)}
    />
  );
}
