import type { ChangeCounts, ChangedFile } from "@shigomori/contracts/schemas";

export interface ChangeMark {
  mark: string;
  label: string;
  className: string;
}

export interface IndexEntry {
  key: string;
  path: string;
  prevPath: string | null;
  mark: ChangeMark;
  stats: ChangeCounts | null;
  // Gone from the worktree, so there's no file to open.
  deleted: boolean;
  row: ChangedFile | null;
}
