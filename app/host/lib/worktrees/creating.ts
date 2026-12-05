import {
  ConvertRefusedError,
  type UnknownProjectError,
  type UnknownWorktreeError,
} from "@shigomori/contracts/errors";
import type {
  CreatePhase,
  CreateWorktreeResult,
  Worktree,
  WorktreeCarryOverComplete,
} from "@shigomori/contracts/schemas";
import { codeOf } from "@shigomori/engine/errorDocument";
import * as Git from "@shigomori/engine/Git";
import type { CheckoutConfig } from "@shigomori/engine/gitIndex";
import type * as Registry from "@shigomori/engine/Registry";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { log } from "@shared/log";
import * as Engine from "../Engine";
import { findProject, findProjectAndWorktree, hostWorktree } from "../projects";
import * as Scripts from "../Scripts";
import { scriptEventOf } from "./documents";

export type CreateNotifiers = {
  readonly notifyCreated?: (worktree: Worktree) => void;
  readonly notifyPhase?: (phase: CreatePhase) => void;
  readonly notifyCarryOverComplete: (
    payload: WorktreeCarryOverComplete,
  ) => void;
};

export type CreateInput = {
  readonly projectId: string;
  readonly worktreeName?: string | undefined;
  readonly branchName?: string | undefined;
  readonly base?: string | undefined;
  readonly checkout?: boolean | undefined;
  readonly cloneFiles?: boolean | undefined;
  readonly skipSetup?: boolean | undefined;
  readonly ignoredFilesFollow?: readonly string[] | undefined;
  readonly checkoutConfig?: CheckoutConfig | undefined;
};

export type CreateFailure =
  | ConvertRefusedError
  | UnknownProjectError
  | UnknownWorktreeError
  | Engine.EngineCallError;

const createFailure = (error: unknown): CreateFailure => {
  const code = codeOf(error);
  return code === "uncommitted-changes" || code === "status-unreadable"
    ? new ConvertRefusedError({ refusal: code })
    : Engine.engineFailure(error);
};

const createIn =
  (project: Registry.RegisteredProject, input: CreateInput) =>
  (reporter: EngineWorktrees.Reporter) =>
    Effect.flatMap(EngineWorktrees.Worktrees, (worktrees) =>
      worktrees.create(
        project,
        {
          name: input.worktreeName || undefined,
          branch: input.branchName || undefined,
          base: input.base || undefined,
          checkout: input.checkout,
          skipSetup: input.skipSetup,
          clone: input.cloneFiles !== false,
          ignoredFilesFollow: input.ignoredFilesFollow,
          checkoutConfig: input.checkoutConfig,
        },
        reporter,
      ),
    );

