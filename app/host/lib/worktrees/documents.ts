import { listed, plural, pluralize } from "@shigomori/contracts/words";
import {
  type ScriptEvent,
  ScriptEventSchema,
  type Worktree,
} from "@shigomori/contracts/schemas";
import type * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scripts from "../Scripts";
import * as Views from "../Views";

export const listView = (projectId: string) => `worktrees:watch:${projectId}`;

// A change shows what it left before it answers (EFFECT.md, section 10): its
// row goes into the project's list as a hint. A removal or a move lays it
// before its hold ends, so no list between the two shows the old row free.
export const showRow = (row: Worktree, replaces = row.id) =>
  Views.put<readonly Worktree[]>(listView(row.projectId), (list) => {
    const at = list.findIndex((w) => w.id === row.id || w.id === replaces);
    return at === -1 ? [...list, row] : list.with(at, row);
  });

export const dropRows = (projectId: string, ids: readonly string[]) =>
  Views.put<readonly Worktree[]>(listView(projectId), (list) =>
    list.filter((w) => !ids.includes(w.id)),
  );

const counted = (n: number, noun: string) =>
  n === 0 ? [] : [pluralize(n, noun)];

export class RunningWorkError extends Schema.TaggedError<RunningWorkError>()(
  "RunningWorkError",
  {
    verb: Schema.Literals(["move", "rename"]),
    name: Schema.String,
    scripts: Schema.Natural,
    terminals: Schema.Natural,
  },
) {
  override get message(): string {
    const running = [
      ...counted(this.scripts, "script"),
      ...counted(this.terminals, "terminal"),
    ];
    const total = this.scripts + this.terminals;
    return `Can't ${this.verb} ${this.name} while ${listed(running)} ${plural(total, "is", "are")} running there. Stop ${plural(total, "it", "them")} first.`;
  }
}

// The session on the other device holds a mirror's copy by its path-derived
// id, which a move would hand to whatever is made at the old folder next.
export class MirroredCopyError extends Schema.TaggedError<MirroredCopyError>()(
  "MirroredCopyError",
  { verb: Schema.Literals(["move", "rename"]) },
) {
  override get message(): string {
    return `This worktree is a mirror's copy. ${this.verb === "move" ? "Move" : "Rename"} the original instead.`;
  }
}

export class ScriptsRunningError extends Schema.TaggedError<ScriptsRunningError>()(
  "ScriptsRunningError",
  { scripts: Schema.Natural },
) {
  override get message(): string {
    return `${pluralize(this.scripts, "script")} ${plural(this.scripts, "is", "are")} still running there.`;
  }
}

export class NotMirrorCopyError extends Schema.TaggedError<NotMirrorCopyError>()(
  "NotMirrorCopyError",
  { path: Schema.String },
) {
  override get message(): string {
    return `${this.path} isn't marked as a mirror's copy, so it was kept (the copy may have been renamed)`;
  }
}

const decodeScriptEvent = Schema.decodeUnknownSync(ScriptEventSchema);

export function scriptEventOf(
  event: Extract<EngineWorktrees.WorktreeEvent, { event: "script" }>,
): ScriptEvent {
  const { event: _event, ...scriptEvent } = event;
  return decodeScriptEvent(scriptEvent);
}

export const bookingScripts = <A, E, R>(
  scripts: Scripts.Scripts["Service"],
  use: (reporter: EngineWorktrees.Reporter) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    scripts.lifecycleRuns,
    (runs) =>
      use({
        report: (event) =>
          Effect.sync(() => {
            if (event.event === "script") runs.forward(scriptEventOf(event));
          }),
        color: true,
      }),
    (runs) => Effect.sync(runs.end),
  );
