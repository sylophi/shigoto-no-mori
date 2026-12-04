// Callers tell these apart by tag, never by message text.
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function errorCodeOf(error: unknown): string | undefined {
  return Predicate.hasProperty(error, "code") && typeof error.code === "string"
    ? error.code
    : undefined;
}

export class UnknownProjectError extends Schema.TaggedError<UnknownProjectError>()(
  "UnknownProjectError",
  { projectId: Schema.String },
) {
  get documentCode(): string {
    return "unknown-project";
  }

  override get message(): string {
    return `Unknown project: ${this.projectId}`;
  }
}

export class UnknownWorktreeError extends Schema.TaggedError<UnknownWorktreeError>()(
  "UnknownWorktreeError",
  { worktreeId: Schema.String },
) {
  get documentCode(): string {
    return "unknown-worktree";
  }

  override get message(): string {
    return `Unknown worktree: ${this.worktreeId}`;
  }
}

export class UnknownTerminalError extends Schema.TaggedError<UnknownTerminalError>()(
  "UnknownTerminalError",
  { terminalId: Schema.String },
) {
  override get message(): string {
    return "That terminal is closed.";
  }
}

export const isUnknownTerminalError = Schema.is(UnknownTerminalError);

export const isEntityGoneError = Schema.is(
  Schema.Union([UnknownProjectError, UnknownWorktreeError]),
);

// Not a toast: a peer's page stays mounted through a session blip, and
// every query under it fails this way until the keeper redials.
export class NoDirectConnectionError extends Schema.TaggedError<NoDirectConnectionError>()(
  "NoDirectConnectionError",
  { deviceId: Schema.String, reason: Schema.optional(Schema.String) },
) {
  override get message(): string {
    const reason = this.reason === undefined ? "" : ` (${this.reason})`;
    return `no direct connection to ${this.deviceId}${reason}`;
  }
}

export const isNoDirectConnectionError = Schema.is(NoDirectConnectionError);

export class ConvertRefusedError extends Schema.TaggedError<ConvertRefusedError>()(
  "ConvertRefusedError",
  { refusal: Schema.Literals(["uncommitted-changes", "status-unreadable"]) },
) {
  override get message(): string {
    return this.refusal === "uncommitted-changes"
      ? "Converting would wipe this worktree's uncommitted changes. Convert again to wipe them."
      : "This worktree's status couldn't be read, so it may hold changes converting would wipe. Convert again to wipe whatever is there.";
  }
}

export const isConvertRefusedError = Schema.is(ConvertRefusedError);

export class WorktreeSettingUpError extends Schema.TaggedError<WorktreeSettingUpError>()(
  "WorktreeSettingUpError",
  {},
) {
  override get message(): string {
    return "This worktree is still being set up. Try again once setup finishes.";
  }
}

export const isWorktreeSettingUpError = Schema.is(WorktreeSettingUpError);

export class BranchNotMergedError extends Schema.TaggedError<BranchNotMergedError>()(
  "BranchNotMergedError",
  // The tip git found unmerged, which a forced delete then sends back.
  { branch: Schema.String, tip: Schema.String },
) {
  override get message(): string {
    return `Branch '${this.branch}' has unmerged commits.`;
  }
}

export const isBranchNotMergedError = Schema.is(BranchNotMergedError);

// Both the rebase and the merge were aborted, so the worktree is unchanged.
export class SyncConflictsError extends Schema.TaggedError<SyncConflictsError>()(
  "SyncConflictsError",
  { ref: Schema.String },
) {
  override get message(): string {
    return `${this.ref} conflicts with this branch, so nothing changed.`;
  }
}

export const isSyncConflictsError = Schema.is(SyncConflictsError);

export class CommandRefusedError extends Schema.TaggedError<CommandRefusedError>()(
  "CommandRefusedError",
  // Filled in by the asker. The refusing peer sends none.
  { deviceId: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return "this device is not permitted to run commands on the remote machine";
  }
}

