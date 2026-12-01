import { useState } from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import type {
  SyncPullWorktreeResult,
  SyncSourceFate,
  SyncTeardownSourceResult,
} from "@shigomori/contracts/modules/sync";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import { useWorktreeIgnoredPaths } from "@/hooks/remote/useWorktreeIgnoredPaths";
import {
  CONFIRM_DESTRUCTIVE_MS,
  useConfirmTwice,
} from "@/hooks/ui/useConfirmTwice";
import { useWorktreeSuccessToast } from "@/hooks/villagers/useWorktreeSuccessToast";
import { useSetShelved } from "@/hooks/worktrees/useWorktreeMutations";
import { LandedPath } from "../flow/FlowChrome";
import type { Landing } from "@shigomori/ui/views/worktreeDetail/flow/pullSteps.ts";
import { TransplantFinishView } from "@shigomori/ui/views/worktreeDetail/transplant/TransplantFinishView.tsx";

export function TransplantFinish({
  result,
  leftOutCount,
  worktree,
  project,
  sourceDeviceLabel,
  thisDeviceLabel,
  landing,
  teardown,
  onClose,
  onOpen,
}: {
  result: SyncPullWorktreeResult;
  // null under Gitignored, where the count is read below or left uncounted.
  leftOutCount: number | null;
  // The SOURCE pair. The landed pair is in `result`.
  worktree: Worktree;
  project: Project;
  sourceDeviceLabel: string;
  thisDeviceLabel: string;
  landing: Landing;
  // On the peer after a pull, on this device after a send.
  teardown: UseMutationResult<SyncTeardownSourceResult, Error, void>;
  onClose: () => void;
  onOpen: () => void;
}) {
  const setShelved = useSetShelved();
  const filesCrossed = result.files?.crossed === true;
  // Only needed when the ignored files stayed on the source.
  const { data: ignored } = useWorktreeIgnoredPaths(project.id, worktree.id, {
    enabled: !filesCrossed,
  });
  const staying = filesCrossed ? leftOutCount : (ignored?.total ?? null);
  const {
    armed,
    trigger,
    reset: disarm,
  } = useConfirmTwice(CONFIRM_DESTRUCTIVE_MS);
  // An unapplied capture means the uncommitted work exists only on the
  // source, so tearing it down is off the table.
  const stranded = result.captured && !result.dirtyApplied;
  // Ignored files that failed to cross are only on the source too.
  const filesFailed = result.files !== undefined && !filesCrossed;
  const [choice, setChoiceState] = useState<SyncSourceFate>(
    stranded || filesFailed ? "keep" : "teardown",
  );
  const choose = (next: SyncSourceFate) => {
    disarm();
    setShelved.reset();
    teardown.reset();
    setChoiceState(next);
  };
  const pending = setShelved.isPending || teardown.isPending;
  const error = setShelved.error ?? teardown.error;
  const kept =
    teardown.data !== undefined && !teardown.data.sourceRemoved
      ? (teardown.data.sourceError ?? "its teardown was refused.")
      : null;
  const branch = result.worktree.branch;
  const say = useWorktreeSuccessToast();

  const finish = async () => {
    const keptTitle = landing.onPeer
      ? `Sent ${branch} ${landing.to}`
      : `Brought ${branch} here`;
    try {
      if (choice === "shelve") {
        await setShelved.mutateAsync({
          projectId: project.id,
          worktreeId: worktree.id,
          shelved: true,
        });
        say(result.worktree, `Transplanted ${branch} ${landing.to}`, {
          description: `The copy on ${sourceDeviceLabel} is shelved.`,
        });
      } else if (choice === "teardown") {
        const outcome = await teardown.mutateAsync();
        if (!outcome.sourceRemoved) return;
        say(result.worktree, `Transplanted ${branch} ${landing.to}`, {
          description: `The copy on ${sourceDeviceLabel} was torn down.`,
        });
      } else {
        say(result.worktree, keptTitle, {
          description: `The copy on ${sourceDeviceLabel} is kept.`,
        });
      }
      onOpen();
    } catch {
      // Reported inline.
    }
  };

  const onFinish = () => {
    if (choice === "teardown") trigger(() => void finish());
    else void finish();
  };

  return (
    <TransplantFinishView
      result={result}
      path={<LandedPath path={result.worktree.path} />}
      sourceDeviceLabel={sourceDeviceLabel}
      thisDeviceLabel={thisDeviceLabel}
      landing={landing}
      choice={choice}
      onChoose={choose}
      staying={staying}
      error={error}
      kept={kept}
      pending={pending}
      armed={armed}
      onClose={onClose}
      onOpen={onOpen}
      onFinish={onFinish}
    />
  );
}
