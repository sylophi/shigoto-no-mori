// Nothing here dials: a call that lands on no session rejects. A refusal
// is named for the peer, which the peer itself never sends. What the
// peer answers comes decoded already by the side holding the session.
import { refusalNamed } from "@shigomori/contracts/errors";
import type { HubPeerPush } from "@shigomori/contracts/modules/hub";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Link } from "@shared/ipc/transport";

// A void contract input crosses the bridge as an absent field.
const hop = (deviceId: string, channel: string, input: unknown) =>
  input === undefined ? { deviceId, channel } : { deviceId, channel, input };

export function peerLink(hub: Link, deviceId: string): Link {
  return {
    call: (channel, input) =>
      hub
        .call("hub:invokePeer", hop(deviceId, channel, input))
        .pipe(Effect.mapError((error) => refusalNamed(error, deviceId))),
    view: (channel, input) =>
      hub
        .view("hub:watchPeer", hop(deviceId, channel, input))
        .pipe(Stream.mapError((error) => refusalNamed(error, deviceId))),
    pushes: (channel) =>
      hub.pushes("hub:peerPush").pipe(
        Stream.filter((push) => {
          const { deviceId: from, channel: on } = push as HubPeerPush;
          return from === deviceId && on === channel;
        }),
        Stream.map((push) => (push as HubPeerPush).payload),
      ),
  };
}
