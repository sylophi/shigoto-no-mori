import { hubContract } from "@shigomori/contracts/modules/hub";
import {
  type SharedSettingsDoc,
  SharedSettingsDocSchema,
} from "@shigomori/contracts/schemas";
import { exchangeSharedSettings } from "@shigomori/contracts/sharedSettings";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SharedSettings from "@shigomori/engine/SharedSettings";
import * as HostPushes from "@host/lib/HostPushes";
import * as SharedSettingsStore from "@host/lib/sharedSettings/store";
import { hubHandlers } from "@host/process/wires";

const decodeDoc = Schema.decodeUnknownPromise(SharedSettingsDocSchema);

const peerDoc = (deviceId: string, channel: string, input?: unknown) =>
  Effect.runPromise(hubHandlers().invokeOnPeer(deviceId, channel, input)).then(
    decodeDoc,
  );

export const followSharedSettings = Layer.effectDiscard(
  Effect.gen(function* () {
    const run =
      yield* FiberSet.makeRuntimePromise<SharedSettings.SharedSettings>();
    const mergeHere = (doc: SharedSettingsDoc) =>
      run(SharedSettingsStore.merge(doc));

    const peerPushes = yield* HostPushes.payloads(hubContract, "peerPush");
    yield* peerPushes.pipe(
      Stream.filter((push) => push.channel === "sharedSettings:changed"),
      Stream.runForEach((push) =>
        Effect.sync(() => {
          decodeDoc(push.payload)
            .then(mergeHere)
            .catch(() => {});
        }),
      ),
      Effect.forkScoped,
    );

    // Keys in peerAppVersions represent peers with an active session.
    let landed = new Set<string>();
    const statuses = yield* HostPushes.payloads(hubContract, "statusChanged");
    yield* statuses.pipe(
      Stream.runForEach(({ peerAppVersions }) =>
        Effect.sync(() => {
          const now = new Set(Object.keys(peerAppVersions));
          for (const deviceId of now) {
            if (landed.has(deviceId)) continue;
            exchangeSharedSettings(
              { merge: ({ doc }) => mergeHere(doc) },
              {
                read: () => peerDoc(deviceId, "sharedSettings:read"),
                merge: (input) =>
                  peerDoc(deviceId, "sharedSettings:merge", input),
              },
            ).catch(() => {});
          }
          landed = now;
        }),
      ),
      Effect.forkScoped,
    );
  }),
);