export const makeCreating = (removing: {
  readonly forceRemove: (input: {
    readonly projectId: string;
    readonly worktreeId: string;
  }) => Effect.Effect<void, unknown, Engine.Services>;
}) =>
  Effect.gen(function* () {
    const scripts = yield* Scripts.Scripts;

    // A failure after "created" still answers with the worktree. `cancelled`
    // stops the run only once "created" is in: an interrupt inside
    // `git worktree add` would leave a half-made checkout nobody can name.
    const run = Effect.fnUntraced(function* (
      start: (
        reporter: EngineWorktrees.Reporter,
      ) => Effect.Effect<unknown, unknown, Engine.Services>,
      ids: { readonly projectId: string; readonly worktreeId?: string },
      notify: CreateNotifiers,
      options: {
        readonly resolveOn: "created" | "exit";
        readonly cancelled: Effect.Effect<void>;
      },
    ) {
      const { projectId } = ids;
      const { scope } = yield* Engine.EngineRuns;
      const changes = yield* Engine.EngineChanges;
      const made = yield* Deferred.make<Worktree, CreateFailure>();
      let created: Worktree | null = null;
      const booked = yield* scripts.lifecycleRuns;
      // The worktree is held for its phases, which its row shows. A run that
      // dies mid-lifecycle never sends "idle", so the end closes an open phase
      // itself.
      const setPhase = (worktreeId: string, phase: CreatePhase | "idle") => {
        const open = phase === "idle" ? undefined : phase;
        changes.setUp({ projectId, worktreeId }, open);
        if (open !== undefined) notify.notifyPhase?.(open);
      };
      const onEvent = (event: EngineWorktrees.WorktreeEvent) => {
        switch (event.event) {
          case "created": {
            created = hostWorktree(event.worktree);
            scripts.forgetWorktree(created.id);
            Deferred.doneUnsafe(made, Exit.succeed(created));
            notify.notifyCreated?.(created);
            break;
          }
          case "phase": {
            if (!created) break;
            setPhase(created.id, event.phase);
            break;
          }
          case "carryOver": {
            if (!created) break;
            notify.notifyCarryOverComplete({
              projectId,
              worktreeId: created.id,
              report: event.report,
            });
            break;
          }
          case "script":
            booked.forward(scriptEventOf(event));
            break;
        }
      };
      const reporter: EngineWorktrees.Reporter = {
        report: (event) =>
          Effect.sync(() => {
            // After "created" the caller has its answer, so a mismatch is
            // logged instead of lost.
            try {
              onEvent(event);
            } catch (error) {
              if (created === null) {
                Deferred.doneUnsafe(
                  made,
                  Exit.fail(Engine.engineFailure(error)),
                );
              } else {
                log.warn("[engine] mid-run event failed validation", error);
              }
            }
          }),
        color: true,
      };
      const held = Engine.changing(start(reporter), ids, "create").pipe(
        Effect.mapError(createFailure),
      );
      const running = Effect.result(held).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            booked.end();
            // Before the run ends, so a caller sequencing work after it finds
            // the hold gone.
            if (created !== null) {
              setPhase(created.id, "idle");
              return;
            }
            Deferred.doneUnsafe(
              made,
              Exit.fail(
                Exit.isSuccess(exit) && Result.isFailure(exit.value)
                  ? exit.value.failure
                  : new Engine.EngineCallError({
                      reason: "The worktree was not created.",
                      cause: Exit.isFailure(exit) ? exit.cause : undefined,
                    }),
              ),
            );
          }),
        ),
      );
      const fiber = yield* Effect.forkIn(running, scope);
      yield* options.cancelled.pipe(
        Effect.andThen(Deferred.await(made)),
        Effect.andThen(Fiber.interrupt(fiber)),
        Effect.ignore,
        Effect.raceFirst(Fiber.await(fiber)),
        Effect.forkIn(scope),
      );
      const worktree = yield* Deferred.await(made);
      if (options.resolveOn === "exit") yield* Fiber.await(fiber);
      return { worktree } satisfies CreateWorktreeResult;
    });

    const create = Effect.fn("Worktrees.create")(function* (
      input: CreateInput,
      notify: CreateNotifiers,
      options: { readonly resolveOn?: "created" | "exit" } = {},
    ) {
      const project = yield* findProject(input.projectId);
      return yield* run(
        createIn(project, input),
        { projectId: project.id },
        notify,
        {
          resolveOn: options.resolveOn ?? "created",
          cancelled: Effect.never,
        },
      );
    });

    const adopt = Effect.fn("Worktrees.adopt")(function* (
      input: {
        readonly projectId: string;
        readonly worktreeId: string;
        readonly force: boolean;
      },
      notify: CreateNotifiers,
    ) {
      const located = yield* findProjectAndWorktree(
        input.projectId,
        input.worktreeId,
      );
      return yield* run(
        (reporter) =>
          Effect.flatMap(EngineWorktrees.Worktrees, (worktrees) =>
            worktrees.adopt(located, { force: input.force }, reporter),
          ),
        { projectId: located.project.id, worktreeId: located.worktree.id },
        notify,
        { resolveOn: "created", cancelled: Effect.never },
      );
    });

    // The branch too, which `sm rm` keeps when the project keeps branches (a
    // retry would meet it).
    const undo = (worktree: Worktree) =>
      Effect.gen(function* () {
        const project = yield* findProject(worktree.projectId);
        yield* removing.forceRemove({
          projectId: project.id,
          worktreeId: worktree.id,
        });
        // An undo discards what the create made, so the branch goes from
        // wherever it is.
        const git = yield* Git.Git;
        const tip = yield* git.refTip(
          project.path,
          `refs/heads/${worktree.branch}`,
        );
        if (Option.isSome(tip)) {
          yield* Effect.ignore(
            git.deleteBranch({
              repo: project.path,
              name: worktree.branch,
              at: tip.value,
            }),
          );
        }
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            "[worktrees] could not undo a create the landing didn't keep:",
            error,
          ),
        ),
      );

    // Until `keep`, closing the scope it was made in undoes it, whatever ended
    // the scope. After, only an interrupt does. The undo waits for the create's
    // answer, so a cancel reaches the run and its setup script dies with it.
    const createHeld = Effect.fn("Worktrees.createHeld")(function* (
      input: CreateInput & { readonly branchName: string },
      notify: CreateNotifiers,
    ) {
      const project = yield* findProject(input.projectId);
      const cancelled = yield* Deferred.make<void>();
      let kept = false;
      const created = yield* Effect.acquireRelease(
        run(createIn(project, input), { projectId: project.id }, notify, {
          resolveOn: "exit",
          cancelled: Deferred.await(cancelled),
        }).pipe(Effect.forkScoped),
        (fiber, exit) =>
          kept && !Exit.hasInterrupts(exit)
            ? Effect.void
            : Deferred.succeed(cancelled, undefined).pipe(
                Effect.andThen(Fiber.await(fiber)),
                Effect.flatMap((answer) =>
                  Exit.isSuccess(answer)
                    ? undo(answer.value.worktree)
                    : Effect.void,
                ),
              ),
      );
      const { worktree } = yield* Fiber.join(created);
      return {
        worktree,
        keep: Effect.sync(() => {
          kept = true;
        }),
      };
    });

    return { create, adopt, createHeld };
  });
