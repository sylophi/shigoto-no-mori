import { mirrorContract } from "@shigomori/contracts/modules/mirror";
import { worktreeDataContract } from "@shigomori/contracts/modules/worktreeData";
import type { LinkChannels } from "@shigomori/contracts/link";
import { syncContract } from "@shigomori/contracts/modules/sync";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import { effectClient } from "@shared/ipc/effectClient";
import * as Context from "effect/Context";
import {
  type CallFailure,
  callFailureOf,
  refusalNamed,
} from "@shigomori/contracts/errors";
import {
  callOf,
  channelOf,
  type ContractModule,
} from "@shigomori/contracts/contract";
import type { HubStatus } from "@shigomori/contracts/modules/hub";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import type {
  EffectClient,
  ViewInput,
  ViewKeys,
  ViewValue,
} from "@shigomori/contracts/types";

export type PeerChannels = () => Promise<Pick<LinkChannels, "attach" | "has">>;

export type PeerCalls<M extends ContractModule> = {
  readonly [K in keyof EffectClient<M>]: EffectClient<M>[K] extends (
    ...args: infer A
  ) => Effect.Effect<infer R, unknown>
    ? (...args: A) => Effect.Effect<R, CallFailure>
    : never;
};

export class PeerReach extends Context.Service<
  PeerReach,
  {
    readonly calls: <M extends ContractModule>(
      contract: M,
      deviceId: string,
    ) => PeerCalls<M>;
    readonly watch: (
      deviceId: string,
      channel: string,
      input: unknown,
    ) => Stream.Stream<unknown, unknown>;
    readonly channels: (deviceId: string) => PeerChannels;
    readonly admissions: Stream.Stream<string>;
    readonly admits: (deviceId: string) => boolean;
  }
>()("sm/host/PeerReach") {}

export const make = (reach: {
  readonly invoke: (
    deviceId: string,
    channel: string,
    input: unknown,
  ) => Effect.Effect<unknown, unknown>;
  readonly watch: PeerReach["Service"]["watch"];
  readonly channelsFor: (deviceId: string) => PeerChannels;
  readonly admissions?: Stream.Stream<string>;
  readonly admits?: (deviceId: string) => boolean;
}): PeerReach["Service"] =>
  PeerReach.of({
    admissions: reach.admissions ?? Stream.never,
    admits: reach.admits ?? (() => true),
    calls: <M extends ContractModule>(contract: M, deviceId: string) => {
      const calls = effectClient(contract, {
        call: (channel, input) =>
          reach
            .invoke(deviceId, channel, input)
            .pipe(
              Effect.mapError((error) =>
                refusalNamed(callFailureOf(error), deviceId),
              ),
            ),
      });
      // oxlint-disable-next-line shigomori/no-double-cast -- each call fails only as the CallFailure mapped above
      return calls as unknown as PeerCalls<M>;
    },
    watch: reach.watch,
    channels: reach.channelsFor,
  });

export const makeAdmissions = Effect.map(
  PubSub.unbounded<string>(),
  (admissions) => {
    let admitted = new Set<string>();
    return {
      note: (
        status: Pick<
          HubStatus,
          "peerAppVersions" | "peerAcceptsCommands" | "peerSharesData"
        >,
      ) => {
        const now = new Set(
          Object.keys(status.peerAppVersions).filter(
            (peer) =>
              status.peerAcceptsCommands[peer] === true &&
              status.peerSharesData[peer] === true,
          ),
        );
        for (const peer of now) {
          if (!admitted.has(peer)) PubSub.publishUnsafe(admissions, peer);
        }
        admitted = now;
      },
      admissions: Stream.fromPubSub(admissions),
      admits: (peer: string) => admitted.has(peer),
    };
  },
);

export const peerEffects = <M extends ContractModule>(
  contract: M,
  deviceId: string,
): PeerEffects<M> =>
  new Proxy({} as PeerEffects<M>, {
    get:
      (_, method: string) =>
      (...args: unknown[]) =>
        Effect.flatMap(PeerReach, (reach) => {
          const call: unknown = Reflect.get(
            reach.calls(contract, deviceId),
            method,
          );
          return typeof call === "function"
            ? (call(...args) as Effect.Effect<unknown, CallFailure>)
            : Effect.die(new Error(`no call ${method} on the peer`));
        }),
  });

export type PeerEffects<M extends ContractModule> = {
  readonly [K in keyof PeerCalls<M>]: PeerCalls<M>[K] extends (
    ...args: infer A
  ) => Effect.Effect<infer R, CallFailure>
    ? (...args: A) => Effect.Effect<R, CallFailure, PeerReach>
    : never;
};

// Ending the stream interrupts the view's run on the peer.
export const peerView = <M extends ContractModule, K extends ViewKeys<M>>(
  contract: M,
  key: K,
  deviceId: string,
  input: ViewInput<M, K>,
) =>
  Stream.unwrap(
    Effect.map(
      PeerReach,
      (reach) =>
        reach.watch(
          deviceId,
          channelOf(callOf(contract, key)),
          input,
        ) as Stream.Stream<ViewValue<M, K>, unknown>,
    ),
  ).pipe(
    Stream.mapError((error) => refusalNamed(callFailureOf(error), deviceId)),
  );

export const peerSyncFor = (deviceId: string) =>
  peerEffects(syncContract, deviceId);
export const peerMirrorFor = (deviceId: string) =>
  peerEffects(mirrorContract, deviceId);
export const peerWorktreesFor = (deviceId: string) =>
  peerEffects(worktreesContract, deviceId);
export const peerWorktreeDataFor = (deviceId: string) =>
  peerEffects(worktreeDataContract, deviceId);

export const peerChannelsFor = (deviceId: string) =>
  Effect.flatMap(PeerReach, (reach) =>
    Effect.tryPromise({
      try: () => reach.channels(deviceId)(),
      catch: callFailureOf,
    }),
  );

// Read the root path from the peer's own worktree list rather than trusting
// caller input.
export const peerWorktree = (
  deviceId: string,
  projectId: string,
  worktreeId: string,
) =>
  Effect.map(peerWorktreesFor(deviceId).list({ projectId }), (worktrees) =>
    worktrees.find((worktree) => worktree.id === worktreeId),
  );
