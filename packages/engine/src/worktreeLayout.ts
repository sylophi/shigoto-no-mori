import {
  customBaseOf,
  type DataDirPlace,
  driveBaseOf,
  inProjectBaseOf,
  managedRootOf,
} from "@shigomori/contracts/git/worktreeLayout";
import {
  samePath,
  trimTrailingSlashes,
} from "@shigomori/contracts/projectPaths";
import { createHash } from "node:crypto";

// An on-disk format fixed for good: marks and per-worktree files are keyed by
// it.
export const worktreeIdFromPath = (path: string) =>
  createHash("sha256").update(path).digest("hex").slice(0, 12);

const ownBases = (projectPath: string, place: DataDirPlace) => {
  const drive = driveBaseOf(projectPath, place);
  return [
    managedRootOf(projectPath, place),
    inProjectBaseOf(projectPath),
    ...(drive === undefined ? [] : [drive]),
  ];
};

export const stagingName = (
  worktree: string,
  kind: "partial" | "carry",
  tag: string,
) => `.${worktree}.${kind}-${tag}`;

export const isStagingName = (name: string) =>
  /^\..+\.(partial|carry)-[\w-]+$/.test(name);

// How many levels from a worktree's parent up are ours, removed once a last
// worktree leaves them empty.
export const ownedLevels = (
  parent: string,
  projectPath: string,
  place: DataDirPlace,
) =>
  ownBases(projectPath, place).findIndex((base) => samePath(base, parent)) + 1;

// All layouts included, so switching layouts doesn't turn worktrees external.
export function managedBases(
  projectPath: string,
  place: DataDirPlace,
  customPath: string | undefined,
  homedir: string,
): ReadonlyArray<string> {
  const custom = customBaseOf(customPath, homedir);
  return [
    ...ownBases(projectPath, place),
    ...(custom === undefined ? [] : [custom]),
  ];
}

// Parent equality, not a prefix: a root base would otherwise claim every
// worktree on the volume.
export function isManagedPath(
  worktreePath: string,
  bases: ReadonlyArray<string>,
): boolean {
  const folded = trimTrailingSlashes(worktreePath);
  const cut = folded.lastIndexOf("/");
  if (cut < 0) return false;
  const parent = folded.slice(0, cut);
  return bases.some((base) => samePath(trimTrailingSlashes(base), parent));
}
