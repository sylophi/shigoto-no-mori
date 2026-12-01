import type {
  MirrorDaemonStatus,
  MirrorEvent,
  MirrorEventKind,
  MirrorGitStatus,
  MirrorSessionRaw,
} from "@shigomori/contracts/modules/mirror";
import type { ExpectedHead } from "@shigomori/contracts/schemas";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export type MirrorCreateInput = {
  localRoot: string;
  deviceId: string;
  projectId: string;
  worktreeId: string;
  remoteRoot: string;
  name: string;
  localWorktreeId: string;
  labels: Record<string, string>;
  ignores: readonly string[];
  // Absent means two-way mirror.
  direction?: "pull" | "push" | "replica";
};

export class MirrorError extends Schema.TaggedError<MirrorError>()(
  "MirrorError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export class MirrorEngine extends Context.Service<
  MirrorEngine,
  {
    readonly status: Effect.Effect<MirrorDaemonStatus>;
    readonly failure: Effect.Effect<string | undefined>;
    readonly sessions: Effect.Effect<readonly MirrorSessionRaw[]>;
    readonly fresh: Effect.Effect<boolean>;
    readonly create: (
      input: MirrorCreateInput,
    ) => Effect.Effect<string, MirrorError>;
    readonly recreate: (
      session: string,
      input: MirrorCreateInput,
    ) => Effect.Effect<string, MirrorError>;
    readonly terminate: (session: string) => Effect.Effect<void, MirrorError>;
    readonly pause: (session: string) => Effect.Effect<void, MirrorError>;
    readonly resume: (session: string) => Effect.Effect<void, MirrorError>;
    readonly gitStatus: (session: string) => MirrorGitStatus | undefined;
    readonly refreshGit: (
      session: string,
    ) => Effect.Effect<MirrorGitStatus | "timed-out" | undefined>;
    readonly copyHead: (session: string) => ExpectedHead | undefined;
    readonly history: (localWorktreeId: string) => readonly MirrorEvent[];
    readonly noteEvent: (
      localWorktreeId: string,
      kind: MirrorEventKind,
      detail: string,
    ) => void;
    readonly forgetHistory: (localWorktreeId: string) => void;
    readonly moveHistory: (from: string, to: string) => void;
    readonly leaveAccount: Effect.Effect<void>;
  }
>()("sm/host/MirrorEngine") {}