export const isCommandRefusedError = Schema.is(CommandRefusedError);

export const refusalNamed = <E>(
  error: E,
  deviceId: string,
): E | CommandRefusedError =>
  isCommandRefusedError(error) && error.deviceId === undefined
    ? new CommandRefusedError({ deviceId })
    : error;

export class NotSharingError extends Schema.TaggedError<NotSharingError>()(
  "NotSharingError",
  {},
) {
  override get message(): string {
    return "the remote machine does not share with other devices";
  }
}

export const isNotSharingError = Schema.is(NotSharingError);

// A switch on that device that may flip back, not a failure.
export const isPeerRefusal = (error: unknown): boolean =>
  isCommandRefusedError(error) || isNotSharingError(error);

export class ChannelRefusedError extends Schema.TaggedError<ChannelRefusedError>()(
  "ChannelRefusedError",
  {
    reason: Schema.Literals([
      "no-byte-channels",
      "channel-taken",
      "too-many-conns",
    ]),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export const isChannelRefusedError = Schema.is(ChannelRefusedError);

export class RemoteCallError extends Schema.TaggedError<RemoteCallError>()(
  "RemoteCallError",
  { text: Schema.String, code: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return this.text;
  }
}

// Terminal until one side updates.
export class ProtocolVersionMismatchError extends Schema.TaggedError<ProtocolVersionMismatchError>()(
  "ProtocolVersionMismatchError",
  { hostVersion: Schema.Int, clientVersion: Schema.Int },
) {
  override get message(): string {
    return "This device and the other one run versions of Shigoto no Mori that can't talk to each other. Update both to the same version.";
  }
}

export const isProtocolVersionMismatchError = Schema.is(
  ProtocolVersionMismatchError,
);

export const OutdatedSideSchema = Schema.Literals(["peer", "this"]);
export type OutdatedSide = typeof OutdatedSideSchema.Type;

// Each device by its id, since the refusal is passed on as is to a third
// device.
export class ModuleOutdatedError extends Schema.TaggedError<ModuleOutdatedError>()(
  "ModuleOutdatedError",
  { module: Schema.String, older: Schema.String, newer: Schema.String },
) {
  override get message(): string {
    return "The two devices run different versions of Shigoto no Mori. Update the older one to do this.";
  }
}

export const isModuleOutdatedError = Schema.is(ModuleOutdatedError);

// Terminal for the dial: a redial with the same token gets the same answer.
export class LinkRefusedError extends Schema.TaggedError<LinkRefusedError>()(
  "LinkRefusedError",
  {},
) {
  override get message(): string {
    return "the other device refused this connection";
  }
}

export class LinkUnauthenticatedError extends Schema.TaggedError<LinkUnauthenticatedError>()(
  "LinkUnauthenticatedError",
  {},
) {
  override get message(): string {
    return "the device link has not said hello yet";
  }
}

// Nothing retries it before `retryAfterSeconds`, and a write is not replayed.
// Only the account service raises it, so it never reaches an older build over a
// device link.
export class HubRateLimitedError extends Schema.TaggedError<HubRateLimitedError>()(
  "HubRateLimitedError",
  { retryAfterSeconds: Schema.optional(Schema.Number) },
) {
  override get message(): string {
    return this.retryAfterSeconds === undefined
      ? "the hub is rate-limiting this device: try again shortly"
      : `the hub is rate-limiting this device: try again in ${this.retryAfterSeconds} s`;
  }
}

export const isHubRateLimitedError = Schema.is(HubRateLimitedError);

export class HubCredentialRejectedError extends Schema.TaggedError<HubCredentialRejectedError>()(
  "HubCredentialRejectedError",
  {},
) {
  override get message(): string {
    return "The device hub no longer accepts this device's credential.";
  }
}

export class HubDeviceRevokedError extends Schema.TaggedError<HubDeviceRevokedError>()(
  "HubDeviceRevokedError",
  {},
) {
  override get message(): string {
    return "This device was removed from the account.";
  }
}

export class HubUpdateRequiredError extends Schema.TaggedError<HubUpdateRequiredError>()(
  "HubUpdateRequiredError",
  { floor: Schema.Int, error: Schema.String },
) {
  override get message(): string {
    return this.error;
  }
}

// Terminal until the account changes.
export const isHubRefusal = Schema.is(
  Schema.Union([
    HubCredentialRejectedError,
    HubDeviceRevokedError,
    HubUpdateRequiredError,
  ]),
);

export class HubUnreachableError extends Schema.TaggedError<HubUnreachableError>()(
  "HubUnreachableError",
  { detail: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return this.detail === undefined
      ? "the device hub could not be reached"
      : `the device hub could not be reached: ${this.detail}`;
  }
}

export const isHubUnreachableError = Schema.is(HubUnreachableError);

// Every ask answers the same until gh is installed or signed in, so nothing
// retries on its own.
export class GhUnavailableError extends Schema.TaggedError<GhUnavailableError>()(
  "GhUnavailableError",
  { reason: Schema.Literals(["gh-missing", "gh-signed-out"]) },
) {
  override get message(): string {
    return `gh is not ready: ${this.reason}`;
  }
}

export const isGhUnavailableError = Schema.is(GhUnavailableError);

export class ForwardConnectFailedError extends Schema.TaggedError<ForwardConnectFailedError>()(
  "ForwardConnectFailedError",
  { port: Schema.Int, reason: Schema.String },
) {
  override get message(): string {
    return `nothing answered on port ${this.port} there: ${this.reason}`;
  }
}

export const isForwardConnectFailedError = Schema.is(ForwardConnectFailedError);

export class GitOperationInProgressError extends Schema.TaggedError<GitOperationInProgressError>()(
  "GitOperationInProgressError",
  { operation: Schema.String },
) {
  override get message(): string {
    return `a ${this.operation} is in progress`;
  }
}

export const isGitOperationInProgressError = Schema.is(
  GitOperationInProgressError,
);

// A retry's backoff won't outlast this hourly limit.
export class GitHubRateLimitedError extends Schema.TaggedError<GitHubRateLimitedError>()(
  "GitHubRateLimitedError",
  {},
) {
  override get message(): string {
    return "GitHub is rate-limiting requests from this network. Try again later.";
  }
}

export const isGitHubRateLimitedError = Schema.is(GitHubRateLimitedError);

export const ContractErrorSchema = Schema.Union([
  UnknownProjectError,
  UnknownWorktreeError,
  UnknownTerminalError,
  NoDirectConnectionError,
  ConvertRefusedError,
  WorktreeSettingUpError,
  BranchNotMergedError,
  SyncConflictsError,
  CommandRefusedError,
  NotSharingError,
  ProtocolVersionMismatchError,
  ModuleOutdatedError,
  LinkRefusedError,
  LinkUnauthenticatedError,
  ChannelRefusedError,
  HubRateLimitedError,
  HubUnreachableError,
  HubCredentialRejectedError,
  HubDeviceRevokedError,
  HubUpdateRequiredError,
  GhUnavailableError,
  ForwardConnectFailedError,
  GitOperationInProgressError,
  GitHubRateLimitedError,
]);

export const isContractError = Schema.is(ContractErrorSchema);

export const CallFailureSchema = Schema.Union([
  ...ContractErrorSchema.members,
  RemoteCallError,
]);

export const isRemoteCallError = Schema.is(RemoteCallError);

export type CallFailure = typeof CallFailureSchema.Type;

export const callFailureOf = (error: unknown): CallFailure =>
  isContractError(error)
    ? error
    : new RemoteCallError({
        text: errorMessageOf(error),
        code: errorCodeOf(error),
      });
