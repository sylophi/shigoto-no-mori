import {
  annotation,
  Busy,
  type ContractCall,
  type ContractModule,
  callsOf,
  channelOf,
  Grant,
  isInvoke,
  isPush,
  keyOf,
  TracksProjectUsage,
} from "@shigomori/contracts/contract";
import type { CallFailure } from "@shigomori/contracts/errors";
import { LinkPeer } from "@shigomori/contracts/link";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import { storeErrorOf } from "@shigomori/engine/storeErrors";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";
import type { HandlerContext } from "@shared/ipc/transport";
import { changing, hostCallFailure } from "@host/lib/Engine";
import * as HostPushes from "@host/lib/HostPushes";
import { recordProjectActionUsage } from "@host/lib/projects/usage";
import * as Views from "@host/lib/Views";
import type { HostServices } from "@host/process/services";
import { boundedMessages } from "./boundedMessages";

export class HostGraph extends Context.Service<
  HostGraph,
  Effect.Effect<Context.Context<HostServices>, CallFailure>
>()("sm/host/HostGraph") {}

const contextOf = (peer: LinkPeer["Service"]): HandlerContext => ({
  connection: peer.closed,
  callerDeviceId: peer.deviceId,
  channels: peer.channels,
  notifier: (module, key) => (push) => peer.notify(module, key, push),
});

const bumpUsage = (payload: unknown) =>
  Effect.flatMap(recordProjectActionUsage(payload), (projectId) =>
    projectId === null
      ? Effect.void
      : HostPushes.push(projectsContract, "usageBumped", { projectId }),
  );

// An answer follows what its call changed (EFFECT.md, section 10): the views
// hear of the call's own commit now, and the caller's link has taken every
// value its views have sent. Bounded, so a link that stopped reading still
// gets its answer.
const settled = (link: unknown) =>
  Effect.gen(function* () {
    yield* (yield* StoreChanges.StoreChanges).look;
    yield* (yield* Views.ViewShares).taken(link);
  }).pipe(Effect.timeoutOption("2 seconds"));

export type HandlerLayer = Layer.Layer<Rpc.Handler<string>, never, HostGraph>;

type Invoke = (
  input: unknown,
  ctx: HandlerContext,
) => Effect.Effect<unknown, unknown, HostServices>;
type View = (input: unknown) => Stream.Stream<unknown, unknown, HostServices>;

export const handlers = <M extends ContractModule>(
  module: M,
  invokes: NoInfer<EffectHandlers<M, HandlerContext, HostServices>>,
  views?: NoInfer<ViewHandlers<M, HostServices>>,
): HandlerLayer => {
  const byKey = { ...invokes, ...views } as Record<string, Invoke | View>;
  const served = callsOf(module).filter(
    (call) => !isPush(call) && byKey[keyOf(call)] !== undefined,
  );
  return RpcGroup.make(...served).toLayer(
    Effect.gen(function* () {
      const graph = yield* HostGraph;
      const scope = yield* Effect.scope;

      const invoke = (call: ContractCall, fn: Invoke) => {
        const channel = channelOf(call);
        const tracked = annotation(call, TracksProjectUsage) === true;
        const changesCode = annotation(call, Grant) === "changeCode";
        return (payload: unknown) =>
          Effect.gen(function* () {
            const peer = yield* LinkPeer;
            const ctx = contextOf(peer);
            const services = yield* graph;
            const run = Effect.flatten(
              Effect.try({
                try: () => fn(payload, ctx),
                catch: hostCallFailure,
              }),
            );
            return yield* (
              changesCode ? changing(run, {}, annotation(call, Busy)) : run
            ).pipe(
              Effect.tap(() =>
                tracked
                  ? Effect.forkIn(bumpUsage(payload), scope)
                  : Effect.void,
              ),
              // Engine store errors surface as defects. Convert them to
              // failures so callers see the store error.
              Effect.catchDefect((defect) =>
                storeErrorOf(defect) === undefined
                  ? Effect.die(defect)
                  : Effect.fail(defect),
              ),
              Effect.exit,
              Effect.flatMap((exit) =>
                Effect.andThen(settled(peer.closed), exit),
              ),
              Effect.provideContext(services),
            );
          }).pipe(
            Effect.mapError(hostCallFailure),
            Effect.annotateSpans({ channel }),
          );
      };

      const view = (fn: View) => (payload: unknown) =>
        Stream.unwrap(
          Effect.map(graph, (services) =>
            fn(payload).pipe(Stream.provideContext(services)),
          ),
        ).pipe(Stream.mapError(hostCallFailure), boundedMessages);

      return Object.fromEntries(
        served.map((call) => {
          const fn = byKey[keyOf(call)];
          return [
            channelOf(call),
            isInvoke(call) ? invoke(call, fn as Invoke) : view(fn as View),
          ];
        }),
      ) as never;
    }),
  ) as HandlerLayer;
};
