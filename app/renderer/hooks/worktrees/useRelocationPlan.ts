import { useQuery } from "@tanstack/react-query";
import type { WorktreeLayout } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

// Judged by the host by folder, however its path is spelled. The worktrees
// come and go between asks, so an apply asks again and moves by that answer.
export function useRelocationPlan(
  projectId: string,
  layout: WorktreeLayout,
  customPath: string | null,
  onProjectDrive: boolean,
  ready: boolean,
) {
  const plan = hostRead(useHostScope(), "worktrees", "relocationPlan", {
    projectId,
    layout,
    customPath,
  });
  return useQuery({
    ...plan,
    queryKey: [...plan.queryKey, onProjectDrive],
    enabled: ready,
    meta: { errorTitle: "Couldn't work out where the worktrees go" },
  });
}
