import { lifecycleCommand } from "@shigomori/contracts/lifecycleScripts";
import { isValidWorktreeDirName } from "@shigomori/contracts/predicates/worktreeDirName";
import type { LifecycleSlot } from "@shigomori/contracts/schemas/scripts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { type AgentSession } from "../agentSessions.ts";
import * as CarryOver from "../CarryOver.ts";
import * as CloneCheckout from "../CloneCheckout.ts";
import type { Source } from "../CarryOver.ts";
import { findExecutable } from "../executables.ts";
import * as Git from "../Git.ts";
import { type CheckoutConfig, checkoutConfigEntries } from "../gitIndex.ts";
import { splitRemoteRef } from "../gitParse.ts";
import * as Layout from "../Layout.ts";
import * as Lifecycle from "../Lifecycle.ts";
import { entryExists } from "../entries.ts";
import { pickWorktreeName } from "../names.ts";
import { parsePortPoolConfig, PORT_POOL_CONFIG } from "../ports.ts";
import * as Registry from "../Registry.ts";
import type { RegisteredProject } from "../Registry.ts";
import {
  type Cloned,
  type Located,
  type Reporter,
  type WorktreeIdentity,
  WorktreeRefused,
  isPrimaryKeyword,
  namesUsed,
} from "./documents.ts";
import type { DescribingArea } from "./describing.ts";
import type { ListingArea } from "./listing.ts";
import type { KeptArea } from "./kept.ts";
import type { StatusCardArea } from "./statusCard.ts";

const checkName = (name: string) =>
  isPrimaryKeyword(name)
    ? Effect.fail(
        new WorktreeRefused({ reason: "reserved-name", subject: name }),
      )
    : name !== "" && !isValidWorktreeDirName(name)
      ? Effect.fail(
          new WorktreeRefused({ reason: "invalid-name", subject: name }),
        )
      : Effect.void;

