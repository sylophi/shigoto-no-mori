import { useState } from "react";
import type { Worktree } from "@shigomori/contracts/schemas";

// True once the worktree dropped out of the list after this mount saw it. A
// cold route to a missing id never saw it and stays "not found". Read it
// only past the list's pending and error guards.
export function useWorktreeWasDeleted(
  worktreeId: string,
  worktree: Worktree | undefined,
): boolean {
  const [seenId, setSeenId] = useState(worktree?.id);
  if (worktree && worktree.id !== seenId) setSeenId(worktree.id);
  return !worktree && seenId === worktreeId;
}
