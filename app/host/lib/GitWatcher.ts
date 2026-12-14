import { gitContract } from "@shigomori/contracts/modules/git";
import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Git from "@shigomori/engine/Git";
import type * as Registry from "@shigomori/engine/Registry";
import { splitZ } from "@shigomori/engine/gitParse";
import { isNotFound } from "@shigomori/engine/platformErrors";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import { listedProjects } from "@host/lib/projects";
import * as TreeWatch from "@host/lib/watchTree";
import * as HostPushes from "./HostPushes";
import * as Views from "./Views";

const DEBOUNCE_MS = 300;
const EDIT_WINDOW = "1 second";
const VERDICTS_KEPT = 10_000;
const BACKSTOP = Duration.seconds(10);
const STEP_TIMEOUT = Duration.seconds(5);

const OPERATION_MARKERS = [
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "SQUASH_MSG",
  "BISECT_LOG",
  "sequencer",
  "rebase-merge",
  "rebase-apply",
];

// Allowlist prevents watch loops from objects/, logs/, FETCH_HEAD, and .lock
// files.
const RELEVANT = [
  /^(HEAD|ORIG_HEAD|packed-refs)$/,
  /^config$/,
  /^refs(\/|$)/,
  /^worktrees\/[^/]+(\/(HEAD|ORIG_HEAD))?$/,
  // Reftable repos keep HEAD and refs/ as unchanging stubs.
  /^(worktrees\/[^/]+\/)?reftable\/tables\.list$/,
  new RegExp(
    String.raw`^(worktrees\/[^/]+\/)?(${OPERATION_MARKERS.join("|")})$`,
  ),
];
const RELEVANT_FOLDER =
  /^(refs(\/.*)?|worktrees(\/[^/]+)?|(worktrees\/[^/]+\/)?reftable)$/;
const outsideRelevant: TreeWatch.LeaveOut = (folders) =>
  Effect.succeed(
    new Set(folders.filter((folder) => !RELEVANT_FOLDER.test(folder))),
  );
const OWN_REFS = /^refs\/shigomori(\/|$)/;
const INDEX = /^(worktrees\/[^/]+\/)?index$/;

const GIT_SEGMENT = /(^|\/)\.git(\/|$)/;

function isWorkingTreeChange(file: string): boolean {
  return !GIT_SEGMENT.test(file);
}

const isGitignore = (file: string) =>
  file === ".gitignore" || file.endsWith("/.gitignore");

function isRelevantGitPath(file: string): boolean {
  if (file.endsWith(".lock")) return false;
  if (OWN_REFS.test(file)) return false;
  return RELEVANT.some((pattern) => pattern.test(file));
}

function isIndexPath(file: string): boolean {
  return INDEX.test(file);
}

const workingTreesOf = (projectPath: string, gitDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const found = new Set<string>();
    const add = (tree: string) =>
      fs.realPath(tree).pipe(
        Effect.map((real) => {
          found.add(real);
        }),
        Effect.ignore,
      );
    if (
      yield* fs
        .exists(path.join(projectPath, ".git"))
        .pipe(Effect.orElseSucceed(() => false))
    ) {
      yield* add(projectPath);
    }
    const entries = yield* fs
      .readDirectory(path.join(gitDir, "worktrees"))
      .pipe(Effect.orElseSucceed((): string[] => []));
    yield* Effect.forEach(
      entries,
      (entry) =>
        fs.readFileString(path.join(gitDir, "worktrees", entry, "gitdir")).pipe(
          Effect.option,
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.void,
              onSome: (pointer) => {
                const dotGit = pointer.trim();
                if (dotGit === "") return Effect.void;
                return add(
                  path.dirname(
                    path.isAbsolute(dotGit)
                      ? dotGit
                      : path.resolve(gitDir, dotGit),
                  ),
                );
              },
            }),
          ),
        ),
      { concurrency: 8, discard: true },
    );
    return found;
  });

type GitState = { readonly refs: string; readonly indexes: string };

