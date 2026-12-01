import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import type { ContractCall } from "@shigomori/contracts/contract";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { Link } from "@shared/ipc/transport";
import { type PortEnds, portSocket } from "./portSocket";
import { rpcLink } from "./rpcTransport";
import { flatClient, quietProtocol } from "@shigomori/engine/rpcClient";

type ContractGroup = RpcGroup.Any & {
  readonly requests: ReadonlyMap<string, ContractCall>;
};

export const portLink = Effect.fnUntraced(function* (
  ends: PortEnds,
  group: ContractGroup,
): Effect.fn.Return<Link, never, Scope.Scope> {
  const protocol = yield* quietProtocol(
    yield* Socket.fromWebSocket(Effect.succeed(portSocket(ends))),
  );
  const client = yield* flatClient(group, protocol);
  return yield* rpcLink({ client, group, local: true });
});

export function openPortLink(
  ends: PortEnds,
  group: ContractGroup,
): Promise<Link> {
  return Effect.runPromise(
    portLink(ends, group).pipe(Scope.provide(Scope.makeUnsafe())),
  );
}
