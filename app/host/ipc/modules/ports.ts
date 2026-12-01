import { portsContract } from "@shigomori/contracts/modules/ports";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import * as Views from "@host/lib/Views";
import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import * as Ports from "@host/lib/Ports";

const listPorts = (worktree: {
  readonly projectId: string;
  readonly worktreeId: string;
}) =>
  Effect.flatMap(Ports.Ports, (ports) => ports.list(worktree)).pipe(
    Effect.map((ports) => ({ ports })),
  );

export const portsHandlers = {
  list: listPorts,
} satisfies EffectHandlers<typeof portsContract, unknown, Ports.Ports>;

export const portsViews: ViewHandlers<
  typeof portsContract,
  Views.Services | Ports.Ports
> = {
  // Poll every 5s because listening servers emit no host event.
  watch: (worktree) =>
    Views.view(
      `ports:watch:${worktree.projectId}:${worktree.worktreeId}`,
      () => listPorts(worktree),
      Views.either(
        Views.wrote("worktree_data"),
        Views.pushed(scriptsContract, "changed"),
      ),
      { every: "5 seconds" },
    ),
};
