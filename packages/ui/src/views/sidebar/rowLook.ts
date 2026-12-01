import type { ScriptActivityKind } from "../../lib/scriptRun.ts";
import type { TerminalMark } from "./TerminalMarkView.tsx";

export interface WorktreeRowLook {
  isSelected: boolean;
  activity: ScriptActivityKind | null;
  terminal: TerminalMark | null;
  isDeleting: boolean;
}

// A delete outranks a running script: it spans the cleanup scripts and the
// final git remove, so the trash stays up for the whole mutation.
export function activityMark(
  look: Pick<WorktreeRowLook, "activity" | "isDeleting">,
): ScriptActivityKind | null {
  return look.isDeleting ? "teardown" : look.activity;
}
