// Each write is by port number, so an entry changed elsewhere meanwhile
// stays.
import type { CustomPort } from "@shigomori/contracts/schemas";
import { useWorktreePortsPatch } from "@/hooks/worktrees/useWorktreeData";

export function useCustomPortsWrite(worktree: {
  projectId: string;
  id: string;
}) {
  const patch = useWorktreePortsPatch();
  const target = { projectId: worktree.projectId, worktreeId: worktree.id };
  return {
    // add and update are awaited by the form, which shows the failure in
    // place. Remove has no form, so its failure is the global toast.
    add: (entry: CustomPort) => patch.mutateAsync({ ...target, put: [entry] }),
    // A changed number displaces any other entry already on it.
    update: (port: number, next: CustomPort) =>
      patch.mutateAsync({ ...target, remove: [port], put: [next] }),
    remove: (port: number) => patch.mutate({ ...target, remove: [port] }),
  };
}