const gitStateOf = (gitDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stampIfThere = (relative: string) =>
      fs.stat(path.join(gitDir, relative)).pipe(
        Effect.map((info) => {
          // Directory mtime moves on transient .lock files, so only presence
          // counts.
          if (info.type === "Directory") return `${relative}@dir`;
          const ino = Option.getOrElse(info.ino, () => 0);
          const mtime = Option.match(info.mtime, {
            onNone: () => 0,
            onSome: (date) => date.getTime(),
          });
          return `${relative}@${ino}:${mtime}:${info.size}`;
        }),
        Effect.catchIf(isNotFound, () => Effect.undefined),
      );
    const stamp = (relative: string) =>
      Effect.map(stampIfThere(relative), (seen) => seen ?? `${relative}@-`);
    const read = (relative: string) =>
      fs
        .readFileString(path.join(gitDir, relative))
        .pipe(Effect.catchIf(isNotFound, () => Effect.succeed("")));
    // Recursive readDirectory also fails NotFound if a nested dir disappears
    // mid-walk.
    const listed = (relative: string, recursive: boolean) => {
      const dir = path.join(gitDir, relative);
      return fs
        .readDirectory(dir, { recursive })
        .pipe(
          Effect.catchIf(isNotFound, (error) =>
            Effect.flatMap(fs.exists(dir), (there) =>
              there ? Effect.fail(error) : Effect.succeed<string[]>([]),
            ),
          ),
        );
    };
    const [worktreeNames, packedRefs, config, refNames] = yield* Effect.all(
      [
        listed("worktrees", false),
        stamp("packed-refs"),
        stamp("config"),
        listed("refs", true),
      ],
      { concurrency: "unbounded" },
    );
    const worktrees = worktreeNames.toSorted();
    const dirs = ["", ...worktrees.map((name) => `worktrees/${name}/`)];
    const dirReads = yield* Effect.forEach(
      dirs,
      (dir) =>
        Effect.all(
          [
            read(`${dir}HEAD`),
            read(`${dir}ORIG_HEAD`),
            Effect.forEach(
              OPERATION_MARKERS,
              (marker) => stamp(`${dir}${marker}`),
              { concurrency: "unbounded" },
            ),
            stamp(`${dir}reftable/tables.list`),
            stamp(`${dir}index`),
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.map(([head, origHead, markers, reftable, index]) => ({
            dir,
            head,
            origHead,
            markers,
            reftable,
            index,
          })),
        ),
      { concurrency: 8 },
    );
    const relevantRefs = refNames
      .toSorted()
      .map((ref) => path.join("refs", ref))
      .filter(isRelevantGitPath);
    const refStamps = yield* Effect.forEach(relevantRefs, stampIfThere, {
      concurrency: 16,
    });
    const parts = [packedRefs, config];
    const indexes: string[] = [];
    for (const entry of dirReads) {
      parts.push(
        entry.dir,
        entry.head,
        entry.origHead,
        ...entry.markers,
        entry.reftable,
      );
      indexes.push(entry.index);
    }
    for (const seen of refStamps) {
      if (seen !== undefined) parts.push(seen);
    }
    return {
      refs: parts.join("\n"),
      indexes: indexes.join("\n"),
    } satisfies GitState;
  });

const treeKey = (projectId: string, tree: string) => `${projectId}\0${tree}`;

export class GitWatcher extends Context.Service<
  GitWatcher,
  {
    readonly reconcile: Effect.Effect<void>;
    readonly indexWritten: Effect.Effect<
      Stream.Stream<string>,
      never,
      Scope.Scope
    >;
  }
>()("sm/host/GitWatcher") {}

export const indexWrittenIn = (projectId: string) =>
  Effect.flatMap(
    Effect.serviceOption(GitWatcher),
    Option.match({
      onNone: () => Effect.succeed(Stream.empty),
      onSome: (watcher) =>
        Effect.map(
          watcher.indexWritten,
          Stream.filter((written) => written === projectId),
        ),
    }),
  );

export const movedIn = (projectId: string) =>
  Views.either(
    Views.pushed(gitContract, "projectChanged", (moved) => {
      return moved.projectId === projectId;
    }),
    Views.pushed(gitContract, "refsRefreshed", (fetched) => {
      return fetched.projectId === projectId;
    }),
  );

// A push that names no worktree is for every checkout of its project.
export const filesChangedIn = (projectId: string, worktreeId?: string) =>
  Views.pushed(
    worktreesContract,
    "filesChanged",
    (changed) =>
      changed.projectId === projectId &&
      (worktreeId === undefined ||
        changed.worktreeId === undefined ||
        changed.worktreeId === worktreeId),
  );

