import { listed } from "@shigomori/contracts/words";
import { isSameOrInside } from "@shigomori/contracts/projectPaths";
import { UnknownProjectError } from "@shigomori/contracts/errors";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Config from "./Config.ts";
import * as Git from "./Git.ts";
import { releaseHolders } from "./Holders.ts";
import { isDirectory } from "./entries.ts";
import * as Layout from "./Layout.ts";
import * as Paths from "./Paths.ts";
import * as Registry from "./Registry.ts";
import * as Scripts from "./Scripts.ts";
import * as Terrier from "./Terrier.ts";
import { isManagedPath, worktreeIdFromPath } from "./worktreeLayout.ts";
import * as Worktrees from "./Worktrees.ts";

export class NotARepository extends Schema.TaggedError<NotARepository>()(
  "NotARepository",
  { path: Schema.String },
) {
  override get message(): string {
    return `${this.path} is not a git repository`;
  }
}

export class NotADirectory extends Schema.TaggedError<NotADirectory>()(
  "NotADirectory",
  { path: Schema.String },
) {
  override get message(): string {
    return `${this.path} is not a directory`;
  }
}

export class DeleteRefused extends Schema.TaggedError<DeleteRefused>()(
  "DeleteRefused",
  {
    reason: Schema.Literals(["uncommitted", "holds"]),
    paths: Schema.Array(Schema.String),
  },
) {
  get documentCode(): string | undefined {
    return this.reason === "uncommitted" ? "uncommitted-changes" : undefined;
  }
  override get message(): string {
    return this.reason === "uncommitted"
      ? `Uncommitted changes in ${listed(this.paths)}. Commit or discard them first.`
      : `The repo's folder holds ${listed(this.paths)}, which deleting it would take too.`;
  }
}

export type Found = {
  readonly repos: ReadonlyArray<string>;
  readonly known: number;
};

export type Leftovers = {
  readonly worktrees: number;
  readonly inTerrier: boolean;
};

// Defaults to true while the device lists terrier's repos and terrier answers.
type AddOptions = { readonly terrier?: boolean | undefined };