export const makeCreating = ({
  listing,
  statusCard,
  kept,
  describing,
}: {
  readonly listing: ListingArea;
  readonly statusCard: StatusCardArea;
  readonly kept: KeptArea;
  readonly describing: DescribingArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const sql = yield* SqlClient.SqlClient;
    const lifecycle = yield* Lifecycle.Lifecycle;
    const carryOver = yield* CarryOver.CarryOver;
    const cloneCheckout = yield* CloneCheckout.CloneCheckout;
    const layout = yield* Layout.Layout;
    const registry = yield* Registry.Registry;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    const {
      deviceFlag,
      projectSettings,
      identities,
      primaryRefOf,
      descriptionOf,
      row,
    } = listing;
    const { readOptional } = statusCard;
    // Exclude existing local branch names because the folder name doubles as
    // the branch name.
    const pickName = (project: RegisteredProject, used: ReadonlySet<string>) =>
      Effect.gen(function* () {
        const taken = new Set(used);
        const refs = yield* git.branchRefs(project.path).pipe(Effect.option);
        for (const branch of Option.match(refs, {
          onNone: () => [],
          onSome: ({ locals }) => locals,
        })) {
          taken.add(branch.toLowerCase());
        }
        return yield* pickWorktreeName(
          taken,
          yield* deviceFlag("doubutsuNames"),
        );
      });

    const occupied = (file: string) => entryExists(fs, file);

    // Refuse paths involved in an active move so its metadata and dirty capture
    // stay intact.
    const unreserved = (place: string) =>
      Effect.gen(function* () {
        const [moving] = yield* sql<{ from_path: string }>`
          SELECT from_path FROM moving
          WHERE from_path = ${place} OR to_path = ${place}`.pipe(Effect.orDie);
        if (moving !== undefined) {
          return yield* new WorktreeRefused({
            reason: "move-in-progress",
            subject: moving.from_path,
          });
        }
      });

    const destination = Effect.fn("Worktrees.destination")(function* (
      project: RegisteredProject,
      requested: string,
    ) {
      const name = requested.trim();
      yield* checkName(name);
      const used = namesUsed(yield* identities(project));
      const picked = name === "" ? yield* pickName(project, used) : name;
      const place = path.join(yield* layout.worktreeBase(project), picked);
      const taken =
        (name !== "" && used.has(name.toLowerCase())) ||
        (yield* occupied(place));
      return { name: picked, path: place, taken };
    });

    const scriptContextOf = (
      project: RegisteredProject,
      worktree: WorktreeIdentity,
      found?: ReadonlyArray<WorktreeIdentity>,
    ) =>
      Effect.gen(function* () {
        const [listed, primary, described] = yield* Effect.all(
          [
            found === undefined
              ? identities(project).pipe(
                  Effect.orElseSucceed(
                    (): ReadonlyArray<WorktreeIdentity> => [],
                  ),
                )
              : Effect.succeed(found),
            primaryRefOf(project),
            descriptionOf(worktree),
          ],
          { concurrency: "unbounded" },
        );
        return {
          project,
          worktree,
          projectBranch: listed.find((id) => id.isPrimary)?.branch ?? "",
          defaultBranch: primary.primaryRef,
          title: described.title,
          description: described.description,
        };
      });

    const scriptContext = Effect.fn("Worktrees.scriptContext")(function* ({
      project,
      worktree,
    }: Located) {
      return yield* scriptContextOf(project, worktree);
    });

    const runScript = (
      context: Lifecycle.ScriptContext,
      reporter: Reporter,
      command: string,
      slot: LifecycleSlot,
    ) =>
      lifecycle.run({
        command,
        slot,
        context,
        color: reporter.color,
        report: reporter.report,
      });

    const portPoolActive = Effect.fn("Worktrees.portPoolActive")(function* (
      worktree: Pick<WorktreeIdentity, "path" | "isExternal">,
      installedNow: Effect.Effect<boolean> = findExecutable("port-pool").pipe(
        Effect.map(Option.isSome),
        Effect.provideContext(platform),
      ),
    ) {
      if (worktree.isExternal || !(yield* deviceFlag("portPool"))) return false;
      const installed = yield* installedNow;
      return (
        installed &&
        parsePortPoolConfig(
          yield* readOptional(path.join(worktree.path, PORT_POOL_CONFIG)),
        ).configured
      );
    });

    const provision = (
      project: RegisteredProject,
      worktree: WorktreeIdentity,
      settings: Readonly<Record<string, unknown>> | null,
      skipSetup: boolean,
      reporter: Reporter,
      found?: ReadonlyArray<WorktreeIdentity>,
    ) =>
      Effect.gen(function* () {
        const failures: Lifecycle.ScriptFailure[] = [];
        const ran: string[] = [];
        const setup = skipSetup
          ? ""
          : lifecycleCommand({ kind: "setup" }, settings, worktree.path);
        const pool = yield* portPoolActive(worktree);
        if (setup === "" && !pool) return { failures, ran };
        const context = yield* scriptContextOf(project, worktree, found);
        const step = (
          name: string,
          phase: Lifecycle.Phase,
          command: string,
          slot: LifecycleSlot,
        ) =>
          Effect.gen(function* () {
            yield* reporter.report({ event: "phase", phase });
            ran.push(name);
            const { code } = yield* runScript(context, reporter, command, slot);
            if (code !== 0) failures.push({ step: name, exitCode: code });
          });
        if (setup !== "")
          yield* step("setup", "setup", setup, { kind: "setup" });
        if (pool) {
          const slot = { kind: "portPool", phase: "provision" } as const;
          yield* step(
            "port-pool provision",
            "portPoolProvision",
            lifecycleCommand(slot, settings, worktree.path),
            slot,
          );
        }
        return { failures, ran };
      });

    const createLifecycle = (
      project: RegisteredProject,
      added: {
        readonly made: WorktreeIdentity;
        readonly found: ReadonlyArray<WorktreeIdentity>;
        readonly cloned: Cloned | undefined;
      },
      baseBranch: Effect.Effect<string>,
      skipSetup: boolean,
      reporter: Reporter,
      ignoredFilesFollow?: ReadonlyArray<string>,
    ) =>
      Effect.gen(function* () {
        const { made, found, cloned } = added;
        const worktree = yield* row({ project, worktree: made });
        if (cloned !== undefined)
          yield* reporter.report({ event: "cloned", cloned });
        yield* reporter.report({ event: "created", worktree });
        const { settings } = yield* projectSettings(project);
        const carried = yield* carryOver.apply({
          settings,
          checkouts: found,
          destination: made.path,
          baseBranch,
          ignoredFilesFollow,
        });
        if (Option.isSome(carried)) {
          yield* reporter.report({ event: "phase", phase: "carryOver" });
          yield* reporter.report({ event: "carryOver", report: carried.value });
        }
        const { failures } = yield* provision(
          project,
          made,
          settings,
          skipSetup,
          reporter,
          found,
        );
        yield* reporter.report({ event: "phase", phase: "idle" });
        return { worktree, failures };
      });

    const addWorktree = (
      project: RegisteredProject,
      input: {
        readonly name: string;
        readonly branch: string;
        readonly base: string;
        readonly checkout: boolean;
        readonly clone: boolean;
        readonly replacing?: string | undefined;
        readonly checkoutConfig?: CheckoutConfig | undefined;
      },
    ) =>
      Effect.gen(function* () {
        if (input.checkout && input.base === "") {
          return yield* new WorktreeRefused({
            reason: "checkout-needs-base",
            subject: "",
          });
        }
        const existing = yield* identities(project);
        const used = namesUsed(
          existing.filter(({ id }) => id !== input.replacing),
        );
        if (input.name !== "" && used.has(input.name.toLowerCase())) {
          return yield* new WorktreeRefused({
            reason: "name-taken",
            subject: input.name,
          });
        }
        const name =
          input.name === "" ? yield* pickName(project, used) : input.name;
        const place = path.join(yield* layout.worktreeBase(project), name);
        let remotes: ReadonlyArray<string> | undefined;
        if (
          input.base !== "" &&
          (yield* git.remoteRefExists(project.path, input.base))
        ) {
          remotes = yield* git.listRemotes(project.path);
          const split = splitRemoteRef(input.base, remotes);
          if (split) {
            yield* git
              .run(
                project.path,
                ["fetch", "--quiet", split.remote, split.branch],
                { deadline: "30 seconds" },
              )
              .pipe(Effect.ignore);
          }
        }
        // Projects sharing a folder name share a base dir, so a sibling
        // worktree may occupy the path.
        if (yield* occupied(place)) {
          return yield* new WorktreeRefused({
            reason: "destination-taken",
            subject: place,
          });
        }
        yield* unreserved(place);
        yield* fs
          .makeDirectory(path.dirname(place), { recursive: true })
          .pipe(Effect.orDie);
        const resolved = yield* Effect.cached(
          input.base === ""
            ? Effect.succeed(undefined)
            : git.resolveCheckoutRef(project.path, input.base, remotes),
        );
        const baseBranch = Effect.map(resolved, (base) => base?.target ?? "");
        const source = input.clone
          ? yield* cloneCheckout.pickSource({
              repo: project.path,
              checkouts: existing,
              destination: place,
              baseBranch: yield* baseBranch,
            })
          : Option.none<Source>();
        const noCheckout = Option.isSome(source);
        const checkoutConfig =
          input.checkoutConfig === undefined
            ? undefined
            : checkoutConfigEntries(input.checkoutConfig);
        const branch = input.checkout
          ? Option.getOrElse(
              (yield* resolved)?.track ?? Option.none<string>(),
              () => "",
            )
          : input.branch.trim() === ""
            ? name
            : input.branch.trim();
        if (input.checkout) {
          yield* git.checkoutWorktree({
            repo: project.path,
            path: place,
            ref: input.base,
            remotes,
            noCheckout,
            force: input.replacing !== undefined,
            config: checkoutConfig,
          });
        } else {
          yield* git.addWorktree({
            repo: project.path,
            path: place,
            branch,
            base: input.base === "" ? undefined : input.base,
            noCheckout,
            config: checkoutConfig,
          });
        }
        const undo = git
          .run(project.path, ["worktree", "remove", "--force", place])
          .pipe(
            Effect.andThen(
              branch === ""
                ? Effect.void
                : git.run(project.path, ["branch", "-D", branch]),
            ),
            Effect.ignore,
          );
        // Must run before cloneCheckout.finish, which reads the worktree
        // config.
        if (checkoutConfig !== undefined) {
          yield* git
            .setWorktreeConfig(place, checkoutConfig)
            .pipe(Effect.onError(() => undo));
        }
        let cloned: Cloned | undefined;
        if (Option.isSome(source)) {
          // Undo the worktree only if checkout never finished. A failed
          // post-checkout hook leaves it, matching git.
          const outcome = yield* cloneCheckout
            .finish({ source: source.value.path, worktree: place })
            .pipe(
              Effect.onExit((exit) =>
                Exit.isFailure(exit) &&
                (Cause.hasInterrupts(exit.cause) ||
                  Cause.hasDies(exit.cause) ||
                  Option.exists(
                    Cause.findErrorOption(exit.cause),
                    (error) =>
                      error instanceof CloneCheckout.CheckoutUnfinished,
                  ))
                  ? undo
                  : Effect.void,
              ),
            );
          cloned = { from: source.value, outcome };
        }
        const real = yield* fs
          .realPath(place)
          .pipe(Effect.orElseSucceed(() => place));
        const found = yield* identities(project);
        const made = found.find((id) => id.path === place || id.path === real);
        if (!made) {
          return yield* new WorktreeRefused({
            reason: "vanished",
            subject: place,
          });
        }
        // Clear stale metadata from any prior worktree at this path, but keep
        // any dirty capture so work is not lost.
        yield* kept.forgetRows(project, made.id, [
          ...new Set([place, made.path]),
        ]);
        return { made, found, cloned, baseBranch };
      });

    const create = Effect.fn("Worktrees.create")(function* (
      project: RegisteredProject,
      input: {
        readonly name?: string | undefined;
        readonly branch?: string | undefined;
        readonly base?: string | undefined;
        readonly checkout?: boolean | undefined;
        readonly skipSetup?: boolean | undefined;
        readonly agentSession?:
          | Pick<AgentSession, "harness" | "session" | "state">
          | undefined;
        readonly clone?: boolean | undefined;
        readonly ignoredFilesFollow?: ReadonlyArray<string> | undefined;
        readonly checkoutConfig?: CheckoutConfig | undefined;
      },
      reporter: Reporter,
    ) {
      const name = input.name ?? "";
      yield* checkName(name);
      // Reject refs starting with "-" so git cannot parse them as options.
      for (const [reason, ref] of [
        ["invalid-branch", input.branch],
        ["invalid-base", input.base],
      ] as const) {
        if (ref?.startsWith("-")) {
          return yield* new WorktreeRefused({ reason, subject: ref });
        }
      }
      const added = yield* addWorktree(project, {
        name,
        branch: input.branch ?? "",
        base: input.base ?? "",
        checkout: input.checkout ?? false,
        clone: input.clone ?? true,
        checkoutConfig: input.checkoutConfig,
      });
      const [autoPullNew, primaryOnly] = yield* Effect.all([
        deviceFlag("autoPullNew"),
        deviceFlag("autoPullPrimaryOnly"),
      ]);
      if (autoPullNew && !primaryOnly) {
        yield* registry.setMark("autoPull", added.made.id, true);
      }
      if (input.agentSession !== undefined) {
        yield* registry.bindAgentSession(input.agentSession, added.made.id);
      }
      if (!input.checkout && input.base) {
        yield* describing
          .setBase({ project, worktree: added.made }, input.base)
          .pipe(Effect.ignore);
      }
      return yield* createLifecycle(
        project,
        added,
        added.baseBranch,
        input.skipSetup ?? false,
        reporter,
        input.ignoredFilesFollow,
      );
    });
    return {
      checkName,
      occupied,
      unreserved,
      destination,
      scriptContextOf,
      scriptContext,
      runScript,
      portPoolActive,
      provision,
      createLifecycle,
      addWorktree,
      create,
    };
  });

export type CreatingArea = Effect.Success<ReturnType<typeof makeCreating>>;
