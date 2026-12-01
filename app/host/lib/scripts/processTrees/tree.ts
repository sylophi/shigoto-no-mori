import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

export type Tree = {
  readonly pid: number;
  // A lifecycle script runs in the host's group, so its group must never be
  // signalled.
  readonly ownGroup: boolean;
  // Its close is the hangup and its Ctrl+C the stop where no signal is one.
  readonly terminal?: {
    readonly close: () => void;
    readonly interrupt: () => void;
  };
};

export type Stop = {
  // An interactive shell ignores a stop but ends on a hangup.
  readonly how: "stop" | "hangup";
  readonly graceMs: number;
  readonly endMs: number;
  readonly exited: Effect.Effect<unknown>;
  readonly name: string;
};

export const exitedWithin = (exited: Effect.Effect<unknown>, ms: number) =>
  exited.pipe(
    Effect.timeoutOption(Duration.millis(ms)),
    Effect.map(Option.isSome),
  );
