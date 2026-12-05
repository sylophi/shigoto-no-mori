import { isModClick } from "@shigomori/ui/lib/keys.ts";
import { useLocalGlobalConfig } from "@/hooks/config/useGlobalConfig";
import { usePackageScripts } from "@/hooks/scripts/usePackageScripts";
import { useSortedPackageScripts } from "@/hooks/scripts/usePackageScriptSort";
import { useScriptRunner } from "@/hooks/scripts/useScriptRunner";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { useHasLocalHost } from "@/lib/localHost";
import {
  DEVICE_SETTINGS_DEFAULTS,
  type Worktree,
} from "@shigomori/contracts/schemas";
import {
  pinnedEntries,
  type SortableEntry,
} from "@shigomori/ui/views/worktreeDetail/scripts/sortPackageScripts.ts";
import {
  ScriptLaunchButtonView,
  ScriptLaunchRowView,
} from "@shigomori/ui/views/worktreeDetail/ScriptLaunchRowView.tsx";

// Cap off-screen pills measured for large repos. Pinned scripts bypass this.
const MAX_CANDIDATES = 16;

interface ScriptLaunchRowProps {
  worktree: Worktree;
  candidates: SortableEntry[];
  pinned: boolean;
}

export function useScriptLaunchCandidates(worktree: Worktree): {
  candidates: SortableEntry[];
  loading: boolean;
  pinned: boolean;
} {
  const hasLocalHost = useHasLocalHost();
  const { data: config } = useLocalGlobalConfig();
  const { data: pkg, isPending } = usePackageScripts(
    worktree.projectId,
    worktree.id,
  );
  const { sortMode, sorted } = useSortedPackageScripts(worktree.projectId, pkg);

  // Wait for config to load so the row does not flash on when disabled.
  const enabled = hasLocalHost
    ? config !== undefined &&
      (config.launchScripts ?? DEVICE_SETTINGS_DEFAULTS.launchScripts)
    : true;
  if (!enabled || !pkg) {
    return { candidates: [], loading: enabled && isPending, pinned: false };
  }
  const pinned = pinnedEntries(sorted, sortMode, pkg.launchRow);
  return {
    candidates: pinned ?? sorted.slice(0, MAX_CANDIDATES),
    loading: false,
    pinned: pinned !== null,
  };
}

export function ScriptLaunchRow({
  worktree,
  candidates,
  pinned,
}: ScriptLaunchRowProps) {
  if (candidates.length === 0) return null;
  return (
    <ScriptLaunchRowView
      pinned={pinned}
      scripts={candidates.map((entry) => ({
        name: entry.name,
        button: (
          <ScriptLaunchButton
            key={entry.name}
            worktree={worktree}
            name={entry.name}
            command={entry.command}
          />
        ),
      }))}
    />
  );
}

function ScriptLaunchButton({
  worktree,
  name,
  command,
}: {
  worktree: Worktree;
  name: string;
  command: string;
}) {
  const { toScript } = useWorktreeNav();
  const slot = { kind: "package", name } as const;
  const { state, busy, disabledReason, start, stop } = useScriptRunner(
    worktree,
    slot,
  );

  const handleClick = (e: React.MouseEvent) => {
    if (isModClick(e)) {
      toScript(worktree.projectId, worktree.id, slot);
      return;
    }
    (busy ? stop : start)();
  };

  return (
    <ScriptLaunchButtonView
      name={name}
      command={command}
      busy={busy}
      cancelling={state.cancelling}
      disabledReason={disabledReason}
      onClick={handleClick}
    />
  );
}
