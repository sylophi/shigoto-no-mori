import type { controlContract } from "@shigomori/contracts/modules/control";
import type { SyncPullProgress } from "@shigomori/contracts/modules/sync";
import type { HandlerContext } from "@shared/ipc/transport";
import type { EffectHandlers } from "@shigomori/contracts/types";
import type { HostServices } from "@host/process/services";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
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
import type { MoveProgress } from "@host/lib/sync/move";
import { Terminals } from "@host/lib/terminals/Terminals";
import {
  mirrorDeleteDone,
  mirrorDeleteStoppedShort,
  stopMirrorForDelete,
} from "@host/mirror/onDelete";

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

type Followed<A> =
  | { readonly _tag: "progress"; readonly progress: SyncPullProgress }
  | { readonly _tag: "result"; readonly result: A };

const followTransfer =
  <I, A>(
    op: (
      input: I,
      progress: MoveProgress,
    ) => Effect.Effect<A, unknown, HostServices>,
  ) =>
  (input: unknown): Stream.Stream<Followed<A>, unknown, HostServices> =>
    Stream.callback<Followed<A>, unknown, HostServices>((queue) =>
      op(input as I, (progress) =>
        Queue.offerUnsafe(queue, { _tag: "progress", progress }),
      ).pipe(
        Effect.flatMap((result) =>
          Queue.offer(queue, { _tag: "result", result }),
        ),
        Effect.andThen(Queue.end(queue)),
      ),
    );

export const controlTransfers = {
  send: followTransfer(send),
  bring: followTransfer(bring),
  clone: followTransfer(clone),
};
