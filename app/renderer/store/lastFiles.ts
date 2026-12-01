import { createWorktreeStore, type WorktreeRef } from "./worktreeState";

const lastFiles = createWorktreeStore<string | null>({
  empty: null,
  moves: true,
});

export function rememberFile(ref: WorktreeRef, path: string | null): void {
  lastFiles.update(ref, () => path);
}

export const rememberedFile = (ref: WorktreeRef): string | null =>
  lastFiles.get(ref);
