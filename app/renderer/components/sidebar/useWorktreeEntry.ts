import type { WorktreeEntry } from "@shigomori/ui/views/sidebar/WorktreeEntryView.tsx";
import { useMatch, useNavigate, useParams } from "@tanstack/react-router";
import { useWorktreeScriptActivity } from "@/hooks/scripts/useScriptRuns";
import { useWorktreeTerminalMark } from "@/hooks/terminals/useTerminals";
import { useCommandableDeviceApi } from "@/hooks/remote/useCommandAccess";
import { useIsDeletingWorktree } from "@/hooks/worktrees/useWorktreeMutations";
import type { Worktree } from "@shigomori/contracts/schemas";
import { useSidebarMarks } from "@/hooks/config/useSidebarMarks";
import { useWorktreeForwardTip } from "@/hooks/remote/usePortForwards";
import { useResident } from "@/hooks/villagers/useResident";
import { useWarmWorktreePage } from "@/hooks/worktrees/useWarmWorktreePage";
import type { SidebarDeviceBadge } from "@shigomori/ui/views/sidebar/DeviceBadgeView.tsx";
import {
  WORKTREE_DETAIL_ROUTE_ID,
  WORKTREE_ROUTE_PATHS,
} from "@/lib/routePaths";

// Shared so the tree's and the inbox's rows can't drift apart on these answers.
export function useWorktreeEntry({
  worktree,
  deviceId,
  device,
  mirror,
  mirrorWorktreeId,
}: {
  worktree: Worktree;
  deviceId: string;
  device?: SidebarDeviceBadge;
  mirror?: SidebarDeviceBadge;
  mirrorWorktreeId?: string;
}): WorktreeEntry {
  const navigate = useNavigate();
  const api = useCommandableDeviceApi(deviceId);
  const running = useWorktreeScriptActivity(worktree.id, deviceId, api);
  const terminal = useWorktreeTerminalMark(worktree.id, deviceId, api);
  const isDeleting = useIsDeletingWorktree(worktree.id, deviceId);
  const params = {
    deviceId,
    projectId: worktree.projectId,
    worktreeId: worktree.id,
  };
  // The peer's copy sits in a project of its own id, so its page is matched on
  // device and worktree alone.
  const isSelected =
    useMatch({
      from: WORKTREE_DETAIL_ROUTE_ID,
      shouldThrow: false,
      select: ({ params: open }) =>
        (open.deviceId === params.deviceId &&
          open.projectId === params.projectId &&
          open.worktreeId === params.worktreeId) ||
        (mirror !== undefined &&
          open.deviceId === mirror.deviceId &&
          open.worktreeId === mirrorWorktreeId),
    }) === true;
  // A failure is only news off the worktree's pages, where it's already on
  // screen.
  const onScreen = useParams({
    strict: false,
    select: (open) =>
      open.deviceId === params.deviceId &&
      open.projectId === params.projectId &&
      open.worktreeId === params.worktreeId,
  });
  const activity = running === "failed" && onScreen ? null : running;

  const resident = useResident(worktree);
  const warm = useWarmWorktreePage();
  const forwardTip = useWorktreeForwardTip(deviceId, worktree);
  return {
    look: { isSelected, activity, terminal, isDeleting },
    open: () => void navigate({ to: WORKTREE_ROUTE_PATHS.detail, params }),
    warm: () => warm(deviceId, worktree),
    resident,
    forwardTip: device ? forwardTip : undefined,
    marks: useSidebarMarks(),
  };
}
