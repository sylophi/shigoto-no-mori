// Pure string math, since the renderer previews the same paths the engine
// places.

import {
  cleanPath,
  expandHome,
  joinPath,
  lastSegment,
  relativeInside,
} from "../projectPaths.ts";
import { PROJECT_CONFIG_DEFAULTS } from "../schemas/projectConfigDefaults.ts";

// Short, since agents and people read and type these paths all day.
export const WORKTREES_DIR = "wt";

// None for the mount point itself, and for a Windows path.
export function externalVolumeRoot(path: string): string | undefined {
  return /^(\/Volumes\/[^/]+)\/+[^/]/.exec(path)?.[1];
}

export type DataDirPlace = {
  readonly dataDir: string;
  readonly dataDirReal?: string | undefined;
  readonly canonicalDataDirName: string;
};

export type DeviceLayout = DataDirPlace & {
  readonly homedir: string;
  readonly onProjectDrive: boolean;
};

export const managedRootOf = (projectPath: string, place: DataDirPlace) =>
  joinPath(place.dataDir, WORKTREES_DIR, lastSegment(projectPath));

export const inProjectBaseOf = (projectPath: string) =>
  joinPath(projectPath, ".shigomori", WORKTREES_DIR);

// Always managed, so worktrees placed there stay ours whatever happens to the
// setting later.
export function driveBaseOf(
  projectPath: string,
  place: DataDirPlace,
): string | undefined {
  const volume = externalVolumeRoot(projectPath);
  return volume === undefined
    ? undefined
    : joinPath(
        volume,
        place.canonicalDataDirName,
        WORKTREES_DIR,
        lastSegment(projectPath),
      );
}

// None when the data dir sits on the project's drive, where the managed root
// already is.
export function projectDriveBase(
  projectPath: string,
  place: DataDirPlace,
): string | undefined {
  const volume = externalVolumeRoot(projectPath);
  if (
    volume !== undefined &&
    [place.dataDir, place.dataDirReal].some(
      (dir) => dir !== undefined && relativeInside(dir, volume) !== undefined,
    )
  ) {
    return undefined;
  }
  return driveBaseOf(projectPath, place);
}

export const managedDriveBase = (projectPath: string, device: DeviceLayout) =>
  device.onProjectDrive ? projectDriveBase(projectPath, device) : undefined;

// One under `~/` is in this device's home, whichever device wrote it. Cleaned,
// so `/` stays the root rather than an empty, relative base.
export function customBaseOf(
  customPath: string | null | undefined,
  homedir: string,
): string | undefined {
  const custom = customPath?.trim() ?? "";
  return custom === "" ? undefined : cleanPath(expandHome(homedir, custom));
}

export type LayoutInputs = DeviceLayout & {
  // A name this build doesn't know reads as the plain managed root.
  readonly layout?: string | undefined;
  readonly projectPath: string;
  readonly customPath?: string | null | undefined;
};

export function worktreeBase(inputs: LayoutInputs): string {
  const { projectPath } = inputs;
  switch (inputs.layout ?? PROJECT_CONFIG_DEFAULTS.worktreeLayout) {
    case "in-project":
      return inProjectBaseOf(projectPath);
    case "custom":
      return (
        customBaseOf(inputs.customPath, inputs.homedir) ??
        managedRootOf(projectPath, inputs)
      );
    case "managed-root":
      return (
        managedDriveBase(projectPath, inputs) ??
        managedRootOf(projectPath, inputs)
      );
    default:
      return managedRootOf(projectPath, inputs);
  }
}

export const worktreePathFor = (inputs: LayoutInputs, worktreeName: string) =>
  joinPath(worktreeBase(inputs), worktreeName);