export class Projects extends Context.Service<
  Projects,
  {
    // At the primary checkout, so a folder inside the repo or one of its
    // worktrees names it.
    readonly add: (
      path: string,
      options?: AddOptions,
    ) => Effect.Effect<
      Registry.RegisteredProject,
      NotARepository | Registry.ProjectAlreadyAdded | Terrier.TerrierRefused
    >;
    // Into terrier first: a refusal there adds nothing, and the project is
    // minted under the id terrier's listing carries.
    readonly register: (
      primaryPath: string,
      options?: AddOptions,
    ) => Effect.Effect<
      Registry.RegisteredProject,
      Registry.ProjectAlreadyAdded | Terrier.TerrierRefused
    >;
    // Six levels deep, like the app's folder scan.
    readonly scan: (root: string) => Effect.Effect<Found, NotADirectory>;
    // Where a missing project's repo may have gone, likeliest first.
    readonly whereabouts: (
      project: Registry.RegisteredProject,
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly leftovers: (
      project: Registry.ListedProject,
    ) => Effect.Effect<Leftovers>;
    readonly checkDeletable: (
      project: Registry.ListedProject,
    ) => Effect.Effect<
      void,
      DeleteRefused | Git.GitError | PlatformError.PlatformError
    >;
    readonly removeWithFiles: (
      project: Registry.ListedProject,
      reporter: Worktrees.Reporter,
    ) => Effect.Effect<
      void,
      | DeleteRefused
      | Worktrees.WorktreeRefused
      | Worktrees.DirtyWorktree
      | Worktrees.CleanupFailed
      | Worktrees.OrphanedWorktree
      | Git.GitError
      | PlatformError.PlatformError
      | Terrier.TerrierRefused
      | UnknownProjectError
    >;
  }
>()("sm/engine/Projects") {}

// Folders that virtually never hold a repo and are huge to walk.
const SKIPPED = new Set([
  "node_modules",
  "target",
  "dist",
  "build",
  "vendor",
  "venv",
  ".venv",
  "__pycache__",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  // macOS's app data, where a walk also raises privacy prompts.
  "Library",
]);

const SCAN_DEPTH = 6;

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* Git.Git;
  const sql = yield* SqlClient.SqlClient;
  const config = yield* Config.Config;
  const registry = yield* Registry.Registry;
  const scripts = yield* Scripts.Scripts;
  const terrier = yield* Terrier.Terrier;
  const worktrees = yield* Worktrees.Worktrees;
  const layout = yield* Layout.Layout;
  const { home, dataDir } = yield* Paths.Paths;

  // A repo without a default branch stays unconfigured until its first
  // setting. Read before the register, whose transaction writes it.
  const seedOf = (primaryPath: string) =>
    Effect.all(
      [
        config.device("autoPullNew"),
        config.device("autoPopulateInstall"),
        // Hints only: one that fails seeds nothing of its own.
        git
          .resolveDefaultBranch(primaryPath)
          .pipe(Effect.orElseSucceed(() => Option.none<string>())),
        scripts
          .packageManager(primaryPath)
          .pipe(Effect.orElseSucceed(() => Option.none<string>())),
      ],
      { concurrency: "unbounded" },
    );

  const seed = (
    project: Registry.RegisteredProject,
    [autoPull, install, branch, manager]: Effect.Success<
      ReturnType<typeof seedOf>
    >,
  ) =>
    Effect.gen(function* () {
      if (autoPull) {
        yield* registry.setMark(
          "autoPull",
          worktreeIdFromPath(project.path),
          true,
        );
      }
      const scope = Config.projectScope(project);
      // Guesses, which the settings the repo's other devices share replace.
      const guess = { stamp: false };
      if (Option.isSome(branch)) {
        yield* config.set(scope, "defaultBranch", branch.value, guess);
      }
      if (install && Option.isSome(manager) && Option.isSome(branch)) {
        yield* config.set(
          scope,
          "scripts.setup",
          `${manager.value} install`,
          guess,
        );
      }
    }).pipe(
      // A failed write takes the register's transaction with it rather than
      // leave a project half seeded.
      Effect.orDie,
    );

  const register = Effect.fn("Projects.register")(function* (
    primaryPath: string,
    options: AddOptions = {},
  ) {
    // Before terrier's add, which a project already added mustn't get.
    if ((yield* registry.projects).some((it) => it.path === primaryPath)) {
      return yield* new Registry.ProjectAlreadyAdded({ path: primaryPath });
    }
    const intoTerrier =
      options.terrier ??
      ((yield* config.device("terrier")) &&
        Option.isNone((yield* terrier.listing).trouble));
    if (intoTerrier) yield* terrier.add(primaryPath);
    const facts = yield* seedOf(primaryPath);
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const project = yield* registry.register({
            name: path.basename(primaryPath),
            path: primaryPath,
          });
          yield* seed(project, facts);
          return project;
        }),
      )
      .pipe(Effect.catchTags({ SqlError: (error) => Effect.die(error) }));
  });

  const add = Effect.fn("Projects.add")(function* (
    at: string,
    options: AddOptions = {},
  ) {
    const repo = yield* git.locate(at);
    if (Option.isNone(repo)) return yield* new NotARepository({ path: at });
    return yield* register(repo.value.primaryPath, options);
  });

  const isFolder = (file: string) =>
    fs.stat(file).pipe(
      Effect.flatMap((info) =>
        info.type === "Directory"
          ? fs.readLink(file).pipe(
              Effect.as(false),
              Effect.orElseSucceed(() => true),
            )
          : Effect.succeed(false),
      ),
      Effect.orElseSucceed(() => false),
    );

  const walk = (
    dir: string,
    depth: number,
    skip?: string,
  ): Effect.Effect<ReadonlyArray<string>> =>
    Effect.gen(function* () {
      if (depth > SCAN_DEPTH || dir === skip) return [];
      const names = yield* fs
        .readDirectory(dir)
        .pipe(Effect.orElseSucceed((): string[] => []));
      if (names.includes(".git") && (yield* isFolder(path.join(dir, ".git")))) {
        return [dir];
      }
      const folders = yield* Effect.filter(
        names.filter((name) => !name.startsWith(".") && !SKIPPED.has(name)),
        (name) => isFolder(path.join(dir, name)),
        { concurrency: 16 },
      );
      // One folder at a time: running out of file handles would read as empty
      // folders.
      const nested = yield* Effect.forEach(folders, (name) =>
        walk(path.join(dir, name), depth + 1, skip),
      );
      return nested.flat();
    });

  const scan = Effect.fn("Projects.scan")(function* (root: string) {
    const rootInfo = yield* fs.stat(root).pipe(Effect.option);
    if (Option.isNone(rootInfo) || rootInfo.value.type !== "Directory") {
      return yield* new NotADirectory({ path: root });
    }
    // Against the registry alone: a repo terrier lists is added as an ordinary
    // project.
    const registered = new Set(
      (yield* registry.projects).map((project) => project.path),
    );
    // Folded to the primary so a spelling of `root` that isn't the registered
    // one still matches. A repo git can't read stays as found.
    const primaries = yield* Effect.forEach(
      (yield* walk(root, 0)).toSorted(),
      (found) =>
        registered.has(found)
          ? Effect.succeed(found)
          : Effect.map(git.locate(found), (repo) =>
              Option.match(repo, {
                onNone: () => found,
                onSome: ({ primaryPath }) => primaryPath,
              }),
            ),
      { concurrency: 8 },
    );
    const repos = primaries.filter((primary) => !registered.has(primary));
    return { repos, known: primaries.length - repos.length };
  });

  // A repo that still lists one of the project's worktrees is the one that
  // moved. Past that, a repo by the same name.
  const whereabouts = Effect.fn("Projects.whereabouts")(function* (
    project: Registry.RegisteredProject,
  ) {
    const bases = yield* layout.managedBases(project);
    const registered = new Set(
      (yield* registry.projects).map((entry) => entry.path),
    );
    const name = path.basename(project.path);
    // Only a repo with linked worktrees is worth a git run.
    const isTied = Effect.fnUntraced(
      function* (repo: string) {
        if (!(yield* isDirectory(fs, path.join(repo, ".git", "worktrees")))) {
          return false;
        }
        const entries = yield* git.listWorktrees(repo);
        return entries.some((entry) => isManagedPath(entry.path, bases));
      },
      Effect.orElseSucceed(() => false),
    );
    const candidates = Effect.fnUntraced(function* (
      root: string,
      skip?: string,
    ) {
      const repos = yield* walk(root, 0, skip);
      return repos.filter((repo) => !registered.has(repo)).toSorted();
    });
    // Inside home only: past it, a walk would cover whole volumes.
    let near = home;
    for (
      let dir = path.dirname(project.path);
      dir !== home && isSameOrInside(dir, home);
      dir = path.dirname(dir)
    ) {
      if (yield* isDirectory(fs, dir)) {
        near = dir;
        break;
      }
    }
    let repos = yield* candidates(near);
    let tied = yield* Effect.filter(repos, isTied, { concurrency: 8 });
    // A repo by the same name nearby still loses to the one that moved
    // further.
    if (tied.length === 0 && near !== home) {
      const further = yield* candidates(home, near);
      tied = yield* Effect.filter(further, isTied, { concurrency: 8 });
      repos = [...repos, ...further];
    }
    const named = repos.filter(
      (repo) => path.basename(repo) === name && !tied.includes(repo),
    );
    return [...tied, ...named];
  });

  const leftovers = Effect.fn("Projects.leftovers")(function* (
    project: Registry.ListedProject,
  ) {
    const [checkouts, { paths }] = yield* Effect.all(
      [
        worktrees.identities(project).pipe(Effect.orElseSucceed(() => [])),
        terrier.listing,
      ],
      { concurrency: 2 },
    );
    return {
      worktrees: checkouts.filter((checkout) => !checkout.isPrimary).length,
      inTerrier: paths.includes(project.path),
    };
  });

  const deletable = Effect.fnUntraced(function* (
    project: Registry.ListedProject,
  ) {
    const others = (yield* registry.listed)
      .filter((it) => it.id !== project.id)
      .map((it) => it.path);
    const holds = [home, dataDir, ...others].filter((held) =>
      isSameOrInside(held, project.path),
    );
    if (holds.length > 0) {
      return yield* new DeleteRefused({ reason: "holds", paths: holds });
    }
    const checkouts = yield* Effect.forEach(
      yield* worktrees.identities(project),
      (checkout) =>
        Effect.map(fs.exists(checkout.path), (there) => ({ checkout, there })),
      { concurrency: 8 },
    );
    const dirty = yield* Effect.filter(
      checkouts.filter((it) => it.there),
      ({ checkout }) =>
        Effect.map(git.changedCount(checkout.path), (count) => count > 0),
      { concurrency: 8 },
    );
    if (dirty.length > 0) {
      return yield* new DeleteRefused({
        reason: "uncommitted",
        paths: dirty.map(({ checkout }) => checkout.path),
      });
    }
    return checkouts;
  });

  const checkDeletable = Effect.fn("Projects.checkDeletable")(function* (
    project: Registry.ListedProject,
  ) {
    yield* deletable(project);
  });

  const removeWithFiles = Effect.fn("Projects.removeWithFiles")(function* (
    project: Registry.ListedProject,
    reporter: Worktrees.Reporter,
  ) {
    const checkouts = yield* deletable(project);
    for (const { checkout: worktree, there } of checkouts) {
      if (worktree.isPrimary) continue;
      yield* worktrees.remove(
        { project, worktree },
        // A teardown has no folder to run in once it went by hand.
        {
          force: false,
          keepBranch: true,
          skipCleanup: !there,
          preflighted: true,
        },
        reporter,
      );
    }
    yield* releaseHolders({ projectId: project.id });
    // The teardowns and the holders let go since the check, and either may
    // have written to the primary.
    const primary = checkouts.find(({ checkout }) => checkout.isPrimary);
    if (primary?.there && (yield* git.changedCount(project.path)) > 0) {
      return yield* new DeleteRefused({
        reason: "uncommitted",
        paths: [project.path],
      });
    }
    yield* fs.remove(project.path, { recursive: true, force: true });
    yield* registry.unregister(project);
  });

  return Projects.of({
    add,
    register,
    scan,
    whereabouts,
    leftovers,
    checkDeletable,
    removeWithFiles,
  });
});

export const layer = Layer.effect(Projects, make);
