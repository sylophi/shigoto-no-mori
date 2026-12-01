import type { ScriptRunSlot } from "@shigomori/contracts/schemas";
import type * as Lifecycle from "@shigomori/engine/Lifecycle";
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

export interface RunArgs {
  readonly command: string;
  readonly slot: ScriptRunSlot;
  readonly context: Lifecycle.ScriptContext;
}

export interface RunningScriptWorktree {
  readonly projectId: string;
  readonly worktreeId: string;
  readonly worktreeName: string;
  readonly worktreePath: string;
  readonly scriptCount: number;
}
