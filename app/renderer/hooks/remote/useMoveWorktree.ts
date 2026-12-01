import { pullWorktreeName } from "@shigomori/contracts/git/branches";
import {
  type QueryClient,
  useMutation,
  type UseMutationResult,
  useQueryClient,
} from "@tanstack/react-query";
import type { MirrorStartToPayload } from "@shigomori/contracts/modules/mirror";
import type {
  SyncCloneInto,
  SyncPullWorktreePayloadSchema,
  SyncPullWorktreeResult,
} from "@shigomori/contracts/modules/sync";
import type { MirrorIgnoreChoice } from "@shigomori/contracts/leaveOutRule";
import type { Worktree } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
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

function quietMove(move: Move): void {
  const worktree =
    move.direction === "pull" ? move.source.worktree : move.worktree;
  const landed = pullWorktreeName(worktree);
  quietVillagerMoves(
    landed === undefined ? [worktree.name] : [worktree.name, landed],
  );
}

export type { MirrorIgnoreChoice };

export type PullChoice = MirrorIgnoreChoice & { runSetup: boolean };

type LandingChoice = PullChoice & { cloneInto?: SyncCloneInto };

type Landed = Pick<SyncPullWorktreeResult, "worktree" | "cloned">;

export type PullPayload = typeof SyncPullWorktreePayloadSchema.Type &
  LandingChoice;

export type MoveMutation<Result> = UseMutationResult<
  Result,
  Error,
  LandingChoice
> & {
  cancel: () => Promise<boolean>;
};

export function useMoveMutation<Result extends Landed>(
  move: Move,
  land: {
    pull: (payload: PullPayload) => Promise<Result>;
    send: (payload: MirrorStartToPayload) => Promise<Result>;
    cancel: (sourceWorktreeId: string) => Promise<{ cancelled: boolean }>;
  },
): MoveMutation<Result> {
  const { deviceId } = useHostScope();
  const localDeviceId = useApi().deviceId;
  const queryClient = useQueryClient();
  const sourceWorktreeId =
    move.direction === "pull" ? move.source.worktree.id : move.worktree.id;
  const cancel = async () => (await land.cancel(sourceWorktreeId)).cancelled;
  const mutation = useMutation({
    onMutate: () => quietMove(move),
    mutationFn: async (choice: LandingChoice) => {
      if (move.direction === "pull") {
        const { worktree, sourceProjectId, sourceIdentity } = move.source;
        const landed = await land.pull({
          sourceDeviceId: deviceId,
          sourceProjectId,
          sourceWorktreeId: worktree.id,
          sourceIdentity,
          branch: worktree.branch,
          worktreeName: pullWorktreeName(worktree),
          ...choice,
        });
        invalidateLanded(queryClient, localDeviceId, landed.worktree.projectId);
        return landed;
      }
      const { worktree, targetDeviceId } = move;
      if (targetDeviceId === undefined) throw new Error(UNPICKED);
      const landed = await land.send({
        targetDeviceId,
        projectId: worktree.projectId,
        worktreeId: worktree.id,
        ...choice,
      });
      invalidateHostDevice(queryClient, targetDeviceId);
      return landed;
    },
    // Dialog renders the outcome inline.
    meta: { silentError: true },
  });
  return { ...mutation, cancel };
}

export function useMoveWorktree(move: Move) {
  const api = useApi();
  return useMoveMutation(move, {
    pull: (payload): Promise<SyncPullWorktreeResult> =>
      api.run(api.sync.pullWorktree(payload)),
    send: (payload): Promise<SyncPullWorktreeResult> =>
      api.run(api.sync.sendWorktree(payload)),
    cancel: (sourceWorktreeId) =>
      api.run(api.sync.cancelMove({ sourceWorktreeId })),
  });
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
