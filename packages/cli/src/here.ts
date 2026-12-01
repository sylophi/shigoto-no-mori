import { isAbsolute } from "node:path";
import * as Agents from "@shigomori/engine/Agents";
import { canonicalPath, resolve } from "@shigomori/engine/canonicalPath";
import * as Paths from "@shigomori/engine/Paths";
import * as Terrier from "@shigomori/engine/Terrier";
import { isSameOrInside } from "@shigomori/contracts/projectPaths";
import * as Worktrees from "@shigomori/engine/Worktrees";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Argument from "effect/cli/Argument";
import * as Flag from "effect/cli/Flag";
import { unlessUnmigrated, UsageError } from "./errors.ts";
import { note, Output, styles } from "./output.ts";
import { noteUnregistered, pickProject, pickWorktree } from "./pickers.ts";
import { interactive } from "./prompt.ts";

const warning = Effect.gen(function* () {
  const { trouble } = yield* (yield* Terrier.Terrier).listing;
  if (Option.isNone(trouble)) return;
  const { stderrColor } = yield* Effect.service(Output);
  yield* note(
    `${styles(stderrColor).yellow("warning:")} ${trouble.value.summary}.`,
  );
});

const currentDir = () => canonicalPath(process.cwd());

// Fallback to "." when the shell's working directory was deleted under it.
export const cwd = Effect.try(currentDir).pipe(Effect.orElseSucceed(() => "."));

const where = Effect.flatMap(Worktrees.Worktrees, (worktrees) =>
  Effect.flatMap(cwd, worktrees.here),
);

export class Here extends Context.Service<
  Here,
  { readonly at: typeof where; readonly warned: typeof warning }
>()("sm/cli/Here") {}

export const layer = Layer.effect(
  Here,
  Effect.gen(function* () {
    return Here.of({
      at: yield* Effect.cached(where),
      warned: yield* Effect.cached(warning),
    });
  }),
);

export const warnTerrier = Effect.flatMap(
  Effect.service(Here),
  ({ warned }) => warned,
);

export const here = Effect.flatMap(Effect.service(Here), ({ at, warned }) =>
  Effect.andThen(warned, at),
);

export const bindCaller = Effect.gen(function* () {
  const agents = yield* Agents.Agents;
  if (Option.isNone(yield* agents.caller)) return;
  yield* agents.autoBind(yield* here);
}).pipe(unlessUnmigrated);

export const projectFlags = {
  project: Flag.String("project").pipe(Flag.withAlias("p"), Flag.optional),
  projectId: Flag.String("project-id").pipe(Flag.optional),
};

export const rest = Argument.String("args").pipe(Argument.variadic());

export const given = (flag: Option.Option<string>) =>
  Option.filter(flag, (value) => value !== "");

export const resolveProject = (ref: {
  readonly projectId: Option.Option<string>;
  readonly project: Option.Option<string>;
}) =>
  Effect.gen(function* () {
    const at = yield* here;
    return yield* (yield* Worktrees.Worktrees)
      .resolveProjectRef(at, {
        projectId: Option.getOrUndefined(ref.projectId),
        project: Option.getOrUndefined(ref.project),
      })
      .pipe(orPickedProject(at));
  });

export const projectAt = (at: Worktrees.Here, ref: string | undefined) =>
  Effect.flatMap(Worktrees.Worktrees, (worktrees) =>
    worktrees.resolveProject(at, ref),
  ).pipe(orPickedProject(at));

const orPickedProject =
  (at: Worktrees.Here) =>
  <A, E, R>(resolved: Effect.Effect<A, E | Worktrees.TargetError, R>) =>
    Effect.catchIf(
      resolved,
      (error): error is Worktrees.TargetError =>
        error instanceof Worktrees.TargetError &&
        (error.reason === "not-in-project" ||
          error.reason === "unregistered-project"),
      (refused) => pickedProject(at, refused),
    );

const pickedProject = (at: Worktrees.Here, refused: Worktrees.TargetError) =>
  Effect.gen(function* () {
    if (!(yield* interactive) || at.projects.length === 0) {
      return yield* refused;
    }
    yield* noteUnregistered(at);
    return yield* pickProject(at);
  });

export const worktreeFlags = {
  ...projectFlags,
  worktreeId: Flag.String("worktree-id").pipe(Flag.optional),
};

export const worktreeArgs = {
  ...worktreeFlags,
  ref: Argument.String("worktree").pipe(Argument.optional),
  rest,
};

export const worktreeTarget = (ref: {
  readonly ref?: Option.Option<string>;
  readonly project: Option.Option<string>;
  readonly projectId: Option.Option<string>;
  readonly worktreeId: Option.Option<string>;
}) => ({
  ref: Option.getOrUndefined(given(ref.ref ?? Option.none())),
  project: Option.getOrUndefined(given(ref.project)),
  projectId: Option.getOrUndefined(given(ref.projectId)),
  worktreeId: Option.getOrUndefined(given(ref.worktreeId)),
});

export const resolveWorktree = (
  ref: Parameters<typeof worktreeTarget>[0],
  primaryOk = true,
) =>
  Effect.gen(function* () {
    const at = yield* here;
    const worktrees = yield* Worktrees.Worktrees;
    const target = worktreeTarget(ref);
    const resolved = worktrees.resolve(at, target);
    if (
      target.ref !== undefined ||
      target.worktreeId !== undefined ||
      !(yield* interactive)
    ) {
      return { at, located: yield* resolved };
    }
    const located = yield* resolved.pipe(
      Effect.matchEffect({
        // In the primary checkout, prompt rather than acting on it implicitly.
        onSuccess: (current) =>
          current.worktree.isPrimary
            ? pickWorktree(at, current.project, {
                primaryOk,
                primaryLast: true,
              })
            : Effect.succeed(current),
        onFailure: (refused) => {
          if (!(refused instanceof Worktrees.TargetError)) {
            return Effect.fail(refused);
          }
          if (refused.reason === "name-in-project") {
            return Effect.flatMap(
              worktrees.resolveProject(at, target.project),
              (project) => pickWorktree(at, project, { primaryOk }),
            );
          }
          return refused.reason === "not-in-worktree" ||
            refused.reason === "unregistered-worktree"
            ? Effect.flatMap(pickedProject(at, refused), (project) =>
                pickWorktree(at, project, { primaryOk }),
              )
            : Effect.fail(refused);
        },
      }),
    );
    return { at, located };
  });

export const absolute = (raw: string) =>
  Effect.flatMap(Effect.service(Paths.Paths), ({ expandHome }) => {
    const expanded = expandHome(raw);
    return isAbsolute(expanded)
      ? Effect.succeed(expanded)
      : Effect.try({
          try: () => resolve(process.cwd(), expanded),
          catch: () =>
            new UsageError({
              problem: `This shell's folder is gone, so "${raw}" names no place. Give an absolute path.`,
            }),
        });
  });

// Check $PWD too so symlinked paths the shell sees still match.
export const cwdInside = (path: string) => {
  const pwd = canonicalPath(process.env.PWD ?? "");
  if (pwd !== "" && isSameOrInside(pwd, path)) return true;
  try {
    return isSameOrInside(currentDir(), path);
  } catch {
    return false;
  }
};
