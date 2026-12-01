// Reading a peer's files rides its command grant, so a read-only peer's footer
// leaves it out.
import { FolderSearch } from "lucide-react";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useWarmFilesPage } from "@/hooks/worktrees/useWarmFilesPage";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import type { Worktree } from "@shigomori/contracts/schemas";
import { FooterActionButtonView } from "@shigomori/ui/views/worktreeDetail/FooterActionButtonView.tsx";
import { LABEL_RANK } from "@shigomori/ui/views/worktreeDetail/FooterVerbView.tsx";

export function FilesButton({ worktree }: { worktree: Worktree }) {
  const { toFiles } = useWorktreeNav();
  const { canCommand } = useCommandAccess();
  const warm = useWarmFilesPage(worktree);
  if (!canCommand) return null;
  return (
    <FooterActionButtonView
      rank={LABEL_RANK.files}
      icon={<FolderSearch />}
      label="Files"
      onClick={() => toFiles(worktree.projectId, worktree.id)}
      warm={warm.page}
    />
  );
}
