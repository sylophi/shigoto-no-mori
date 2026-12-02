import { useAtomValue } from "@effect/atom-react";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type {
  CreatePhase,
  WorktreeCarryOverComplete,
  Worktree,
  WorktreeRemoval,
} from "@shigomori/contracts/schemas";
import { pluralize } from "@shigomori/contracts/words";
import type { QueryClient } from "@tanstack/react-query";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import {
  forgetDeletedWorktrees,
  isOwnDeletePending,
} from "@/hooks/worktrees/useWorktreeMutations";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostKey, worktreeReadsOn } from "@/lib/queryKeys";
import type { Api } from "@/lib/runtime/Api";
import {
  accountsLeftAtom,
  clientAtoms,
  deviceStream,
  heard,
  localDeviceIdAtom,
  hostSessionAtom,
  queryClientAtom,
} from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { toast } from "@/lib/toast";
import { withMember } from "@shigomori/ui/lib/toggleSet.ts";

export const CREATE_PHASE_LABEL = {
  carryOver: "Carrying over files…",
  setup: "Setting up…",
  portPoolProvision: "Provisioning ports…",
} satisfies Record<CreatePhase, string>;

type Lifecycle = {
  readonly phases: ReadonlyMap<string, CreatePhase>;
  readonly removing: ReadonlySet<string>;
};

const NOTHING: Lifecycle = { phases: new Map(), removing: new Set() };

function clippedLines(lines: readonly string[], max: number): string {
  const shown = lines.slice(0, max);
  const more = lines.length - shown.length;
  return shown.join("\n") + (more > 0 ? `\n...and ${more} more` : "");
}

function withRemoval(state: Lifecycle, removal: WorktreeRemoval): Lifecycle {
  const removing = withMember(
    state.removing,
    removal.worktreeId,
    removal.state === "removing",
  );
  return removing === state.removing ? state : { ...state, removing };
}

function withPhase(
  state: Lifecycle,
  worktreeId: string,
  phase: CreatePhase | null,
): Lifecycle {
  if ((state.phases.get(worktreeId) ?? null) === phase) return state;
  const next = new Map(state.phases);
  if (phase === null) next.delete(worktreeId);
  else next.set(worktreeId, phase);
  return { ...state, phases: next };
}

function followRemoval(
  queryClient: QueryClient,
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
  removal: WorktreeRemoval,
): void {
  if (isOwnDeletePending(queryClient, deviceId, removal.worktreeId)) return;
  if (removal.state === "removing") {
    void queryClient.cancelQueries({
      predicate: worktreeReadsOn(deviceId, removal.worktreeId),
    });
  } else if (removal.state === "removed") {
    forgetDeletedWorktrees(queryClient, registry, deviceId, removal.projectId, [
      removal.worktreeId,
    ]);
  }
}

function tellCarryOver(
  queryClient: QueryClient,
  deviceId: string,
  evt: WorktreeCarryOverComplete,
): void {
  const removed = evt.removedCarryOverPaths ?? [];
  if (removed.length > 0) {
    const project = { projectId: evt.projectId };
    void queryClient.invalidateQueries({
      queryKey: hostKey(deviceId, "shigomori", "read", project),
    });
    void queryClient.invalidateQueries({
      queryKey: hostKey(deviceId, "projects", "worktreeIncludeStatus", project),
    });
    toast.info(
      `.worktreeinclude replaced ${pluralize(removed.length, "carry-over entry", "carry-over entries")}`,
      {
        description:
          "The repo's .worktreeinclude file now covers these paths, so " +
          "their manual carry-over entries were removed:\n" +
          clippedLines(removed, 4),
      },
    );
  }
  const { applied, failures } = evt.report;
  const includeFailures = evt.report.includeFailures ?? [];
  if (includeFailures.length > 0) {
    toast.warning("Couldn't resolve .worktreeinclude", {
      description: clippedLines(
        includeFailures.map((f) =>
          f.source ? `${f.source}: ${f.reason}` : f.reason,
        ),
        4,
      ),
    });
  }
  const sourced = evt.report.sourced ?? [];
  if (sourced.length > 0) {
    const sources = new Set(sourced.map((s) => s.source));
    const [only] = sources;
    const single = sources.size === 1;
    const lines = clippedLines(
      sourced.map(
        (s) =>
          `${single ? s.path : `${s.path} from ${s.source}`}${s.copiedInstead ? " (copied)" : ""}`,
      ),
      4,
    );
    const copiedNote = sourced.some((s) => s.copiedInstead)
      ? "\nSymlink entries were copied, since links only point into the primary checkout."
      : "";
    toast.info(
      single
        ? `Carried over from ${only}`
        : "Carried over from other worktrees",
      { description: lines + copiedNote },
    );
  }
  if (failures.length === 0) return;
  toast.warning(
    `Carried over ${applied} of ${pluralize(applied + failures.length, "entry", "entries")}`,
    {
      description: clippedLines(
        failures.map(
          (f) => `${f.path}${f.source ? ` in ${f.source}` : ""}: ${f.reason}`,
        ),
        4,
      ),
    },
  );
}

