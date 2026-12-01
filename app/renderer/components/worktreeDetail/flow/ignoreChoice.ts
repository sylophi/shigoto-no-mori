import { useState } from "react";
import {
  describeIgnores,
  summarizeIgnores,
} from "@shigomori/contracts/modules/mirror";
import {
  broughtPaths,
  unanchorIgnoredPath,
} from "@shigomori/contracts/mirrorIgnores";
import type { MirrorIgnoreMode } from "@shigomori/contracts/modules/sync";
import {
  exceptionsOf,
  type IgnoreSelection,
  modeOf,
  presetOfSelection,
  resolveIgnores,
  selectionOfPreset,
  setupDefaultFor,
} from "@shigomori/contracts/leaveOutRule";
import {
  useLeaveOutPreset,
  useSaveLeaveOutPreset,
} from "@/hooks/sharedSettings/useLeaveOutPreset";
import { useSharedSettingsSettled } from "@/hooks/sharedSettings/useSharedSettings";
import type { PullChoice } from "@/hooks/remote/useMoveWorktree";
import { useWorktreeIgnoredPaths } from "@/hooks/remote/useWorktreeIgnoredPaths";

export function usePullChoice(
  projectId: string,
  worktreeId: string,
  identity: string,
  deferred: boolean,
) {
  const preset = useLeaveOutPreset(identity);
  const presetRead = useSharedSettingsSettled();
  const savePreset = useSaveLeaveOutPreset(identity);
  // Snapshot the preset once on open so remote preset updates do not shift the
  // review mid-edit.
  const [opened, setOpened] = useState<IgnoreSelection | null>(null);
  if (opened === null && presetRead) setOpened(selectionOfPreset(preset));
  const [picked, setSelection] = useState<IgnoreSelection | null>(null);
  const selection = picked ?? opened ?? selectionOfPreset(preset);
  const [setupChoice, setSetupChoice] = useState<boolean | null>(null);
  const listed = useWorktreeIgnoredPaths(projectId, worktreeId, {
    enabled: selection.base === "gitignored" && !deferred,
  });
  const ignored = deferred
    ? {
        ...listed,
        unavailable:
          "The device is offline, so what it ignores is read when the move starts.",
      }
    : listed;
  const runSetup = setupChoice ?? setupDefaultFor(selection);
  const choice: PullChoice = {
    ...resolveIgnores(selection, ignored.data),
    runSetup,
  };
  const needsList =
    !deferred && selection.base === "gitignored" && ignored.data === undefined;
  return {
    selection,
    setSelection,
    ignored,
    presetDiffers:
      picked !== null && !sameSelection(picked, selectionOfPreset(preset)),
    saveAsPreset: () => savePreset(presetOfSelection(selection)),
    runSetup,
    setRunSetup: setSetupChoice,
    waiting: needsList || !presetRead,
    blocked:
      needsList && ignored.isError
        ? "The ignored files there couldn't be listed, so the gitignored rule can't apply. Pick another rule."
        : null,
    choice,
  };
}
export type PullChoiceState = ReturnType<typeof usePullChoice>;

export function selectionOf(session: {
  ignoreMode: MirrorIgnoreMode;
  ignores: readonly string[];
}): IgnoreSelection {
  const { ignoreMode, ignores } = session;
  return {
    base:
      ignoreMode === "everything" || ignoreMode === "custom"
        ? "everything"
        : "gitignored",
    leftOut: new Set(
      ignoreMode === "custom" ? ignores.map(unanchorIgnoredPath) : [],
    ),
    brought: new Set(ignoreMode === "bring" ? broughtPaths(ignores) : []),
  };
}

// The other base's exceptions are not in force, so they do not count.
export function sameSelection(a: IgnoreSelection, b: IgnoreSelection) {
  if (a.base !== b.base) return false;
  const [ours, theirs] = [exceptionsOf(a), exceptionsOf(b)];
  if (ours.size !== theirs.size) return false;
  for (const path of ours) if (!theirs.has(path)) return false;
  return true;
}

function asChip(mode: MirrorIgnoreMode, phrase: string): string | null {
  return mode === "everything" ? null : phrase.toLowerCase();
}

export function selectionSummary(selection: IgnoreSelection): string | null {
  const mode = modeOf(selection);
  return asChip(mode, describeIgnores(mode, exceptionsOf(selection).size));
}

export function sessionSummary(session: {
  ignoreMode: MirrorIgnoreMode;
  ignores: readonly string[];
}): string | null {
  return asChip(
    session.ignoreMode,
    summarizeIgnores(session.ignoreMode, session.ignores),
  );
}
