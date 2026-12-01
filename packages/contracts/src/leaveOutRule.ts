// Shared so the review dialog and the CLI come to the same rule and setup
// default from one preset.
import {
  anchorIgnoredPath,
  bringIgnores,
  MIRROR_IGNORES_LIMIT,
} from "./mirrorIgnores.ts";
import type {
  MirrorIgnoreMode,
  SyncIgnoredPathsResult,
} from "./modules/sync.ts";
import type { LeaveOutPreset, LeaveOutPresetBase } from "./sharedSettings.ts";

export type IgnoreBase = LeaveOutPresetBase;

export type IgnoreSelection = {
  base: IgnoreBase;
  // Each base keeps its own, so switching base and back loses nothing.
  leftOut: ReadonlySet<string>;
  brought: ReadonlySet<string>;
};

export type MirrorIgnoreChoice = {
  ignoreMode: MirrorIgnoreMode;
  ignores: string[];
};

export function selectionOfPreset(preset: LeaveOutPreset): IgnoreSelection {
  return {
    base: preset.base,
    leftOut: new Set(preset.leftOut),
    brought: new Set(preset.brought),
  };
}

export function presetOfSelection(selection: IgnoreSelection): LeaveOutPreset {
  return {
    base: selection.base,
    leftOut: [...selection.leftOut],
    brought: [...selection.brought],
  };
}

export function exceptionsOf(selection: IgnoreSelection): ReadonlySet<string> {
  return selection.base === "everything"
    ? selection.leftOut
    : selection.brought;
}

export function modeOf(selection: IgnoreSelection): MirrorIgnoreMode {
  const excepted = exceptionsOf(selection).size > 0;
  if (selection.base === "everything") {
    return excepted ? "custom" : "everything";
  }
  return excepted ? "bring" : "gitignored";
}

export function needsIgnoredList(selection: IgnoreSelection): boolean {
  return selection.base === "gitignored";
}

// Off when every file crosses, since what setup builds comes over too. On when
// gitignored paths stay behind and the copy has to build its own.
export function setupDefaultFor(selection: IgnoreSelection): boolean {
  return modeOf(selection) !== "everything";
}

export function resolveIgnores(
  selection: IgnoreSelection,
  ignored: SyncIgnoredPathsResult | undefined,
): MirrorIgnoreChoice {
  const ignoreMode = modeOf(selection);
  switch (ignoreMode) {
    case "everything":
      return { ignoreMode, ignores: [] };
    case "gitignored":
      return {
        ignoreMode,
        ignores: (ignored?.patterns ?? []).slice(0, MIRROR_IGNORES_LIMIT),
      };
    case "custom":
      return {
        ignoreMode,
        ignores: [...selection.leftOut]
          .map(anchorIgnoredPath)
          .slice(0, MIRROR_IGNORES_LIMIT),
      };
    case "bring":
      return {
        ignoreMode,
        ignores: bringIgnores(
          ignored?.patterns ?? [],
          [...selection.brought].toSorted(),
        ),
      };
  }
}
