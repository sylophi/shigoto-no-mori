import {
  annotation,
  callsOf,
  channelOf,
  type ContractCall,
  type ContractModule,
  type ContractScope,
  Gated,
  inputOf,
  isInvoke,
  isPush,
  outputOf,
  scopeOf,
} from "@shigomori/contracts/contract";
import { callFailureOf, RemoteCallError } from "@shigomori/contracts/errors";
import { allContractModules } from "@shigomori/contracts/allModules";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { HandlerContext, Link } from "@shared/ipc/transport";
import { pushFanOut } from "@shared/remote/rpcTransport";
import { resolvePush } from "@shared/ipc/push";
import { createServed, type Served } from "@shared/ipc/served";
import type { PushKeys, PushProducerPayload } from "@shigomori/contracts/types";
import { NO_STRUCTURAL_STUB, stubValueFor } from "./stubDefaults";

// Theme sync fires on every flip, so stub as void to avoid unhandled rejections
// in browser.
const STUB_ALLOWED = new Set(["window:previewTheme"]);

// Use RemoteCallError so view callers treat unavailability as terminal instead
// of retrying.
const refusal = (channel: string, reason: "unavailable" | "noSafeAnswer") =>
  new RemoteCallError({
    text:
      reason === "unavailable"
        ? `${channel} is not available in the browser`
        : `${channel} has no safe empty answer in the browser`,
  });

export type LocalRegistrar = {
  served: Served<HandlerContext, unknown>;
  link: Link;
  push: <M extends ContractModule, K extends PushKeys<M>>(
    module: M,
    key: K,
    payload: PushProducerPayload<M, K>,
  ) => void;
};

export function invokeIndexFor(
  scope?: ContractScope,
  views = false,
): Map<string, ContractCall> {
  const index = new Map<string, ContractCall>();
  for (const module of allContractModules) {
    if (scope !== undefined && scopeOf(module) !== scope) continue;
    for (const call of callsOf(module)) {
      if (isInvoke(call) || (views && !isPush(call))) {
        index.set(channelOf(call), call);
      }
    }
  }
  return index;
}

export function createLocalRegistrar(options: {
  readonly validateOutputs: boolean;
}): LocalRegistrar {
  const served = createServed<HandlerContext, unknown>({
    failure: (error) => error,
  });
  const fanOut = pushFanOut();
  const invokeIndex = invokeIndexFor();
  const callIndex = invokeIndexFor(undefined, true);
  type FallbackVerdict = { stub: unknown } | { refusal: RemoteCallError };
  const verdictCache = new Map<string, FallbackVerdict>();

  function fallbackVerdict(
    channel: string,
    call: ContractCall,
  ): FallbackVerdict {
    const allowlisted = STUB_ALLOWED.has(channel);
    // Fail closed: only a call annotated gated:false gets a stub, so a mutation
    // or an unclassified channel never reports success on the web.
    if (annotation(call, Gated) !== false && !allowlisted) {
      return { refusal: refusal(channel, "unavailable") };
    }
    const stub = stubValueFor(outputOf(call), { fabricateArms: false });
    if (stub === NO_STRUCTURAL_STUB) {
      return { refusal: refusal(channel, "noSafeAnswer") };
    }
    return { stub };
  }

  const push: LocalRegistrar["push"] = (module, key, payload) => {
    const resolved = resolvePush(module, key, payload);
    fanOut.emit(resolved.channel, resolved.payload);
  };

  const pageLifetime = new AbortController();
  const context: HandlerContext = {
    notifier: (module, key) => (payload) => push(module, key, payload),
    connection: pageLifetime.signal,
  };

  const link: Link = {
    call(channel, input) {
      const call = invokeIndex.get(channel);
      if (call === undefined) {
        return Effect.die(
          new Error(`no handler and no contract entry for channel ${channel}`),
        );
      }
      // In-page calls bypass RPC serialization, so decode input here.
      const handler = served.invokeOf(call);
      if (handler !== undefined) {
        return Effect.flatMap(
          Effect.try({
            try: () => Schema.decodeUnknownSync(inputOf(call))(input),
            catch: callFailureOf,
          }),
          (decoded) =>
            options.validateOutputs
              ? Effect.tap(handler(decoded, context), (answer) =>
                  Effect.try({
                    try: () => Schema.encodeUnknownSync(outputOf(call))(answer),
                    catch: callFailureOf,
                  }),
                )
              : handler(decoded, context),
        );
      }
      let verdict = verdictCache.get(channel);
      if (verdict === undefined) {
        verdict = fallbackVerdict(channel, call);
        verdictCache.set(channel, verdict);
      }
      return "refusal" in verdict
        ? Effect.fail(verdict.refusal)
        : Effect.succeed(verdict.stub);
    },
    pushes: fanOut.pushes,
    view(channel, input) {
      const call = callIndex.get(channel);
      const view = call === undefined ? undefined : served.viewOf(call);
      if (call === undefined || view === undefined) {
        return Stream.fail(refusal(channel, "unavailable"));
      }
      return Stream.unwrap(
        Effect.map(
          Effect.try({
            try: () => Schema.decodeUnknownSync(inputOf(call))(input),
            catch: callFailureOf,
          }),
          view,
        ),
      );
    },
  };

  return { served, link, push };
}
