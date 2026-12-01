import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useHostScope } from "@/hooks/remote/useHostScope";
import type { Worktree } from "@shigomori/contracts/schemas";
import { LauncherRow } from "./LauncherRow";
import { LaunchSectionView } from "@shigomori/ui/views/worktreeDetail/LaunchSectionView.tsx";
import { ScriptLaunchRow, useScriptLaunchCandidates } from "./ScriptLaunchRow";

interface LaunchSectionProps {
  worktree: Worktree;
}

export function LaunchSection({ worktree }: LaunchSectionProps) {
  const { remote } = useHostScope();
  const { canCommand } = useCommandAccess();
  const { candidates, loading, pinned } = useScriptLaunchCandidates(worktree);

  // Launching opens tools on the machine showing this window, so a peer's page
  // shows only the script pills, which run on its own device.
  if (remote && (!canCommand || (candidates.length === 0 && !loading))) {
    return null;
  }

  return (
    <LaunchSectionView
      tools={!remote && <LauncherRow worktree={worktree} />}
      scriptsLoading={remote && loading}
      scripts={
        <ScriptLaunchRow
          worktree={worktree}
          candidates={candidates}
          pinned={pinned}
        />
      }
    />
  );
}