// Restarts per host session because a drop mid-operation loses the closing
// push.
export const worktreeLifecycleAtom = Atom.family((deviceId: string) =>
  clientAtoms.atom(
    (get) => {
      const localDeviceId = get(localDeviceIdAtom);
      const local = deviceId === localDeviceId;
      get(hostSessionAtom(deviceId));
      if (!local) get(accountsLeftAtom);
      const queryClient = get(queryClientAtom);
      const registry = get.registry;
      const pushes = <
        K extends "removal" | "lifecyclePhase" | "carryOverComplete",
      >(
        key: K,
      ) =>
        deviceStream(deviceId, localDeviceId, (api) =>
          api.pushes(worktreesContract, key),
        );
      let state = NOTHING;
      const removals = pushes("removal").pipe(
        Stream.tap((removal) =>
          heard("removal", () => {
            state = withRemoval(state, removal);
            if (queryClient !== null) {
              followRemoval(queryClient, registry, deviceId, removal);
            }
          }),
        ),
      );
      const states = (events: Stream.Stream<unknown, never, Api>) =>
        Stream.concat(
          Stream.make(NOTHING),
          events.pipe(Stream.map(() => state)),
        );
      if (!local) return states(removals);
      const phases = pushes("lifecyclePhase").pipe(
        Stream.tap(({ worktreeId, phase }) =>
          heard("lifecycle phase", () => {
            state = withPhase(
              state,
              worktreeId,
              phase === "idle" ? null : phase,
            );
          }),
        ),
      );
      const carryOvers = pushes("carryOverComplete").pipe(
        Stream.tap((evt) =>
          heard("carry-over", () => {
            if (queryClient !== null) tellCarryOver(queryClient, deviceId, evt);
          }),
        ),
      );
      return states(
        removals.pipe(Stream.merge(phases), Stream.merge(carryOvers)),
      );
    },
    { initialValue: NOTHING },
  ),
);

const lifecycleOf = (result: AsyncResult.AsyncResult<Lifecycle, unknown>) =>
  AsyncResult.isSuccess(result) ? result.value : NOTHING;

// Create phases are local-only, and remote worktrees can share a path-hash id
// with a local one.
export function useWorktreeCreatePhase(
  worktree: Pick<Worktree, "id">,
): CreatePhase | null {
  const { remote } = useHostScope();
  const worktreeId = remote ? null : worktree.id;
  return useAtomValue(
    worktreeLifecycleAtom(useApi().deviceId),
    (result) =>
      (worktreeId === null
        ? undefined
        : lifecycleOf(result).phases.get(worktreeId)) ?? null,
  );
}

export function useWorktreeSettingUp(worktree: Pick<Worktree, "id">): boolean {
  return useWorktreeCreatePhase(worktree) !== null;
}

export function useWorktreeRemoving(
  worktreeId: string,
  deviceId: string,
): boolean {
  return useAtomValue(worktreeLifecycleAtom(deviceId), (result) =>
    lifecycleOf(result).removing.has(worktreeId),
  );
}
