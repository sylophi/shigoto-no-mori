import type { mirrorContract } from "@shigomori/contracts/modules/mirror";
import type { HandlerContext } from "@shared/ipc/transport";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { changing } from "@host/lib/Engine";
import type { HostServices } from "@host/process/services";
import { MirrorEngine } from "@host/mirror/MirrorEngine";
import { MirrorLedger } from "@host/mirror/MirrorLedger";
import {
  applyServedGitState,
  resetServedStaleSizes,
  servedGitState,
  serveStream,
} from "@host/mirror/serving";
import {
  pauseOrResume,
  reopenMirror,
  startMirrorTo,
  stopMirror,
} from "@host/mirror/sessions";
import { asEvents } from "@shared/transferEvents";

export const mirrorViews: ViewHandlers<typeof mirrorContract, HostServices> = {
  watch: () =>
    Stream.unwrap(Effect.map(MirrorLedger, (ledger) => ledger.watch)),
  // A call that changes code gets `changing` from its wrapper. A view has none.
  startTo: (input) =>
    asEvents((progress) => changing(startMirrorTo(input, progress), {})),
};

export const mirrorHandlers = {
  list: () => Effect.flatMap(MirrorLedger, (ledger) => ledger.list()),
  stop: ({ session, force }) => stopMirror(session, force === true),
  pause: ({ session }) => pauseOrResume(session, "pause"),
  resume: ({ session }) => pauseOrResume(session, "resume"),
  setIgnores: ({ session, ignoreMode, ignores }) =>
    reopenMirror(session, ignoreMode, ignores),
  history: ({ localWorktreeId }) =>
    Effect.map(MirrorEngine, (engine) => ({
      events: engine.history(localWorktreeId),
    })),
  openStream: (input, ctx: HandlerContext) => serveStream(input, ctx),
  gitState: (input) => servedGitState(input),
  applyGitState: (input) => applyServedGitState(input),
  resetStaleSizes: (input) => resetServedStaleSizes(input),
} satisfies EffectHandlers<typeof mirrorContract, HandlerContext, HostServices>;
