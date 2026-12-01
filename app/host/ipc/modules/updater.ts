import { updaterContract } from "@shigomori/contracts/modules/updater";
import { type HandlerContext, isRemoteCaller } from "@shared/ipc/transport";
import type { EffectHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import * as Shell from "@host/lib/Shell";
import type { HostServices } from "@host/process/services";

export const updaterHandlers = {
  get: () => Effect.flatMap(Shell.Shell, (shell) => shell.updater.state),
  check: () => Effect.flatMap(Shell.Shell, (shell) => shell.updater.check),
  install: (_input, ctx) =>
    Effect.flatMap(Shell.Shell, (shell) =>
      shell.updater.install(isRemoteCaller(ctx)),
    ),
  update: (_input, ctx) =>
    Effect.flatMap(Shell.Shell, (shell) =>
      shell.updater.update(isRemoteCaller(ctx)),
    ),
} satisfies EffectHandlers<
  typeof updaterContract,
  HandlerContext,
  HostServices
>;
