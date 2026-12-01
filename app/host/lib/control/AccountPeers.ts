import { ControlError } from "@shigomori/contracts/modules/control";
import { messageOf } from "@shigomori/engine/errorDocument";
import {
  type CallFailure,
  HubCredentialRejectedError,
  type HubRateLimitedError,
  HubUpdateRequiredError,
  isHubRateLimitedError,
  isHubRefusal,
} from "@shigomori/contracts/errors";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { answerWithin } from "@shigomori/engine/liveness";
import { byHostKind } from "@shigomori/engine/platform";
import * as Schema from "effect/Schema";
import { BLOCKED } from "@shared/hub/directPlane";

export type DirectPeer = {
  readonly sharesData: boolean;
  readonly acceptsCommands: boolean;
};

export class AccountUnreachableError extends Schema.TaggedError<AccountUnreachableError>()(
  "AccountUnreachableError",
  { reason: Schema.String },
) {
  override get message(): string {
    return `Couldn't reach your account to find your devices (${this.reason}). Check the network, then try again.`;
  }
}

export class AccountPeers extends Context.Service<
  AccountPeers,
  {
    readonly listDevices: Effect.Effect<
      DeviceInfo[],
      ControlError | AccountUnreachableError | HubRateLimitedError
    >;
    // The command switch, as the account page flips it. Refused signed out.
    readonly setAcceptsCommands: (
      enabled: boolean,
    ) => Effect.Effect<void, CallFailure>;
    // Only devices with a direct session up, the only ones a call can reach.
    readonly directPeers: Effect.Effect<Readonly<Record<string, DirectPeer>>>;
  }
>()("sm/host/AccountPeers") {}

const ACCOUNT_READ_SECONDS = 15;

// A hub that takes the read and never answers ends as the account out of reach.
export const withinAccountRead = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  answerWithin(read, ACCOUNT_READ_SECONDS * 1_000).pipe(
    Effect.flatMap((answered): Effect.Effect<A, E | AccountUnreachableError> =>
      Option.isSome(answered)
        ? answered.value
        : Effect.fail(
            new AccountUnreachableError({
              reason: `it didn't answer in ${ACCOUNT_READ_SECONDS} s`,
            }),
          ),
    ),
  );

export const signedOut = () =>
  new ControlError(
    "signed-out",
    `This device isn't signed in to an account, so it has no other devices to reach. ${byHostKind(
      {
        app: "Sign in from the app first.",
        headless: "Sign in first (`login`).",
      },
    )}`,
  );

const sentenceOf = (words: string) =>
  `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

const signInAgain = () =>
  byHostKind({
    app: "Sign in again from the app.",
    headless: "Sign in again (`login`).",
  });

export function listDevicesFailure(
  error: unknown,
): ControlError | AccountUnreachableError | HubRateLimitedError {
  if (isHubRateLimitedError(error)) return error;
  if (Predicate.isTagged(error, "NotEnrolled")) return signedOut();
  if (error instanceof HubUpdateRequiredError) {
    return new ControlError(
      "device-blocked",
      sentenceOf(BLOCKED["update-required"]),
    );
  }
  if (error instanceof HubCredentialRejectedError) {
    return new ControlError(
      "signed-out",
      `${sentenceOf(BLOCKED.refused)} ${signInAgain()}`,
    );
  }
  return isHubRefusal(error)
    ? new ControlError(
        "signed-out",
        `This device's access to the account was removed. ${signInAgain()}`,
      )
    : new AccountUnreachableError({ reason: messageOf(error) });
}
