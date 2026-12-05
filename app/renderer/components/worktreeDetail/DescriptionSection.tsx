import { useBinding } from "@/hooks/ui/useKeymap";
import { useState } from "react";
import { hasWorktreeData, type Worktree } from "@shigomori/contracts/schemas";
import {
  DescriptionEditorView,
  DescriptionSectionView,
} from "@shigomori/ui/views/worktreeDetail/DescriptionSectionView.tsx";
import { useRemoteImage } from "@/hooks/projects/useRemoteImage";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useDescribeWorktree } from "@/hooks/worktrees/useWorktreeMutations";

export function DescriptionSection({
  worktree,
  description,
  pullRequestBody,
}: {
  worktree: Worktree;
  description: string;
  pullRequestBody: string | undefined;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const saveKeys = useBinding("save");
  const describe = useDescribeWorktree("Couldn't save the description");
  const { canCommand } = useCommandAccess();
  const remoteImage = useRemoteImage(worktree.projectId);
  const current = pullRequestBody ?? worktree.description ?? description;

  const cancel = () => setDraft(null);
  const save = (next: string) => {
    if (next === current) return cancel();
    describe.mutate(
      {
        projectId: worktree.projectId,
        worktreeId: worktree.id,
        description: next,
      },
      { onSuccess: cancel },
    );
  };

  if (draft !== null) {
    return (
      <DescriptionEditorView
        draft={draft}
        saving={describe.isPending}
        onChange={setDraft}
        onSave={() => save(draft)}
        onCancel={cancel}
        saveKeys={saveKeys}
      />
    );
  }
  return (
    <DescriptionSectionView
      // Folded again for a new text.
      key={description}
      description={description}
      remoteImage={remoteImage}
      onEdit={
        canCommand && hasWorktreeData(worktree)
          ? () => setDraft(current)
          : undefined
      }
    />
  );
}
