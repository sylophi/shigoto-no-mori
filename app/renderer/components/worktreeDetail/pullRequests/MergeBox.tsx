import { useState } from "react";
import { ClosePullRequestDialog } from "./ClosePullRequestDialog";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import type { PullRequestStack } from "@shigomori/contracts/pullRequestStack";
import { describeMergeVerdict } from "@shigomori/ui/lib/pullRequest.ts";
import type {
  MergeMethod,
  PullRequestDetail,
  RepoMergeConfig,
  Worktree,
} from "@shigomori/contracts/schemas";
import { MergeBoxView } from "@shigomori/ui/views/worktreeDetail/pullRequests/MergeBoxView.tsx";
import { useMergeBox } from "./useMergeBox";

export function MergeBox({
  worktree,
  pr,
  repoConfig,
  lastMergeMethod,
  stack,
}: {
  worktree: Worktree;
  pr: PullRequestDetail;
  repoConfig: RepoMergeConfig | null;
  lastMergeMethod: MergeMethod | undefined;
  stack: PullRequestStack | null;
}) {
  const { mode, status, controls } = useMergeBox({
    worktree,
    pr,
    repoConfig,
    lastMergeMethod,
    stack,
  });
  const { canCommand } = useCommandAccess();
  const [closing, setClosing] = useState(false);

  return (
    <>
      <MergeBoxView
        pr={pr}
        hasMethod={controls !== null}
        verdict={describeMergeVerdict(pr, status, mode === "armed")}
        merge={
          controls && canCommand
            ? { ...controls, onClosePullRequest: () => setClosing(true) }
            : null
        }
      />
      {closing && (
        <ClosePullRequestDialog
          worktree={worktree}
          pr={pr}
          onClose={() => setClosing(false)}
        />
      )}
    </>
  );
}
