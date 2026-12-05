// The device keeps its shared settings in step with its peers: it exchanges
// them once with each peer whose session lands, and merges what a peer
// announces. Its windows only write.
import { callOf, channelOf, payloadOf } from "@shigomori/contracts/contract";
import type { HubStatus } from "@shigomori/contracts/modules/hub";
import { sharedSettingsContract } from "@shigomori/contracts/modules/sharedSettings";
import type { SharedSettingsDoc } from "@shigomori/contracts/schemas";
import { sharedSettingsAhead } from "@shigomori/contracts/sharedSettings";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { effectClient } from "@shared/ipc/effectClient";
import type { HubHandlers } from "./bridgeHandlers";

const CHANGED = callOf(sharedSettingsContract, "changed");
const decodeChanged = Schema.decodeUnknownEffect(payloadOf(CHANGED));

export type LocalSharedSettings = {
  readonly merge: (
    doc: SharedSettingsDoc,
  ) => Effect.Effect<SharedSettingsDoc, unknown>;
};

export const follow = (
  local: LocalSharedSettings,
  hub: Pick<HubHandlers, "invokeOnPeer">,
): Effect.Effect<
  {
    readonly statusChanged: (status: HubStatus) => void;
    readonly pushed: (channel: string, payload: unknown) => void;
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const run = yield* FiberSet.makeRuntime<never>();

    // A peer that grants no commands refuses the merge, and catches up by
    // reading this device when its own session lands.
    const exchange = Effect.fnUntraced(function* (deviceId: string) {
      const peer = effectClient(sharedSettingsContract, {
        call: (channel, input) => hub.invokeOnPeer(deviceId, channel, input),
      });
      const held = yield* peer.read();
      const ahead = sharedSettingsAhead(yield* local.merge(held), held);
      if (Object.keys(ahead.entries).length > 0) {
        yield* peer.merge({ doc: ahead });
      }
    });

    let landed: ReadonlySet<string> = new Set();
    return {
      statusChanged: (status) => {
        const sessions = new Set(
          Object.keys(status.peerAppVersions).filter(
            (deviceId) => status.peerSharesData[deviceId] !== false,
          ),
        );
        for (const deviceId of sessions) {
          if (!landed.has(deviceId)) run(Effect.ignore(exchange(deviceId)));
        }
        landed = sessions;
      },
      // Always merged, echoes too, so a reset copy refills.
      pushed: (channel, payload) => {
        if (channel !== channelOf(CHANGED)) return;
        run(Effect.ignore(Effect.flatMap(decodeChanged(payload), local.merge)));
      },
    };
  });
