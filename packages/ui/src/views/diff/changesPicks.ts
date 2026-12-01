import {
  changeKey,
  sameRange,
  type ChangedFile,
  type CommitPicks,
  type FileHunks,
  type LineChange,
} from "@shigomori/contracts/schemas";
import { changedFilePaths } from "./changesControls.ts";

// The page holds the picks rather than reading the index, which is left
// alone until a commit sets it to exactly this. So a file an agent staged
// doesn't decide what goes in, and a tick doesn't reach an agent's
// `git commit`. A picked change is known by its place in `base`, the HEAD
// its hunks were read against, and a new HEAD makes the picks stale.
interface Picked {
  changes: readonly LineChange[];
  base?: string;
}
export type ChangesPicks = ReadonlyMap<string, Picked>;

export type Ticked = "all" | "partial" | "none";

export const ALL_TICKED: ChangesPicks = new Map();
const LEFT_OUT: Picked = { changes: [] };

export function tickedOf(picks: ChangesPicks, file: ChangedFile): Ticked {
  const picked = picks.get(changeKey(file));
  if (!picked) return "all";
  return picked.changes.length === 0 ? "none" : "partial";
}

export function countIncluded(
  picks: ChangesPicks,
  files: readonly ChangedFile[],
): number {
  return files.filter((file) => tickedOf(picks, file) !== "none").length;
}

export function setFilesTicked(
  picks: ChangesPicks,
  keys: readonly string[],
  ticked: boolean,
): ChangesPicks {
  const next = new Map(picks);
  for (const key of keys) {
    if (ticked) next.delete(key);
    else next.set(key, LEFT_OUT);
  }
  return next;
}

export function pickedHunks(
  picks: ChangesPicks,
  key: string,
  hunks: FileHunks,
): LineChange[] {
  const picked = picks.get(key);
  if (!picked) return [...hunks.changes];
  if (picked.base !== hunks.head) return [];
  return hunks.changes.filter((change) =>
    picked.changes.some((p) => sameRange(p, change)),
  );
}

// A file with no changes left to read by the line (it stopped being text)
// keeps none rather than going in whole.
function withHunks(
  picks: ChangesPicks,
  key: string,
  hunks: FileHunks,
  picked: readonly LineChange[],
): ChangesPicks {
  const next = new Map(picks);
  const all = hunks.changes;
  if (all.length > 0 && picked.length === all.length) next.delete(key);
  else if (picked.length === 0) next.set(key, LEFT_OUT);
  else next.set(key, { changes: picked, base: hunks.head });
  return next;
}

export function setHunksTicked(
  picks: ChangesPicks,
  key: string,
  hunks: FileHunks,
  changes: readonly LineChange[],
  ticked: boolean,
): ChangesPicks {
  const current = pickedHunks(picks, key, hunks);
  const next = hunks.changes.filter((change) =>
    changes.some((c) => sameRange(c, change))
      ? ticked
      : current.includes(change),
  );
  return withHunks(picks, key, hunks, next);
}

// A row that is gone drops its picks, so one that turns up again comes in
// ticked. Conflicted rows have no checkbox and go in whole once resolved.
export function prunedPicks(
  picks: ChangesPicks,
  files: readonly ChangedFile[],
  pane?: { key: string; hunks: FileHunks },
): ChangesPicks {
  const listed = new Set(
    files.filter((file) => !file.conflicted).map(changeKey),
  );
  let next = picks;
  for (const key of picks.keys()) {
    if (!listed.has(key)) next = setFilesTicked(next, [key], true);
  }
  const picked = pane && next.get(pane.key);
  if (pane && picked && picked.changes.length > 0) {
    const kept = pickedHunks(next, pane.key, pane.hunks);
    if (kept.length !== picked.changes.length) {
      next = withHunks(next, pane.key, pane.hunks, kept);
    }
  }
  return next;
}

// A file ticked by hunk went in by those hunks, so what is left of it
// starts over, ticked.
export function afterCommit(picks: ChangesPicks): ChangesPicks {
  return new Map(
    [...picks].filter(([, picked]) => picked.changes.length === 0),
  );
}

export function commitPicksOf(
  picks: ChangesPicks,
  files: readonly ChangedFile[],
): CommitPicks {
  const paths: string[] = [];
  const hunks: CommitPicks["hunks"][number][] = [];
  for (const file of files) {
    const picked = picks.get(changeKey(file));
    if (!picked) paths.push(...changedFilePaths(file));
    else if (picked.base && picked.changes.length > 0) {
      hunks.push({
        path: file.path,
        base: picked.base,
        changes: picked.changes,
      });
    }
  }
  return { paths, hunks };
}
