import { adoptedDirName } from "@shigomori/contracts/predicates/worktreeDirName";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Git from "../Git.ts";
import * as Registry from "../Registry.ts";
import { type Located, type Reporter, WorktreeRefused } from "./documents.ts";
import type { ListingArea } from "./listing.ts";
import type { CreatingArea } from "./creating.ts";
import type { RemovingArea } from "./removing.ts";
import type { KeptArea } from "./kept.ts";

export const makeAdopting = ({
  listing,
  creating,
  removing,
  kept,
}: {
  readonly listing: ListingArea;
  readonly creating: CreatingArea;
  readonly removing: RemovingArea;
  readonly kept: KeptArea;
}) =>
  Effect.gen(function* () {
    const registry = yield* Registry.Registry;
    const git = yield* Git.Git;
    const { projectSettings } = listing;
    const { provision, createLifecycle, addWorktree } = creating;
    const { requireClean, removeCheckout } = removing;

    const adopt = Effect.fn("Worktrees.adopt")(function* (
      located: Located,
      options: { readonly force: boolean },
      reporter: Reporter,
    ) {
      const { project, worktree } = located;
      if (worktree.isPrimary) {
        return yield* new WorktreeRefused({
          reason: "adopt-primary",
          subject: "",
        });
      }
      if (!worktree.isExternal) {
        return yield* new WorktreeRefused({
          reason: "adopt-managed",
          subject: "",
        });
      }
      // git refuses to remove a locked checkout, which would leave both behind.
      if (worktree.locked) {
        return yield* new WorktreeRefused({
          reason: "adopt-locked",
          subject: worktree.path,
        });
      }
      const clean = requireClean(worktree, options.force, "adopt", "adopting");
      yield* clean;
      const name = adoptedDirName(worktree);
      // Create the replacement before removing the original so a crash never
      // leaves zero checkouts.
      const adopted = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const added = yield* addWorktree(project, {
            name,
            branch: "",
            base: worktree.branch,
            checkout: true,
            clone: true,
            replacing: worktree.id,
          });
          // Only remove the replacement on rollback if the original still holds
          // the same HEAD.
          const takeBack = Effect.gen(function* () {
            const [held, tip] = yield* Effect.all([
              git.verifyRev(worktree.path, "HEAD").pipe(Effect.option),
              git.verifyRev(added.made.path, "HEAD").pipe(Effect.option),
            ]);
            if (
              Option.isSome(held) &&
              Option.isSome(tip) &&
              held.value === tip.value
            ) {
              yield* Effect.ignore(
                removeCheckout(project.path, added.made.path, true),
              );
            }
          });
          // Re-check cleanliness after creating the replacement since forced
          // removal skips git's check.
          yield* clean.pipe(Effect.onError(() => takeBack));
          // Ensure no commits landed in the original while adopting, otherwise
          // keep both checkouts.
          const [original, replacement] = yield* Effect.all([
            git.verifyRev(worktree.path, "HEAD").pipe(Effect.option),
            git.verifyRev(added.made.path, "HEAD").pipe(Effect.option),
          ]);
          if (
            Option.isNone(original) ||
            Option.isNone(replacement) ||
            original.value !== replacement.value
          ) {
            return yield* new WorktreeRefused({
              reason: "adopt-moved",
              subject: worktree.path,
            });
          }
          yield* removeCheckout(project.path, worktree.path, true).pipe(
            Effect.onError(() => takeBack),
          );
          yield* registry.setMark("shelved", worktree.id, false);
          if (added.made.id !== worktree.id) {
            yield* kept
              .rekey(project, worktree.id, added.made.id, {
                moved: { fromPath: worktree.path, toPath: added.made.path },
              })
              .pipe(
                Effect.catchTag("CaptureNotCarried", (error) =>
                  Effect.logWarning(error.message),
                ),
              );
          }
          return added;
        }),
      );
      return yield* createLifecycle(
        project,
        adopted,
        Effect.succeed(""),
        false,
        reporter,
      );
    });

    const setup = Effect.fn("Worktrees.setup")(function* (
      located: Located,
      reporter: Reporter,
    ) {
      const { settings } = yield* projectSettings(located.project);
      const outcome = yield* provision(
        located.project,
        located.worktree,
        settings,
        false,
        reporter,
      );
      if (outcome.ran.length > 0) {
        yield* reporter.report({ event: "phase", phase: "idle" });
      }
      return outcome;
    });
    return { adopt, setup };
  });
