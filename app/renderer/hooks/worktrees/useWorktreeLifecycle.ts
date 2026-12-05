import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type {
  CreatePhase,
  WorktreeCarryOverComplete,
} from "@shigomori/contracts/schemas";
import { pluralize } from "@shigomori/contracts/words";
import type { QueryClient } from "@tanstack/react-query";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";
import { forgetDeletedWorktrees } from "@/hooks/worktrees/useWorktreeMutations";
import { hostKey, worktreeReadsOn } from "@/lib/queryKeys";
import {
  accountsLeftAtom,
  clientAtoms,
  deviceStream,
  heard,
  localDeviceIdAtom,
  hostSessionAtom,
  queryClientAtom,
} from "@/lib/runtime/atoms";
import { toast } from "@/lib/toast";
import { onWorktreeLists } from "@/lib/viewFeed";

export const CREATE_PHASE_LABEL = {
  carryOver: "Carrying over files…",
  setup: "Setting up…",
  portPoolProvision: "Provisioning ports…",
} satisfies Record<CreatePhase, string>;

function clippedLines(lines: readonly string[], max: number): string {
  const shown = lines.slice(0, max);
  const more = lines.length - shown.length;
  return shown.join("\n") + (more > 0 ? `\n...and ${more} more` : "");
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

// What a host tells of once: a worktree gone, whoever removed it, and what a
// create's carry-over did after its call answered. Restarts per host session.
export const worktreeLifecycleAtom = Atom.family((deviceId: string) =>
  clientAtoms.atom((get) => {
    const localDeviceId = get(localDeviceIdAtom);
    const local = deviceId === localDeviceId;
    get(hostSessionAtom(deviceId));
    if (!local) get(accountsLeftAtom);
    const queryClient = get(queryClientAtom);
    const registry = get.registry;
    const pushes = <K extends "removed" | "carryOverComplete">(key: K) =>
      deviceStream(deviceId, localDeviceId, (api) =>
        api.pushes(worktreesContract, key),
      );
    const removals = pushes("removed").pipe(
      Stream.tap(({ projectId, worktreeId }) =>
        heard("removal", () => {
          if (queryClient === null) return;
          forgetDeletedWorktrees(queryClient, registry, deviceId, projectId, [
            worktreeId,
          ]);
        }),
      ),
    );
    // A carry-over is told to the connection that made the create.
    if (!local) return Stream.drain(removals);
    const carryOvers = pushes("carryOverComplete").pipe(
      Stream.tap((evt) =>
        heard("carry-over", () => {
          if (queryClient !== null) tellCarryOver(queryClient, deviceId, evt);
        }),
      ),
    );
    return Stream.drain(Stream.merge(removals, carryOvers));
  }),
);

// A worktree on its way out stops its reads: settled, they would answer
// "Unknown worktree" and toast.
export const stopReadsOfRemoved = (queryClient: QueryClient) =>
  onWorktreeLists(({ deviceId, list }) => {
    for (const worktree of list ?? []) {
      if (worktree.busy?.kind !== "remove") continue;
      void queryClient.cancelQueries({
        predicate: worktreeReadsOn(deviceId, worktree.id),
      });
    }
  });
