import type {
  Project,
  ScriptEvent,
  ScriptRunSlot,
} from "@shigomori/contracts/schemas";
import type { ScriptEnvInput } from "@shigomori/contracts/scriptEnv";
import * as Schema from "effect/Schema";
import type { MarkKind } from "./marks";

export class ScriptRefusedError extends Schema.TaggedError<ScriptRefusedError>()(
  "ScriptRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export class WorktreeBusyError extends Schema.TaggedError<WorktreeBusyError>()(
  "WorktreeBusyError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export type Mark = {
  readonly kind: MarkKind;
  readonly busy: string | undefined;
};

export type NotifyScriptEvent = ((payload: ScriptEvent) => void) & {
  // One per window generation or peer socket, so a run's stream can tell a
  // connection that already hears it from a new one.
  connection?: AbortSignal;
};

export type ScriptEnvValues = Omit<ScriptEnvInput, "worktree" | "project">;

export interface RunArgs {
  readonly command: string;
  readonly slot: ScriptRunSlot;
  readonly worktree: {
    readonly id: string;
    readonly name: string;
    readonly branch: string;
    readonly path: string;
  };
  readonly project: Pick<Project, "id" | "path" | "name">;
  readonly scriptEnv: ScriptEnvValues;
  readonly notify: NotifyScriptEvent;
}

export interface RunningScriptWorktree {
  readonly projectId: string;
  readonly worktreeId: string;
  readonly worktreeName: string;
  readonly worktreePath: string;
  readonly scriptCount: number;
}
