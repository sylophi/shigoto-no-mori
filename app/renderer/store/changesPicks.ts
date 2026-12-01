import {
  ALL_TICKED,
  type ChangesPicks,
} from "@shigomori/ui/views/diff/changesPicks.ts";
import {
  createWorktreeStore,
  useWorktreeStore,
  type WorktreeRef,
} from "./worktreeState";

// For the session, so leaving the page keeps it. A reload starts over.
const picks = createWorktreeStore<ChangesPicks>({
  empty: ALL_TICKED,
  moves: false,
});

export const useChangesPicks = (ref: WorktreeRef): ChangesPicks =>
  useWorktreeStore(picks, ref);

export const updatePicks = picks.update;
