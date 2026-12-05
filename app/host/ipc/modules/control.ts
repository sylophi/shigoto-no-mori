import type { controlContract } from "@shigomori/contracts/modules/control";
import type { HandlerContext } from "@shared/ipc/transport";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import type { HostServices } from "@host/process/services";
import * as Effect from "effect/Effect";
import {
  bring,
  clone,
  devices,
  mirrors,
  mirrorStop,
  peerWorktrees,
  send,
} from "@host/lib/control/ops";
import { access, setAccess } from "@host/lib/control/access";
import { Terminals } from "@host/lib/terminals/Terminals";
import {
  mirrorDeleteDone,
  mirrorDeleteStoppedShort,
  stopMirrorForDelete,
} from "@host/mirror/onDelete";
import { asEvents } from "@shared/transferEvents";

export const controlHandlers = {
  devices,
  peerWorktrees,
  mirrors,
  mirrorStop,
  stopMirrorForDelete,
  mirrorDeleteDone,
  mirrorDeleteStoppedShort,
  releaseHolders: (owner) =>
    Effect.flatMap(Terminals, (terminals) => terminals.closeOf(owner)),
  access,
  setAccess,
} satisfies EffectHandlers<
  typeof controlContract,
  HandlerContext,
  HostServices
>;

export const controlTransfers: ViewHandlers<
  typeof controlContract,
  HostServices
> = {
  send: (input) => asEvents((progress) => send(input, progress)),
  bring: (input) => asEvents((progress) => bring(input, progress)),
  clone: (input) => asEvents((progress) => clone(input, progress)),
};
