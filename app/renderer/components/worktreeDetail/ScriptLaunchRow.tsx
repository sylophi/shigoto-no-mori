import { isModClick } from "@shigomori/ui/lib/keys.ts";
import { useLayoutEffect, useRef, useState } from "react";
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

// Matches gap-2 on the visible row and hidden measurer.
const GAP_PX = 8;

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
  if (pinned) {
    return (
      <ScriptLaunchRowView
        pinned
        buttons={candidates.map((entry) => (
          <ScriptLaunchButton
            key={entry.name}
            worktree={worktree}
            name={entry.name}
            command={entry.command}
          />
        ))}
      />
    );
  }
  return <FittedScriptRow worktree={worktree} candidates={candidates} />;
}

function FittedScriptRow({
  worktree,
  candidates,
}: {
  worktree: Worktree;
  candidates: SortableEntry[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measurerRef = useRef<HTMLDivElement>(null);
  const [fitCount, setFitCount] = useState(0);
  const namesKey = candidates.map((entry) => entry.name).join("\n");

  // Observe the measurer too so webfont swaps trigger a re-measure.
  useLayoutEffect(() => {
    const container = containerRef.current;
    const measurer = measurerRef.current;
    if (!container || !measurer) return;
    const check = () => {
      const available = container.getBoundingClientRect().width;
      const widths = Array.from(
        measurer.children,
        (child) => child.getBoundingClientRect().width,
      );
      const next = countThatFit(widths, available, GAP_PX);
      setFitCount((prev) => (prev === next ? prev : next));
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(container);
    observer.observe(measurer);
    return () => observer.disconnect();
  }, [namesKey]);

  return (
    <ScriptLaunchRowView
      pinned={false}
      buttons={candidates.slice(0, fitCount).map((entry) => (
        <ScriptLaunchButton
          key={entry.name}
          worktree={worktree}
          name={entry.name}
          command={entry.command}
        />
      ))}
      rowRef={containerRef}
      measurerRef={measurerRef}
      names={candidates.map((entry) => entry.name)}
    />
  );
}

function countThatFit(
  widths: number[],
  available: number,
  gap: number,
): number {
  let used = 0;
  let count = 0;
  for (const width of widths) {
    const next = used + (count > 0 ? gap : 0) + width;
    // Allow sub-pixel rounding slack.
    if (next > available + 0.5) break;
    used = next;
    count += 1;
  }
  return count;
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
