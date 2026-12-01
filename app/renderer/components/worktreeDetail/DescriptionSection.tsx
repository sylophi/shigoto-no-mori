import { useBinding } from "@/hooks/ui/useKeymap";
import { type RefObject, useLayoutEffect, useState } from "react";
import { hasWorktreeData, type Worktree } from "@shigomori/contracts/schemas";
import { useIsTruncated } from "@shigomori/ui/hooks/useIsTruncated.ts";
import {
  DescriptionEditorView,
  DescriptionSectionView,
} from "@shigomori/ui/views/worktreeDetail/DescriptionSectionView.tsx";
import { useRemoteImage } from "@/hooks/projects/useRemoteImage";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { useDescribeWorktree } from "@/hooks/worktrees/useWorktreeMutations";

const PENCIL_ROOM = 32;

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
    <DescriptionBody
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

function DescriptionBody({
  description,
  remoteImage,
  onEdit,
}: {
  description: string;
  remoteImage: (url: string) => Promise<string>;
  onEdit: (() => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [ref, truncated] = useIsTruncated<HTMLDivElement>(description);
  const pencilBeside = useOneLineWithRoom(
    ref,
    description,
    onEdit !== undefined && !expanded && !truncated,
  );
  return (
    <DescriptionSectionView
      description={description}
      remoteImage={remoteImage}
      expanded={expanded}
      onToggle={() => setExpanded((open) => !open)}
      truncated={truncated}
      bodyRef={ref}
      onEdit={onEdit}
      pencilBeside={pencilBeside}
    />
  );
}

// Read off the text's own boxes, which the pencil laid over them doesn't move.
function useOneLineWithRoom(
  ref: RefObject<HTMLElement | null>,
  content: string,
  enabled: boolean,
): boolean {
  const [oneLine, setOneLine] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const check = () => {
      // The words' boxes alone: a range over the elements would answer their
      // full-width blocks too.
      const rects: DOMRect[] = [];
      const doc = el.ownerDocument;
      const words = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = doc.createRange();
      while (words.nextNode()) {
        range.selectNodeContents(words.currentNode);
        for (const rect of range.getClientRects()) {
          if (rect.width > 0) rects.push(rect);
        }
      }
      const first = rects[0];
      if (!first) return setOneLine(false);
      // Inline code sits taller than the words around it, so a line is told by
      // its middle.
      const middle = (first.top + first.bottom) / 2;
      const sameLine = rects.every(
        (r) => Math.abs((r.top + r.bottom) / 2 - middle) < first.height / 2,
      );
      const end = Math.max(...rects.map((r) => r.right));
      setOneLine(
        sameLine && end + PENCIL_ROOM <= el.getBoundingClientRect().right,
      );
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, content, enabled]);
  return enabled && oneLine;
}