type Moved = "git" | "index" | undefined;

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pushes = yield* HostPushes.HostPushes;
  const filesChanged = (projectId: string, checkout?: string) =>
    pushes.publish(worktreesContract, "filesChanged", {
      projectId,
      worktreeId:
        checkout === undefined ? undefined : worktreeIdFromPath(checkout),
    });
  const paths = yield* Path.Path;
  const git = yield* Git.Git;
  const engine = yield* Effect.context<Registry.Registry>();
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const watches = yield* FiberMap.make<string>();
  const treeWatches = yield* FiberMap.make<string>();
  const trees = new Map<string, ReadonlySet<string>>();
  const gitDirs = new Map<
    string,
    { readonly gitDir: string; readonly projectPath: string }
  >();
  const serial = yield* Semaphore.make(1);
  const indexWrites = yield* Effect.acquireRelease(
    PubSub.unbounded<string>(),
    PubSub.shutdown,
  );
  const states = new Map<string, GitState>();
  const hearing = new Map<string, number>();
  const hearingGit = new Set<string>();
  const stalled = new Map<
    string,
    { readonly until: number; readonly tries: number }
  >();
  let beats = 0;
  const failing = new Set<string>();
  // Keep at most one in-flight read per project so a hung volume doesn't
  // exhaust the thread pool.
  const reads = yield* FiberMap.make<string>();

  const readProject = (projectPath: string) =>
    Effect.gen(function* () {
      const gitDir = yield* Git.commonDirOf(projectPath);
      if (gitDir === null) return { gitDir, trees: new Set<string>() };
      const found = yield* workingTreesOf(projectPath, gitDir);
      const state = yield* gitStateOf(gitDir).pipe(Effect.option);
      return { gitDir, trees: found, state };
    }).pipe(Effect.provide(platform));
  type ProjectRead = Effect.Success<ReturnType<typeof readProject>>;

  const readOf = (projectId: string, projectPath: string) =>
    Effect.gen(function* () {
      if (yield* FiberMap.has(reads, projectId)) return "busy" as const;
      const fiber = yield* FiberMap.run(
        reads,
        projectId,
        readProject(projectPath),
        { onlyIfMissing: true },
      );
      const read = yield* Fiber.join(fiber).pipe(
        Effect.timeoutOption(STEP_TIMEOUT),
        Effect.exit,
      );
      // A failed read or racing interrupt is not a volume stall.
      if (Exit.isFailure(read)) return "busy" as const;
      return Option.isSome(read.value) ? read.value.value : ("late" as const);
    });

  const stall = (projectId: string) => {
    const tries = (stalled.get(projectId)?.tries ?? 0) + 1;
    stalled.set(projectId, {
      until: beats + 2 ** Math.min(tries, 5),
      tries,
    });
  };

  const checkoutsOf = new Map<string, ReadonlySet<string>>();
  // Trailing / on folders ensures deleted folders still match dir-only
  // .gitignore rules.
  const verdictsOf = new Map<string, Map<string, boolean>>();

  const ignoredOf = (checkout: string, asked: ReadonlySet<string>) =>
    asked.size === 0
      ? Effect.succeed(new Set<string>())
      : git
          .run(checkout, ["check-ignore", "--stdin", "-z"], {
            stdin: [...asked].join("\0"),
            okExitCodes: [1],
          })
          .pipe(
            Effect.timeout(STEP_TIMEOUT),
            Effect.map((out) => new Set(splitZ(out))),
          );

  const ignoredAmong = (
    checkout: string,
    verdicts: Map<string, boolean>,
    asked: ReadonlyArray<string>,
  ) =>
    Effect.gen(function* () {
      const key = (path: string) => `${checkout}\0${path}`;
      const fresh = yield* ignoredOf(
        checkout,
        new Set(asked.filter((path) => !verdicts.has(key(path)))),
      );
      const ignored = new Set<string>();
      for (const path of asked) {
        const isIgnored = verdicts.get(key(path)) ?? fresh.has(path);
        verdicts.set(key(path), isIgnored);
        if (isIgnored) ignored.add(path);
      }
      return ignored;
    });

  const unignoredAmong = (
    checkout: string,
    verdicts: Map<string, boolean>,
    files: ReadonlyArray<string>,
  ) =>
    Effect.gen(function* () {
      let left = files;
      for (let depth = 1; left.length > 0; depth += 1) {
        const steps = left.map((file) => {
          const parts = file.split("/");
          const asked =
            parts.length > depth ? `${parts.slice(0, depth).join("/")}/` : file;
          return { file, asked };
        });
        const ignored = yield* ignoredAmong(
          checkout,
          verdicts,
          steps.map((step) => step.asked),
        );
        const deeper: string[] = [];
        for (const step of steps) {
          if (ignored.has(step.asked)) continue;
          if (step.asked === step.file) return true;
          deeper.push(step.file);
        }
        left = deeper;
      }
      return false;
    });

  // Reset past cap because editor atomic saves generate fresh temp names.
  const verdictsFor = (projectId: string) => {
    let verdicts = verdictsOf.get(projectId);
    if (verdicts === undefined || verdicts.size > VERDICTS_KEPT) {
      verdicts = new Map();
      verdictsOf.set(projectId, verdicts);
    }
    return verdicts;
  };

  const placeOf = (projectId: string, tree: string, relative: string) => {
    const file = paths.join(tree, relative);
    let checkout = tree;
    for (const other of checkoutsOf.get(projectId) ?? []) {
      if (
        other.length > checkout.length &&
        file.startsWith(other + paths.sep)
      ) {
        checkout = other;
      }
    }
    const inCheckout = paths.relative(checkout, file).split(paths.sep);
    return { file, checkout, inCheckout: inCheckout.join("/") };
  };

  // The checkouts with an edit git would show, "rules" when one changed what
  // git ignores, or "all" when git could not say.
  const editedCheckouts = (
    projectId: string,
    tree: string,
    edits: ReadonlyArray<string>,
  ) =>
    Effect.gen(function* () {
      const verdicts = verdictsFor(projectId);
      const byCheckout = new Map<string, string[]>();
      for (const edit of edits) {
        const { checkout, inCheckout } = placeOf(projectId, tree, edit);
        const files = byCheckout.get(checkout) ?? [];
        files.push(inCheckout);
        byCheckout.set(checkout, files);
      }
      for (const [checkout, files] of byCheckout) {
        const rules = files.filter(isGitignore);
        if (yield* unignoredAmong(checkout, verdicts, rules)) {
          verdictsOf.delete(projectId);
          return "rules" as const;
        }
      }
      const edited: string[] = [];
      for (const [checkout, files] of byCheckout) {
        if (yield* unignoredAmong(checkout, verdicts, files)) {
          edited.push(checkout);
        }
      }
      return edited;
    }).pipe(Effect.orElseSucceed(() => "all" as const));

  const ignoredFolders =
    (projectId: string, tree: string): TreeWatch.LeaveOut =>
    (folders) =>
      Effect.gen(function* () {
        const checkouts = checkoutsOf.get(projectId) ?? new Set<string>();
        const verdicts = verdictsFor(projectId);
        const out = new Set<string>();
        const asked = new Map<
          string,
          Array<{ readonly folder: string; readonly question: string }>
        >();
        for (const folder of folders) {
          if (folder === ".git" || folder.endsWith("/.git")) {
            out.add(folder);
            continue;
          }
          const { file, checkout, inCheckout } = placeOf(
            projectId,
            tree,
            folder,
          );
          if (
            [...checkouts].some(
              (other) => other === file || other.startsWith(file + paths.sep),
            )
          ) {
            continue;
          }
          const questions = asked.get(checkout) ?? [];
          questions.push({ folder, question: `${inCheckout}/` });
          asked.set(checkout, questions);
        }
        for (const [checkout, questions] of asked) {
          const ignored = yield* ignoredAmong(
            checkout,
            verdicts,
            questions.map(({ question }) => question),
          );
          for (const { folder, question } of questions) {
            if (ignored.has(question)) out.add(folder);
          }
        }
        return out;
      }).pipe(Effect.orElseSucceed(() => new Set<string>()));

  const watchTree = (projectId: string, tree: string): Effect.Effect<void> =>
    TreeWatch.watchTree(fs, tree, ignoredFolders(projectId, tree)).pipe(
      Stream.tap(() =>
        Effect.sync(() => failing.delete(treeKey(projectId, tree))),
      ),
      Stream.filter((event) => isWorkingTreeChange(event.path)),
      Stream.groupedWithin(Number.POSITIVE_INFINITY, EDIT_WINDOW),
      Stream.runForEach((events) =>
        editedCheckouts(
          projectId,
          tree,
          events.map((event) => event.path),
        ).pipe(
          Effect.flatMap((seen) =>
            Effect.andThen(
              typeof seen === "string"
                ? filesChanged(projectId)
                : Effect.forEach(
                    seen,
                    (checkout) => filesChanged(projectId, checkout),
                    { discard: true },
                  ),
              // From a fiber of its own, since restarting the tree watch stops
              // this one.
              seen === "rules"
                ? Effect.forkDetach(
                    FiberMap.run(
                      treeWatches,
                      treeKey(projectId, tree),
                      watchTree(projectId, tree),
                    ),
                  )
                : Effect.void,
            ),
          ),
        ),
      ),
      Effect.ignore,
    );

  // Skip checkouts nested inside another watched checkout to avoid
  // double-counting.
  const followTrees = (projectId: string, checkouts: ReadonlySet<string>) =>
    Effect.gen(function* () {
      checkoutsOf.set(projectId, checkouts);
      const wanted = new Set(
        [...checkouts].filter(
          (tree) =>
            ![...checkouts].some((other) => tree.startsWith(other + paths.sep)),
        ),
      );
      const held = trees.get(projectId) ?? new Set<string>();
      for (const tree of held) {
        if (!wanted.has(tree)) {
          yield* FiberMap.remove(treeWatches, treeKey(projectId, tree));
          failing.delete(treeKey(projectId, tree));
        }
      }
      let ended = false;
      for (const tree of wanted) {
        const key = treeKey(projectId, tree);
        if (yield* FiberMap.has(treeWatches, key)) continue;
        if (held.has(tree) && !failing.has(key)) {
          ended = true;
          failing.add(key);
        }
        yield* FiberMap.run(treeWatches, key, watchTree(projectId, tree));
      }
      trees.set(projectId, wanted);
      if (ended) yield* filesChanged(projectId);
    });

  const dropTrees = (projectId: string) =>
    Effect.gen(function* () {
      for (const tree of trees.get(projectId) ?? []) {
        yield* FiberMap.remove(treeWatches, treeKey(projectId, tree));
        failing.delete(treeKey(projectId, tree));
      }
      trees.delete(projectId);
      checkoutsOf.delete(projectId);
      verdictsOf.delete(projectId);
    });

  const signal = (projectId: string, moved: Moved) => {
    if (moved !== undefined) verdictsOf.delete(projectId);
    if (moved === "git") {
      return pushes.publish(gitContract, "projectChanged", { projectId });
    }
    if (moved === "index") return PubSub.publish(indexWrites, projectId);
    return Effect.void;
  };

  const watch = (
    projectId: string,
    entry: { readonly gitDir: string; readonly projectPath: string },
  ) =>
    TreeWatch.watchTree(fs, entry.gitDir, outsideRelevant).pipe(
      Stream.filter(
        (event) => isRelevantGitPath(event.path) || isIndexPath(event.path),
      ),
      Stream.tap((event) =>
        Effect.sync(() => {
          if (!hearing.has(projectId)) hearing.set(projectId, beats);
          if (!isIndexPath(event.path)) hearingGit.add(projectId);
        }),
      ),
      Stream.debounce(DEBOUNCE_MS),
      Stream.runForEach(() =>
        Effect.gen(function* () {
          // Consume before reading so events arriving during the read start the
          // next burst.
          const heardGit = hearingGit.delete(projectId);
          const read = stalled.has(projectId)
            ? ("busy" as const)
            : yield* readOf(projectId, entry.projectPath);
          if (read === "late") stall(projectId);
          const moved =
            typeof read !== "string" && read.gitDir === entry.gitDir
              ? yield* apply(projectId, entry.projectPath, read)
              : undefined;
          hearing.delete(projectId);
          yield* signal(
            projectId,
            heardGit || moved === "git" ? "git" : "index",
          );
        }),
      ),
      Effect.ignore,
      // Guard against deleting an entry already replaced by reconcile.
      Effect.ensuring(
        Effect.sync(() => {
          hearing.delete(projectId);
          if (gitDirs.get(projectId) === entry) gitDirs.delete(projectId);
        }),
      ),
    );

  function apply(
    projectId: string,
    projectPath: string,
    read: ProjectRead,
  ): Effect.Effect<Moved> {
    return Effect.gen(function* () {
      let moved: Moved;
      const held = gitDirs.get(projectId);
      if (held !== undefined && held.gitDir !== read.gitDir) {
        gitDirs.delete(projectId);
        states.delete(projectId);
        yield* FiberMap.remove(watches, projectId);
        moved = "git";
      }
      if (read.gitDir === null) {
        yield* dropTrees(projectId);
        return moved;
      }
      yield* followTrees(projectId, read.trees);
      if (!gitDirs.has(projectId)) {
        const entry = { gitDir: read.gitDir, projectPath };
        gitDirs.set(projectId, entry);
        yield* FiberMap.run(watches, projectId, watch(projectId, entry));
      }
      if (!("state" in read) || Option.isNone(read.state)) return moved;
      const last = states.get(projectId);
      const now = read.state.value;
      states.set(projectId, now);
      if (last === undefined) return moved;
      if (last.refs !== now.refs) return "git";
      return last.indexes === now.indexes ? undefined : "index";
    }).pipe(serial.withPermits(1));
  }

  const forget = (projectId: string) =>
    Effect.gen(function* () {
      yield* FiberMap.remove(watches, projectId);
      gitDirs.delete(projectId);
      states.delete(projectId);
      hearing.delete(projectId);
      hearingGit.delete(projectId);
      stalled.delete(projectId);
      yield* dropTrees(projectId);
    }).pipe(serial.withPermits(1));

  let projects: ReadonlyArray<Registry.ListedProject> = [];

  const passes = yield* Semaphore.make(1);
  const pass = (relist: boolean) =>
    Effect.gen(function* () {
      if (relist) {
        const listed = yield* Effect.exit(
          listedProjects.pipe(Effect.provide(engine)),
        );
        if (Exit.isFailure(listed)) return;
        projects = listed.value;
      }
      const ids = new Set(projects.map((project) => project.id));
      const known = [
        ...gitDirs.keys(),
        ...trees.keys(),
        ...states.keys(),
        ...stalled.keys(),
      ];
      for (const projectId of new Set(known)) {
        if (!ids.has(projectId)) yield* forget(projectId);
      }
      const due = projects.filter(
        (project) => (stalled.get(project.id)?.until ?? -1) <= beats,
      );
      const scanned = yield* Effect.forEach(
        due,
        (project) =>
          Effect.map(readOf(project.id, project.path), (read) => ({
            project,
            read,
          })),
        { concurrency: 4 },
      );
      for (const { project, read } of scanned) {
        if (read === "busy") continue;
        if (read === "late") {
          stall(project.id);
          continue;
        }
        stalled.delete(project.id);
        const quiet = (hearing.get(project.id) ?? -2) < beats - 1;
        const moved = yield* apply(project.id, project.path, read);
        // Record git move even while debouncing so the pending watch fire
        // promotes to git.
        if (moved === "git") hearingGit.add(project.id);
        if (quiet) {
          yield* signal(
            project.id,
            hearingGit.delete(project.id) ? "git" : moved,
          );
        }
      }
    }).pipe(passes.withPermits(1));
  const reconcile = pass(true).pipe(Effect.withSpan("GitWatcher.reconcile"));

  // Initial reconcile runs in the background so host boot does not block on
  // walking every project's refs before accepting loopback connections.
  yield* Effect.forkScoped(
    reconcile.pipe(
      Effect.andThen(
        Effect.sleep(BACKSTOP).pipe(
          Effect.andThen(
            Effect.sync(() => {
              beats += 1;
            }),
          ),
          Effect.andThen(pass(false)),
          Effect.forever,
        ),
      ),
    ),
  );
  return GitWatcher.of({
    reconcile,
    indexWritten: PubSub.subscribe(indexWrites).pipe(
      Effect.map(Stream.fromSubscription),
    ),
  });
});

export const layer = Layer.effect(GitWatcher, make);
