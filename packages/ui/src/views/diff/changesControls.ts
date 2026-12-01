import type { ChangedFile } from "@shigomori/contracts/schemas";
import type { ChangesPicks } from "./changesPicks.ts";
import type { HunkControls } from "./HunkBarView.tsx";

// Data and stable callbacks only. The composer rides in as its own prop,
// so typing a message never changes this object's identity.
export interface DiffChangesControls {
  files: readonly ChangedFile[];
  // The first status read hasn't answered yet: `files` is empty because
  // nothing is known, not because the tree is clean.
  loading: boolean;
  failed: boolean;
  picks: ChangesPicks;
  onSetTicked: (rows: readonly ChangedFile[], ticked: boolean) => void;
  onDiscard: (paths: string[]) => void;
  // Untracked files included.
  onStash: () => void;
  hunks?: HunkControls;
  onResolve: (path: string, side: "mine" | "theirs" | "as-is") => void;
  // The page owns this because the page fetches that file's diff.
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onWarm?: (file: ChangedFile) => void;
  // Checkboxes and discard controls hold still until the tree settles.
  busy: boolean;
  readOnly: boolean;
}

// A rename is two paths in the index, and both have to move together or
// the pair splits into a stray D and a stray untracked file.
export function changedFilePaths(file: ChangedFile): string[] {
  return file.prevPath ? [file.prevPath, file.path] : [file.path];
}

export function ticksByHunk(file: ChangedFile): boolean {
  return file.kind === "modified" && !file.conflicted;
}
