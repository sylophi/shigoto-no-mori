import { pullWorktreeName } from "@shigomori/contracts/git/branches";
import { useState } from "react";
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  syncContract,
  type SyncPullProgress,
  type SyncQueueMovePayload,
  type SyncTransferResult,
} from "@shigomori/contracts/modules/sync";
import type { CreatePhase, Worktree } from "@shigomori/contracts/schemas";
import { followed } from "@shared/transferEvents";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useAbortableMutation } from "@/lib/cancellable";
import { hostKey, invalidateHostDevice } from "@/lib/queryKeys";
import { quietVillagerMoves } from "@/lib/villagers/moves";
import { useApi } from "@/lib/runtime/pageApi";

function invalidateLanded(
  queryClient: QueryClient,
  localDeviceId: string,
  projectId: string,
): void {
  void queryClient.invalidateQueries({
    queryKey: hostKey(localDeviceId, "projects", "listBranches", { projectId }),
  });
}

type PullSource = {
  worktree: Worktree;
  sourceProjectId: string;
  sourceIdentity: string;
};

export type Move =
  | { direction: "pull"; source: PullSource }
  | {
      direction: "send";
      worktree: Worktree;
      targetDeviceId: string | undefined;
    };
const UNPICKED = "Pick the device it goes to first.";

const NO_PHASES: ReadonlySet<CreatePhase> = new Set();

// Aborting it ends the host's stream, which cancels the transfer there.
export function useTransfer(worktree: Worktree) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [frame, setFrame] = useState<SyncPullProgress | null>(null);
  // The CLI only reports a phase it runs, so this is what the create did.
  const [phasesSeen, setPhasesSeen] = useState(NO_PHASES);
  const mutation = useAbortableMutation<
    SyncTransferResult,
    SyncQueueMovePayload
  >({
    onMutate: () => {
      setFrame(null);
      setPhasesSeen(NO_PHASES);
      const landed = pullWorktreeName(worktree);
      quietVillagerMoves(
        landed === undefined ? [worktree.name] : [worktree.name, landed],
      );
    },
    mutationFn: (request, signal) =>
      api.run(
        followed(api.view(syncContract, "transfer", request), (next) => {
          setFrame(next);
          const phase = next.createPhase;
          if (phase !== undefined) {
            setPhasesSeen((seen) =>
              seen.has(phase) ? seen : new Set(seen).add(phase),
            );
          }
        }),
        { signal },
      ),
    onSuccess: (landed, request) => {
      if (request.direction === "pull") {
        invalidateLanded(queryClient, api.deviceId, landed.worktree.projectId);
      } else {
        invalidateHostDevice(queryClient, request.deviceId);
      }
    },
    // Dialog renders the outcome inline.
    meta: { silentError: true },
  });
  return { ...mutation, frame, phasesSeen };
}

export function useTeardownSource(move: Move) {
  const api = useApi();
  const { deviceId } = useHostScope();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => {
      if (move.direction === "pull") {
        return api.run(
          api.sync.teardownSource({
            direction: "pull",
            deviceId,
            projectId: move.source.sourceProjectId,
            worktreeId: move.source.worktree.id,
          }),
        );
      }
      if (move.targetDeviceId === undefined) throw new Error(UNPICKED);
      return api.run(
        api.sync.teardownSource({
          direction: "send",
          deviceId: move.targetDeviceId,
          projectId: move.worktree.projectId,
          worktreeId: move.worktree.id,
        }),
      );
    },
    onSuccess: () => {
      if (move.direction === "pull") {
        invalidateHostDevice(queryClient, deviceId);
      } else {
        invalidateLanded(queryClient, api.deviceId, move.worktree.projectId);
      }
    },
    meta: { errorTitle: "Couldn't tear down the source worktree" },
  });
}
