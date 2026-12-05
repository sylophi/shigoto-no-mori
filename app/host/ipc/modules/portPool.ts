import { gitContract } from "@shigomori/contracts/modules/git";
import { portPoolContract } from "@shigomori/contracts/modules/portPool";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import * as Ports from "@host/lib/Ports";
import * as Views from "@host/lib/Views";

export const portPoolViews: ViewHandlers<
  typeof portPoolContract,
  Views.Services | Ports.Ports
> = {
  // The device's switch, then the checkout's own config.
  watchActive: (worktree) =>
    Views.view(
      `portPool:watchActive:${worktree.projectId}:${worktree.worktreeId}`,
      () =>
        Effect.flatMap(Ports.Ports, (ports) => ports.portPoolActive(worktree)),
      Views.either(
        Views.wrote("device_config"),
        Views.pushed(gitContract, "projectChanged", (moved) => {
          return moved.projectId === worktree.projectId;
        }),
      ),
    ),
};

export const portPoolHandlers = {
  isInstalled: () =>
    Effect.flatMap(Ports.Ports, (ports) => ports.portPoolInstalled),
} satisfies EffectHandlers<typeof portPoolContract, unknown, Ports.Ports>;
