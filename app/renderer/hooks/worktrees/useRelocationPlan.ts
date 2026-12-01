import { useQuery, skipToken } from "@tanstack/react-query";
import type {
  RelocationPlan,
  WorktreeLayout,
} from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";

// Judged by the host by folder, however its path is spelled. The worktrees
// come and go between asks, so an apply asks again and moves by that answer.
export function useRelocationPlan(
  projectId: string,
  layout: WorktreeLayout,
  customPath: string | null,
  onProjectDrive: boolean,
  ready: boolean,
) {
  const { api, keys } = useHostScope();
  return useQuery<RelocationPlan>({
    queryKey: keys.relocationPlan(
      projectId,
      layout,
      customPath,
      onProjectDrive,
    ),
    queryFn: ready
      ? ({ signal }) =>
          api.run(
            api.worktrees.relocationPlan({ projectId, layout, customPath }),
            { signal },
          )
      : skipToken,
    meta: { errorTitle: "Couldn't work out where the worktrees go" },
  });
}
