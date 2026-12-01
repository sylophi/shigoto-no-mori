import {
  GIT_DIFF_FILE_BREAK_REGEX,
  processFile,
  type ChangeTypes,
  type FileDiffMetadata,
} from "@pierre/diffs";
import { changeKey, isFullObjectId } from "@shigomori/contracts/schemas";
import type { ChangedFile, ChangeKind } from "@shigomori/contracts/schemas";
import { mediaTypeOf } from "@shigomori/contracts/mediaTypes";
import type { ChangeMark, IndexEntry } from "./indexEntry.ts";

// `name` alone collides on a rename pair, so the previous name is part of the
// key, quoted since a path can hold any separator.
export function fileKey(file: FileDiffMetadata): string {
  return JSON.stringify([file.prevName ?? null, file.name]);
}

// Two parts when its type changed (a deletion and an addition).
export function filePatch(patch: string, file: FileDiffMetadata): string {
  const key = fileKey(file);
  return patch
    .split(GIT_DIFF_FILE_BREAK_REGEX)
    .filter((part) => {
      const hunks = part.indexOf("\n@@");
      const parsed = processFile(hunks === -1 ? part : part.slice(0, hunks));
      return parsed !== undefined && fileKey(parsed) === key;
    })
    .join("");
}

const EMPTY_BLOB = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";

// Neither git's zeros (no side) nor the empty blob, in full or short (GitHub's
// patch).
const holdsContents = (oid: string | undefined) =>
  oid !== undefined && !/^0+$/.test(oid) && !EMPTY_BLOB.startsWith(oid);

// A pure rename or mode change names no blobs, and an empty file added or
// removed names only the empty one.
export function isBinaryChange(file: FileDiffMetadata): boolean {
  return (
    file.hunks.length === 0 &&
    (holdsContents(file.prevObjectId) || holdsContents(file.newObjectId))
  );
}

export function isMediaBinary(file: FileDiffMetadata): boolean {
  return isBinaryChange(file) && mediaTypeOf(file.name) !== undefined;
}

// `gh pr diff` names blobs only in short.
export function namesBlobsInFull(file: FileDiffMetadata): boolean {
  return [file.prevObjectId, file.newObjectId].every(
    (oid) => oid === undefined || isFullObjectId(oid),
  );
}

// Summed the way pierre's own file header does (createFileHeaderElement).
function fileStats(file: FileDiffMetadata): {
  additions: number;
  deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  for (const hunk of file.hunks) {
    additions += hunk.additionLines;
    deletions += hunk.deletionLines;
  }
  return { additions, deletions };
}

// Colors stay inside the families doubutsu remaps.

const ADDED: ChangeMark = {
  mark: "A",
  label: "Added",
  className: "text-green-500",
};
const DELETED: ChangeMark = {
  mark: "D",
  label: "Deleted",
  className: "text-rose-500",
};
const RENAMED: ChangeMark = {
  mark: "R",
  label: "Renamed",
  className: "text-sky-500",
};
// Amber since nothing commits until it is resolved.
const CONFLICTED: ChangeMark = {
  mark: "U",
  label: "Conflicted",
  className: "text-amber-500",
};
const MODIFIED: ChangeMark = {
  mark: "M",
  label: "Modified",
  className: "text-muted-foreground",
};

const PATCH_MARKS: Record<ChangeTypes, ChangeMark> = {
  new: ADDED,
  deleted: DELETED,
  "rename-pure": RENAMED,
  "rename-changed": RENAMED,
  change: MODIFIED,
};

const STATUS_MARKS: Record<ChangeKind, ChangeMark> = {
  added: ADDED,
  deleted: DELETED,
  renamed: RENAMED,
  modified: MODIFIED,
};

export function patchEntries(files: readonly FileDiffMetadata[]): IndexEntry[] {
  return files.map((file) => ({
    key: fileKey(file),
    path: file.name,
    prevPath: file.prevName ?? null,
    mark: PATCH_MARKS[file.type],
    // git counts no lines in a binary file, as numstat's "-" says.
    stats: isBinaryChange(file) ? null : fileStats(file),
    deleted: file.type === "deleted",
    row: null,
  }));
}

// Kept in listChangedFiles' order, so the rail, the first pick and the commit
// agree.
export function changeEntries(files: readonly ChangedFile[]): IndexEntry[] {
  return files.map((row): IndexEntry => ({
    key: changeKey(row),
    path: row.path,
    prevPath: row.prevPath ?? null,
    mark: row.conflicted ? CONFLICTED : STATUS_MARKS[row.kind],
    stats: row.counts ?? null,
    deleted: row.kind === "deleted",
    row,
  }));
}
