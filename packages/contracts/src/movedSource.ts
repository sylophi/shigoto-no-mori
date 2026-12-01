import type { MovedSource } from "./schemas/worktree.ts";

// `tip` is null when the branch is gone, and `captureTree` absent when the
// source is clean.
export const movedSourceChange = (
  moved: MovedSource,
  now: { readonly tip: string | null; readonly captureTree?: string },
): "moved" | "changed" | "never-moved" | undefined => {
  if (now.tip !== moved.branchTip) return "moved";
  if (now.captureTree === undefined) {
    return moved.captureTree === undefined ? undefined : "changed";
  }
  if (moved.captureTree === undefined) return "never-moved";
  return now.captureTree === moved.captureTree ? undefined : "changed";
};
