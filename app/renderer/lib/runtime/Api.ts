import { allContractModules } from "@shigomori/contracts/allModules";
import type { AllContractModule } from "@shigomori/contracts/allModules";
import {
  callOf,
  channelOf,
  type ContractModule,
  nameOf,
  scopeOf,
} from "@shigomori/contracts/contract";
import { hubContract } from "@shigomori/contracts/modules/hub";
import type {
  EffectApi,
  HostModulesOf,
  PushKeys,
  PushPayload,
  ViewInput,
  ViewKeys,
  ViewValue,
} from "@shigomori/contracts/types";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { effectClient } from "@shared/ipc/effectClient";
import type { Link } from "@shared/ipc/transport";
import { ClientLinks } from "./ClientLinks";
import { peerLink } from "./peerLink";

type HostModule = HostModulesOf<AllContractModule>;

type Runner = {
  // `signal` interrupts it, which cancels the call on the far side: a query
  // hands React Query's, so a superseded fetch stops the host's work.
  readonly run: <A, E>(
    effect: Effect.Effect<A, E>,
    options?: { readonly signal?: AbortSignal | undefined },
  ) => Promise<A>;
  // A `queryFn` that runs it with React Query's signal.
  readonly query: <A, E>(
    effect: Effect.Effect<A, E>,
  ) => (context: { readonly signal: AbortSignal }) => Promise<A>;
  // A value that throws is logged, and the next still lands.
  readonly listen: <A, E>(
    stream: Stream.Stream<A, E>,
    onValue: (value: A) => void,
    onEnd?: (failure?: unknown) => void,
  ) => () => void;
};

type Streams<M extends ContractModule> = {
  readonly pushes: <N extends M, K extends PushKeys<N>>(
    module: N,
    key: K,
  ) => Stream.Stream<PushPayload<N, K>>;
  readonly view: <N extends M, K extends ViewKeys<N>>(
    module: N,
    key: K,
    input: ViewInput<N, K>,
  ) => Stream.Stream<ViewValue<N, K>, unknown>;
};

export type HostCalls = EffectApi<HostModule>;

export type ShellCalls = Omit<EffectApi<AllContractModule>, keyof HostCalls>;

export type HostApi = HostCalls & Streams<HostModule> & Runner;

export type ClientApi = EffectApi<AllContractModule> &
  Streams<AllContractModule> &
  Runner & {
    // A client module belongs to the machine the window runs on, so a peer's
    // api has none.
    readonly peerApi: (deviceId: string) => HostApi;
  };

export class Api extends Context.Service<Api, ClientApi>()("sm/renderer/Api") {}

function clientsOf(
  modules: readonly ContractModule[],
  linkOf: (module: ContractModule) => Link,
): Record<string, unknown> {
  const api: Record<string, unknown> = {};
  for (const module of modules) {
    const name = nameOf(module);
    if (name in api) throw new Error(`two contract modules are named ${name}`);
    api[name] = effectClient(module, linkOf(module));
  }
  return api;
}

function streamsOf<M extends ContractModule>(
  linkOf: (module: ContractModule) => Link,
): Streams<M> {
  const streams = {
    pushes: (module: ContractModule, key: string) =>
      linkOf(module).pushes(channelOf(callOf(module, key))),
    view: (module: ContractModule, key: string, input: unknown) =>
      linkOf(module).view(channelOf(callOf(module, key)), input),
  };
  // oxlint-disable-next-line shigomori/no-double-cast -- built from the module's own calls, each streaming as its call
  return streams as unknown as Streams<M>;
}

const hostModules = allContractModules.filter(
  (module) => scopeOf(module) === "host",
);

const make = Effect.gen(function* () {
  const { linkOf } = yield* ClientLinks;
  const run = yield* FiberSet.makeRuntimePromise<never>();
  const runFork = yield* FiberSet.makeRuntime<never>();
  const runner: Runner = {
    run,
    query:
      (effect) =>
      ({ signal }) =>
        run(effect, { signal }),
    listen: (stream, onValue, onEnd) => {
      let stopped = false;
      const fiber = runFork(
        Stream.runForEach(stream, (value) =>
          Effect.sync(() => onValue(value)).pipe(
            Effect.catchDefect((defect) =>
              Effect.logWarning("a stream's reader threw", defect),
            ),
          ),
        ).pipe(
          Effect.exit,
          Effect.map((exit) => {
            // Stopped here, or the runtime going, is no end to hear.
            if (stopped || onEnd === undefined) return;
            if (Exit.isSuccess(exit)) onEnd();
            else if (!Cause.hasInterruptsOnly(exit.cause)) {
              onEnd(Cause.squash(exit.cause));
            }
          }),
        ),
      );
      return () => {
        stopped = true;
        runFork(Fiber.interrupt(fiber));
      };
    },
  };
  const hub = linkOf(hubContract);
  const peers = new Map<string, HostApi>();
  return Api.of({
    ...(clientsOf(allContractModules, linkOf) as EffectApi<AllContractModule>),
    ...streamsOf<AllContractModule>(linkOf),
    ...runner,
    peerApi: (deviceId) => {
      const known = peers.get(deviceId);
      if (known !== undefined) return known;
      const link = peerLink(hub, deviceId);
      const peer: HostApi = {
        ...(clientsOf(hostModules, () => link) as EffectApi<HostModule>),
        ...streamsOf<HostModule>(() => link),
        ...runner,
      };
      peers.set(deviceId, peer);
      return peer;
    },
  });
});

export const layer = Layer.effect(Api, make);
