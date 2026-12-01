import { useLayoutEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { commitMessageQueryOptions } from "@/hooks/worktrees/useWorktreeChanges";
import {
  commitDraftOf,
  isEmptyDraft,
  setCommitDraft,
} from "@/store/commitDraft";
import type { CommitDraft } from "@shigomori/ui/views/diff/CommitComposerView.tsx";

// A draft with text in it is left alone, and on the way out whatever was
// there before comes back. Done before paint, so the box never shows empty
// in between.
export function useAmendDraft({
  projectId,
  worktreeId,
  amending,
  hash,
}: {
  projectId: string;
  worktreeId: string;
  amending: boolean;
  hash: string | undefined;
}): () => void {
  const scope = useHostScope();
  const { deviceId } = scope;
  const { data: message } = useQuery({
    ...commitMessageQueryOptions(scope, projectId, worktreeId, hash ?? ""),
    enabled: amending && hash !== undefined,
  });
  // Keyed by the commit so a HEAD that changes underneath seeds again from
  // the parked draft, not from the old commit's message.
  const parked = useRef<{ hash: string; draft: CommitDraft } | null>(null);

  useLayoutEffect(() => {
    const ref = { deviceId, projectId, worktreeId };
    if (amending && hash && message && parked.current?.hash !== hash) {
      const draft = parked.current?.draft ?? commitDraftOf(ref);
      parked.current = { hash, draft };
      if (isEmptyDraft(draft)) setCommitDraft(ref, message);
    } else if (!amending && parked.current) {
      setCommitDraft(ref, parked.current.draft);
      parked.current = null;
    }
  }, [deviceId, projectId, worktreeId, amending, hash, message]);

  // The draft outlives the page, so leaving mid-amend puts it back too.
  useLayoutEffect(
    () => () => {
      if (parked.current) {
        setCommitDraft(
          { deviceId, projectId, worktreeId },
          parked.current.draft,
        );
        parked.current = null;
      }
    },
    [deviceId, projectId, worktreeId],
  );

  return () => {
    parked.current = null;
  };
}
