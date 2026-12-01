// sm [worktrees] base [<branch> | --clear] [<worktree>]: what the
// worktree's branch is measured against, set, cleared, or shown.
import { baseRefOf } from "@shigomori/contracts/schemas";
import * as Worktrees from "@shigomori/engine/Worktrees";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import { UsageError } from "../errors.ts";
import { resolveWorktree, worktreeFlags } from "../here.ts";
import { emit, out, Output } from "../output.ts";

export const base = Command.make(
  "base",
  {
    ...worktreeFlags,
    clear: Flag.Boolean("clear").pipe(Flag.withDefault(false)),
    args: Argument.String("args").pipe(Argument.variadic()),
  },
  (input) =>
    Effect.gen(function* () {
      const { json, binaryName } = yield* Effect.service(Output);
      const [setTo, names] = input.clear
        ? [null, input.args]
        : [input.args[0], input.args.slice(1)];
      if (names.length > 1) {
        return yield* new UsageError({
          problem: `Usage: ${binaryName} base [<branch> | --clear] [<name>]`,
        });
      }
      const worktrees = yield* Worktrees.Worktrees;
      const located = (yield* resolveWorktree(
        { ...input, ref: Option.fromNullishOr(names[0]) },
        false,
      )).located;
      if (setTo !== undefined) yield* worktrees.setBase(located, setTo);
      if (json) {
        return yield* emit({
          ok: true,
          worktree: yield* worktrees.row(located),
        });
      }
      const row = yield* worktrees.identityRow(located, { primaryRef: true });
      const against = baseRefOf(row);
      yield* out(
        row.isPrimary || row.detached
          ? `${row.name}: no base branch`
          : against === undefined
            ? `${row.name}: no base branch resolves`
            : `${row.name}: based on ${against}`,
      );
    }),
);
