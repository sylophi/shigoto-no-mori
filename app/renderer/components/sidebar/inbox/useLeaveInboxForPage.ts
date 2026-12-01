import { useEffect, useRef } from "react";
import { useSetSidebarView } from "@/hooks/projects/useSidebarView";
import { usePageOnScreen } from "../openProject";
import type { SidebarViewModel } from "@shigomori/ui/views/sidebar/sidebarRow.ts";

// The inbox leaves some worktrees out, so a page opened from outside the
// sidebar can land on one with no row. Once per page, so a flip back to the
// inbox while the page stays up isn't undone.
export function useLeaveInboxForPage({
  inbox,
  settled,
  leftOut,
}: {
  inbox: boolean;
  settled: boolean;
  leftOut: SidebarViewModel["leftOut"];
}): void {
  const { mutate: setView } = useSetSidebarView();
  const { deviceId, projectId, worktreeId } = usePageOnScreen();
  const checkedRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      deviceId === undefined ||
      projectId === undefined ||
      worktreeId === undefined
    ) {
      checkedRef.current = null;
      return;
    }
    const page = `${deviceId}:${projectId}:${worktreeId}`;
    if (!settled || checkedRef.current === page) return;
    if (!inbox) {
      checkedRef.current = page;
      return;
    }
    if (leftOut?.(worktreeId, deviceId)) {
      checkedRef.current = page;
      setView("projects");
    }
  });
}
