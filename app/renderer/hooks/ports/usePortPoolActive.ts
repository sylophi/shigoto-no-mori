import { skipToken, useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function usePortPoolActive(
  projectId: string,
  worktreeId: string | undefined,
) {
  return useQuery({
    ...hostRead(
      useHostScope(),
      "portPool",
      "isActive",
      worktreeId === undefined ? skipToken : { projectId, worktreeId },
    ),
    staleTime: 30_000,
    meta: { errorTitle: "Couldn't check port-pool config" },
  });
}
