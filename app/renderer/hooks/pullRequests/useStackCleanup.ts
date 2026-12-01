// A stack's layers can sit on different machines, and each host removes its
// own through `sm rm --stack`, so the cleanup is one call per device.
import {
  type PullRequestStack,
  stackCleanupFor,
} from "@shigomori/contracts/pullRequestStack";
import type { Worktree } from "@shigomori/contracts/schemas";
import { isHolder, useDeviceTargets } from "@/components/shared/deviceTargets";
import { useProjects } from "@/hooks/projects/useProjects";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import {
  someWorktreesAtom,
  worktreeListKey,
} from "@/hooks/worktrees/useWorktrees";
import { useViewsWanted } from "@/hooks/remote/useRemoteForests";
import { useViews } from "@/lib/runtime/viewHooks";

interface StackCleanupDevice {
  deviceId: string;
  label: string;
  // Its removal navigates the page on.
  isScoped: boolean;
  projectId: string;
  worktrees: readonly Worktree[];
  target: Worktree;
  // Undefined while it can't be commanded (asleep, or not granting this
  // device).
  api: HostApi | undefined;
  block: "offline" | "no-grant" | undefined;
}

export type ReadyStackCleanupDevice = StackCleanupDevice & { api: HostApi };

export interface StackCleanup {
  ready: ReadyStackCleanupDevice[];
  blocked: StackCleanupDevice[];
  count: number;
}

export function useStackCleanup(
  worktree: Worktree,
  stack: PullRequestStack | null,
): StackCleanup | null {
  const scope = useHostScope();
  const { data: projects = [] } = useProjects();
  const project = projects.find((p) => p.id === worktree.projectId);
  const holders = useDeviceTargets(stack ? project : undefined).filter(
    isHolder,
  );
  // A device asleep now still says what it held when last seen.
  const wanted = useViewsWanted(holders.map((holder) => holder.deviceId));
  const listings = useViews(
    someWorktreesAtom,
    holders.map((holder) =>
      wanted(holder.deviceId)
        ? worktreeListKey(holder.deviceId, holder.project.id)
        : null,
    ),
  );
  if (!stack) return null;
  const devices = holders.flatMap((holder, index): StackCleanupDevice[] => {
    const rows = listings[index]?.data;
    const cleanup = rows && stackCleanupFor(stack, rows);
    if (!cleanup) return [];
    const isScoped = holder.deviceId === scope.deviceId;
    return [
      {
        deviceId: holder.deviceId,
        label: holder.label,
        isScoped,
        projectId: holder.project.id,
        target: cleanup.target,
        worktrees: cleanup.worktrees,
        api: isScoped ? scope.api : holder.api,
        block: isScoped ? undefined : holder.block,
      },
    ];
  });
  const ready = devices.filter(
    (d): d is ReadyStackCleanupDevice =>
      d.api !== undefined && d.block === undefined,
  );
  const blocked = devices.filter(
    (d) => d.api === undefined || d.block !== undefined,
  );
  return {
    ready,
    blocked,
    count: ready.reduce((sum, d) => sum + d.worktrees.length, 0),
  };
}
