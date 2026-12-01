// Keyed by the SOURCE worktree id, since the local one does not exist until
// the create step lands. The caller clears it synchronously as it starts a
// run, so a frame landing before the next effect flush is not lost to the
// reset.
import { useEffect, useState } from "react";
import {
  syncContract,
  type SyncPullProgress,
} from "@shigomori/contracts/modules/sync";
import type { CreatePhase } from "@shigomori/contracts/schemas";
import { useApi } from "@/lib/runtime/pageApi";

const NO_PHASES: ReadonlySet<CreatePhase> = new Set();

export function usePullProgress(sourceWorktreeId: string): {
  frame: SyncPullProgress | null;
  // The CLI only reports a phase it runs, so this is what the create did.
  phasesSeen: ReadonlySet<CreatePhase>;
  reset: () => void;
} {
  const api = useApi();
  const [frame, setFrame] = useState<SyncPullProgress | null>(null);
  const [phasesSeen, setPhasesSeen] = useState(NO_PHASES);
  useEffect(
    () =>
      api.listen(
        api.pushes(syncContract, "pullProgress"),
        (evt: SyncPullProgress) => {
          if (evt.sourceWorktreeId !== sourceWorktreeId) return;
          setFrame(evt);
          const phase = evt.createPhase;
          if (phase !== undefined) {
            setPhasesSeen((seen) =>
              seen.has(phase) ? seen : new Set(seen).add(phase),
            );
          }
        },
      ),
    [sourceWorktreeId, api],
  );
  return {
    frame,
    phasesSeen,
    reset: () => {
      setFrame(null);
      setPhasesSeen(NO_PHASES);
    },
  };
}
