import { portForwardContract } from "@shigomori/contracts/modules/portForward";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import type { HandlerContext } from "@shared/ipc/transport";
import * as Effect from "effect/Effect";
import * as Views from "@host/lib/Views";
import { PortForwards } from "@host/portForward/PortForwards";
import type { HostServices } from "@host/process/services";

export const portForwardViews: ViewHandlers<
  typeof portForwardContract,
  HostServices
> = {
  watch: () =>
    Views.view(
      "portForward:watch",
      () =>
        Effect.map(PortForwards, (engine) => ({
          forwards: engine.listForwards(),
        })),
      Views.pushed(portForwardContract, "changed"),
    ),
};

export const portForwardHandlers = {
  start: (input) =>
    Effect.flatMap(PortForwards, (engine) => engine.startForward(input)),
  stop: ({ forwardId }) =>
    Effect.flatMap(PortForwards, (engine) => engine.stopForward(forwardId)),
} satisfies EffectHandlers<
  typeof portForwardContract,
  HandlerContext,
  HostServices
>;
