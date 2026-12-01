// Worktrees' listing: which checkouts a project has (their identities),
// the marks on them, and what each one's row says (its sync, changes,
// commits and marks), the base every other area builds on.
import { hasWorktreeData } from "@shigomori/contracts/schemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import * as Config from "../Config.ts";
import * as Git from "../Git.ts";
import type { UpstreamSync } from "../Git.ts";
import {
  pickBaseRef,
  shortRefName,
  splitRemoteRef,
  type WorktreeEntry,
} from "../gitParse.ts";
import * as Layout from "../Layout.ts";
import { isAbsent } from "../platformErrors.ts";
import * as Registry from "../Registry.ts";
import type { RegisteredProject } from "../Registry.ts";
import {
  idleShelfAfter,
  idleShelfCandidate,
  idleShelfTakes,
  lastTouchedAt,
  type ShelfObservation,
  type ShelfSnapshot,
  shelfWorked,
  snapshotOf,
} from "../shelf.ts";
import * as WorktreeData from "../WorktreeData.ts";
import { isManagedPath, worktreeIdFromPath } from "../worktreeLayout.ts";
import {
  type IdentityRow,
  type Located,
  RECENT_COMMITS,
  ROW_SLOTS,
  type WorktreeIdentity,
  type WorktreeRow,
  across,
  deriveBranch,
  externalWorktreeName,
  isAgentWorking,
  isShelved,
  nonEmpty,
  primaryCheckoutPath,
  primaryFirst,
  sessionsOf,
} from "./documents.ts";
import { mtimeOf } from "../entries.ts";

const NO_RELATION = { behindPrimary: 0, mergedIntoPrimary: false };

// A branch's own base: the branch git config names and the ref it
// resolves to.
type ResolvedBase = {
  readonly ref: string;
  readonly fullRef: string;
  readonly branch: string;
};

// A worktree's base among the resolved ones (measuredRefsOf): none for
// the primary checkout and a detached HEAD.
export const baseOf = (
  bases: ReadonlyMap<string, ResolvedBase>,
  worktree: Pick<WorktreeIdentity, "branch" | "isPrimary" | "detached">,
): ResolvedBase | undefined =>
  worktree.isPrimary || worktree.detached
    ? undefined
    : bases.get(worktree.branch);

const baseField = (base: ResolvedBase | undefined) =>
  base === undefined ? {} : { base: { ref: base.ref, branch: base.branch } };

const identityRowOf = (
  worktree: WorktreeIdentity,
  marked: {
    readonly shelved: ReadonlySet<string>;
    readonly autoPull: ReadonlySet<string>;
    readonly agentSessions: Registry.BoundSessions;
  },
  refs: Pick<IdentityRow, "primaryRef" | "primaryBranch" | "base">,
): IdentityRow =>
  Object.assign(
    {
      id: worktree.id,
      projectId: worktree.projectId,
      name: worktree.name,
      branch: worktree.branch,
      path: worktree.path,
      isPrimary: worktree.isPrimary,
      isExternal: worktree.isExternal,
      detached: worktree.detached,
      shelved: isShelved(worktree, marked.shelved),
      autoPull: marked.autoPull.has(worktree.id),
      agentWorking: isAgentWorking(worktree, marked),
    },
    refs,
  );

// What a row's counts are read from, as one key: HEAD's commit, its
// upstream's, the primary's, and `graph`, every remote's with the
// shallow boundary and the grafts. No setting changes a count, so the
// same key reads the same counts. Undefined when a commit isn't among
// the tips (an unborn branch, an upstream outside the branches and
// remotes), or a replacement ref is, which core.useReplaceRefs can turn
// off.
const countsKeyOf = (
  entry: WorktreeEntry,
  worktree: Pick<WorktreeIdentity, "isPrimary">,
  context: { readonly primaryFullRef: string },
  base: ResolvedBase | undefined,
  tips: Effect.Success<ReturnType<Git.Git["Service"]["refTips"]>>,
  graph: string,
) => {
  const branch = entry.detached ? undefined : tips.get(entry.branch);
  const head = entry.detached ? entry.head : branch?.tip;
  const upstream = branch?.upstream ?? "";
  const primary =
    context.primaryFullRef === "" ? "" : tips.get(context.primaryFullRef)?.tip;
  const baseTip = base === undefined ? "" : tips.get(base.fullRef)?.tip;
  if (
    !head ||
    primary === undefined ||
    baseTip === undefined ||
    [...tips.keys()].some((ref) => ref.startsWith("refs/replace/")) ||
    (upstream !== "" &&
      !upstream.startsWith("refs/heads/") &&
      !upstream.startsWith("refs/remotes/"))
  )
    return undefined;
  const upstreamTip = tips.get(upstream)?.tip ?? "";
  return {
    key: JSON.stringify([
      head,
      entry.detached,
      worktree.isPrimary,
      upstream,
      upstreamTip,
      context.primaryFullRef,
      primary,
      base?.fullRef ?? "",
      baseTip,
      graph,
    ]),
    head,
    hasUpstream: upstreamTip !== "",
  };
};

// Whether counts were read in full at their key's commits. The probes
// answer a failed read with what looks like an answer, which kept
// would outlive the failure: a log beside them that isn't HEAD's, an
// upstream other than the one the key saw, a relation or count that
// wasn't read. A diverged branch's are never kept: its merge check
// reads the merge settings and attributes.
const readAt = (
  counts: {
    readonly sync: UpstreamSync;
    readonly relation: Option.Option<unknown>;
    readonly unpushed: Option.Option<number>;
  },
  commits: ReadonlyArray<{ readonly hash: string }>,
  read: { readonly head: string; readonly hasUpstream: boolean },
) => {
  const [newest] = commits;
  const { ahead, behind, hasUpstream } = counts.sync;
  return (
    newest !== undefined &&
    read.head.startsWith(newest.hash) &&
    hasUpstream === read.hasUpstream &&
    !(ahead > 0 && behind > 0) &&
    Option.isSome(counts.relation) &&
    Option.isSome(counts.unpushed)
  );
};

export const makeListing = Effect.gen(function* () {
  const git = yield* Git.Git;
  const config = yield* Config.Config;
  const layout = yield* Layout.Layout;
  const registry = yield* Registry.Registry;
  const data = yield* WorktreeData.WorktreeData;
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const deviceFlag = config.device;

  // The project's settings and its default branch, which count only
  // once it is configured (it has one).
  const projectSettings = (project: RegisteredProject) =>
    config
      .read(Config.projectScope(project))
      .pipe(Effect.map(Config.projectSettingsOf));

  // What `git worktree list` reads, read with no git: where the common
  // dir really is, its HEAD and config, the names under `worktrees/`,
  // and each linked worktree's gitdir, HEAD and lock, with the reftable
  // stacks a repository in that format keeps HEAD in. A branch's commit
  // isn't among them, and no identity carries one (a detached one's is
  // its HEAD). Each by its content, inode and mtime: a change undone (a
  // rebase back on its branch, a checkout and back) reads the same, but
  // git renames a new HEAD, config or table list into place and
  // rewrites a gitdir in place, with a later mtime. And the names by
  // their directory's mtime too, which moves with one added and removed
  // between two reads beside another (git drops the directory with its
  // last). None when one can't be read, or the common dir isn't found
  // this way.
  const worktreeFilesOf = (projectPath: string) =>
    Effect.gen(function* () {
      const common = yield* Git.commonDirOf(projectPath);
      if (common === null) return Option.none<string>();
      const worktrees = path.join(common, "worktrees");
      const names = yield* fs
        .readDirectory(worktrees)
        .pipe(Effect.catchIf(isAbsent, () => Effect.succeed<string[]>([])));
      const named = yield* fs.stat(worktrees).pipe(
        Effect.map((info) =>
          Option.getOrNull(Option.map(info.mtime, (date) => date.getTime())),
        ),
        Effect.catchIf(isAbsent, () => Effect.succeed(null)),
      );
      const files = [
        "HEAD",
        "config",
        "reftable/tables.list",
        ...names
          .toSorted()
          .flatMap((name) =>
            ["gitdir", "HEAD", "locked", "reftable/tables.list"].map(
              (file) => `worktrees/${name}/${file}`,
            ),
          ),
      ];
      const seen = yield* Effect.forEach(
        files,
        (file) => {
          const at = path.join(common, file);
          return Effect.all([fs.stat(at), fs.readFileString(at)]).pipe(
            Effect.map(([info, text]) => [
              Option.getOrNull(Option.map(info.ino, String)),
              Option.getOrNull(
                Option.map(info.mtime, (date) => date.getTime()),
              ),
              text,
            ]),
            Effect.catchIf(isAbsent, () => Effect.succeed(null)),
          );
        },
        { concurrency: "unbounded" },
      );
      const real = yield* fs.realPath(common);
      return Option.some(JSON.stringify([real, named, files, seen]));
    }).pipe(
      Effect.provide(platform),
      Effect.orElseSucceed(() => Option.none<string>()),
    );

  // The shallow boundary and the grafts of a project's repository, read
  // off its common dir. None when they can't be read this way.
  const graftsOf = (projectPath: string) =>
    Effect.gen(function* () {
      const common = yield* Git.commonDirOf(projectPath);
      if (common === null) return Option.none<string>();
      const read = (file: string) =>
        fs
          .readFileString(path.join(common, file))
          .pipe(Effect.catchIf(isAbsent, () => Effect.succeed("")));
      return Option.some(
        JSON.stringify(
          yield* Effect.all([read("shallow"), read("info/grafts")], {
            concurrency: 2,
          }),
        ),
      );
    }).pipe(
      Effect.provide(platform),
      Effect.orElseSucceed(() => Option.none<string>()),
    );

  // git's last `worktree list` of each project and the files it was read
  // from, answered again while they say the same. Kept only when they
  // read the same before git ran and after: a change git saw as it ran,
  // which they could read as undone later, is asked of git again. One
  // that comes and goes within the run and leaves them as they were (a
  // lock, a project's only linked worktree) goes unseen.
  const lastListed = new Map<
    string,
    { readonly files: string; readonly entries: ReadonlyArray<WorktreeEntry> }
  >();
  const listWorktrees = Effect.fn(function* (projectPath: string) {
    const files = yield* worktreeFilesOf(projectPath);
    const last = lastListed.get(projectPath);
    if (Option.isSome(files) && last?.files === files.value) {
      return last.entries;
    }
    const entries = yield* git.listWorktrees(projectPath);
    const after = yield* worktreeFilesOf(projectPath);
    if (
      Option.isSome(files) &&
      Option.isSome(after) &&
      after.value === files.value
    ) {
      lastListed.set(projectPath, { files: files.value, entries });
    } else {
      lastListed.delete(projectPath);
    }
    return entries;
  });

  // Each checkout with the entry git listed it as.
  const checkoutsOf = Effect.fn(function* (project: RegisteredProject) {
    const entries = yield* listWorktrees(project.path);
    const bases = yield* layout.managedBases(project);
    const codexNames = yield* Effect.cached(deviceFlag("codexWorktreeNames"));
    const primaryPath = primaryCheckoutPath(entries, project.path);
    const found: Array<{
      readonly worktree: WorktreeIdentity;
      readonly entry: WorktreeEntry;
    }> = [];
    for (const entry of entries) {
      if (entry.bare) continue;
      const isPrimary = entry.path === primaryPath;
      const isExternal = !isManagedPath(entry.path, bases);
      // The primary keeps its folder's name.
      const name =
        isExternal && !isPrimary && (yield* codexNames)
          ? externalWorktreeName(path, entry.path, project.path)
          : path.basename(entry.path);
      found.push({
        worktree: {
          id: worktreeIdFromPath(entry.path),
          projectId: project.id,
          name,
          branch: deriveBranch(entry),
          path: entry.path,
          isPrimary,
          isExternal,
          detached: entry.detached,
          locked: entry.locked,
        },
        entry,
      });
    }
    return found;
  });

  const identities = Effect.fn("Worktrees.identities")(function* (
    project: RegisteredProject,
  ) {
    return (yield* checkoutsOf(project)).map(({ worktree }) => worktree);
  });

  // The project's primary ref, the default-branch setting honored, and
  // its remotes alongside.
  const primaryRefOf = Effect.fn(function* (project: RegisteredProject) {
    const [remotes, { settings, defaultBranch }] = yield* Effect.all(
      [git.listRemotes(project.path), projectSettings(project)],
      { concurrency: 2 },
    );
    const fullRef = Option.getOrElse(
      yield* git.resolvePrimaryRef(project.path, defaultBranch, remotes),
      () => "",
    );
    const primaryRef = shortRefName(fullRef);
    // The ref's local branch: "main" for "origin/main", and for a remote
    // ref whose remote is gone, its name past the first segment. So the
    // branch equals the ref exactly when the ref is a local branch.
    const primaryBranch = fullRef.startsWith("refs/remotes/")
      ? (splitRemoteRef(primaryRef, remotes)?.branch ??
        primaryRef.slice(primaryRef.indexOf("/") + 1))
      : primaryRef;
    return {
      remotes,
      primaryFullRef: fullRef,
      primaryRef,
      primaryBranch,
      settings,
    };
  });

  // The primary ref, and the bases of the branches `worktrees` have out
  // (every branch's without them), each resolved to its ref. None is
  // kept that doesn't resolve or is the primary branch, which a branch
  // without one is measured against anyway. The refs are read only when
  // one has a base.
  const measuredRefsOf = Effect.fn(function* (
    project: RegisteredProject,
    worktrees?: ReadonlyArray<Pick<WorktreeIdentity, "branch">>,
  ) {
    const [primary, configured] = yield* Effect.all(
      [primaryRefOf(project), git.branchBases(project.path)],
      { concurrency: 2 },
    );
    const bases = new Map<string, ResolvedBase>();
    const wanted = (
      worktrees === undefined
        ? [...configured]
        : worktrees.flatMap(({ branch }) => {
            const base = configured.get(branch);
            return base === undefined ? [] : [[branch, base] as const];
          })
    ).filter(([, base]) => base !== primary.primaryBranch);
    if (wanted.length === 0) return { ...primary, bases };
    const refs = yield* Effect.option(git.branchRefs(project.path));
    if (Option.isNone(refs)) return { ...primary, bases };
    for (const [branch, base] of wanted) {
      const fullRef = pickBaseRef(refs.value, base, primary.remotes);
      if (fullRef !== undefined) {
        bases.set(branch, {
          ref: shortRefName(fullRef),
          fullRef,
          branch: base,
        });
      }
    }
    return { ...primary, bases };
  });

  // The marks, with any worktree shelved the shelf's snapshots, and with
  // the idle shelf on the unshelve times, read before the probes: a
  // snapshot taken after a row's probes started must not be compared
  // against them, and an unshelve after them wins over the idle shelf.
  const marks = Effect.gen(function* () {
    const [shelved, autoPull, agentSessions, idleAfter] = yield* Effect.all(
      [
        registry.marked("shelved"),
        registry.marked("autoPull"),
        registry.agentSessions,
        Effect.map(config.device("autoShelveDays"), idleShelfAfter),
      ],
      { concurrency: 4 },
    );
    const snapshots = new Map<string, ShelfSnapshot>(
      shelved.size === 0
        ? []
        : (yield* sql<ShelfSnapshot & { worktree_id: string }>`
              SELECT worktree_id, at, head, changed FROM shelf_snapshots`.pipe(
            Effect.orElseSucceed(() => []),
          )).map(({ worktree_id, ...snapshot }) => [worktree_id, snapshot]),
    );
    const unshelvedAt = new Map<string, number>(
      idleAfter === 0
        ? []
        : (yield* sql<{ worktree_id: string; at: number }>`
              SELECT worktree_id, at FROM unshelved_at`.pipe(
            Effect.orElseSucceed(() => []),
          )).map(({ worktree_id, at }) => [worktree_id, at]),
    );
    return {
      shelved,
      autoPull,
      agentSessions,
      snapshots,
      idleAfter,
      unshelvedAt,
    };
  });

  // What every row of one project is built against, read once.
  // `worktrees` narrows the bases read to theirs.
  const contextOf = Effect.fn(function* (
    project: RegisteredProject,
    marked: Effect.Success<typeof marks>,
    worktrees?: ReadonlyArray<WorktreeIdentity>,
  ) {
    const primary = yield* measuredRefsOf(project, worktrees);
    const chain = yield* Effect.cached(
      git.firstParentChain(project.path, primary.primaryFullRef),
    );
    return { project, ...primary, ...marked, chain };
  });
  type RowContext = Effect.Success<ReturnType<typeof contextOf>>;

  // The mtime of a file in a linked worktree's admin dir, epoch ms. 0
  // for the primary checkout, whose .git is a directory, and when there
  // is none to read.
  const adminMtime = (worktreePath: string, ...file: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const admin = yield* git.adminDirOf(worktreePath);
      if (Option.isNone(admin)) return 0;
      const info = yield* fs.stat(path.join(admin.value, ...file));
      return Math.max(mtimeOf(info), 0);
    }).pipe(Effect.orElseSucceed(() => 0));

  // When the linked worktree was added: its commondir file, which `git
  // worktree add` writes once.
  const createdAtOf = (worktreePath: string) =>
    adminMtime(worktreePath, "commondir");

  // When HEAD last moved: its HEAD reflog, which every commit, checkout,
  // rebase and reset appends to.
  const headMovedAt = (worktreePath: string) =>
    adminMtime(worktreePath, "logs", "HEAD");

  // The branch a rebase replays in a detached checkout, read off its
  // files with no git: the primary's git dir is its .git, a linked
  // one's the admin dir its .git names. Null when none is under way.
  const rebasingOf = (worktree: WorktreeIdentity) =>
    worktree.detached
      ? git
          .adminDirOf(worktree.path)
          .pipe(
            Effect.flatMap((admin) =>
              git.rebasingBranch(
                Option.getOrElse(admin, () => path.join(worktree.path, ".git")),
              ),
            ),
          )
      : Effect.succeed(null);

  const descriptionOf = (worktree: WorktreeIdentity) =>
    hasWorktreeData(worktree)
      ? data.description(worktree.projectId, worktree.id)
      : Effect.succeed(WorktreeData.NO_DESCRIPTION);

  // How the branch sits against the primary, with how far behind
  // measured against its own base when it has one.
  const relationOf = (worktree: WorktreeIdentity, context: RowContext) => {
    if (context.primaryRef === "" || worktree.isPrimary || worktree.detached)
      return Effect.succeedSome(NO_RELATION);
    const relation = git.primaryRelation({
      worktree: worktree.path,
      primaryRef: context.primaryFullRef,
      chain: context.chain,
    });
    const base = baseOf(context.bases, worktree);
    if (base === undefined) return relation;
    return Effect.zipWith(
      relation,
      git.aheadBehind(worktree.path, base.fullRef),
      (read, against) =>
        Option.flatMap(read, (r) =>
          Option.map(against, ({ behind }) => ({
            ...r,
            behindPrimary: behind,
          })),
        ),
      { concurrent: true },
    );
  };

  // What of a row only its refs decide: how it sits against its
  // upstream, the primary, its own base and every remote.
  const countsOf = (worktree: WorktreeIdentity, context: RowContext) =>
    Effect.all(
      {
        sync: git.upstreamSync(worktree.path),
        relation: relationOf(worktree, context),
        unpushed: git.unpushedCount(worktree.path),
      },
      { concurrency: "unbounded" },
    );
  type Counts = Effect.Success<ReturnType<typeof countsOf>>;

  // A row, and when its probes started, which the shelf compares at.
  const probe = (
    worktree: WorktreeIdentity,
    context: RowContext,
    counts: Effect.Effect<Counts> = countsOf(worktree, context),
  ) =>
    Effect.gen(function* () {
      const at = yield* Clock.currentTimeMillis;
      const probes = yield* Effect.all(
        {
          changes: Effect.result(git.workingTreeChanges(worktree.path)),
          commits: git.listCommits(worktree.path, {
            skip: 0,
            count: RECENT_COMMITS,
          }),
          counts,
          createdAt: createdAtOf(worktree.path),
          rebasing: rebasingOf(worktree),
          described: descriptionOf(worktree),
        },
        { concurrency: "unbounded" },
      );
      const changes = Result.getOrElse(probes.changes, () => ({
        count: null,
        lastChangeAt: 0,
      }));
      const { commits } = probes;
      const { sync } = probes.counts;
      const relation = Option.getOrElse(
        probes.counts.relation,
        () => NO_RELATION,
      );
      const { title, description } = probes.described;
      const row: WorktreeRow = {
        id: worktree.id,
        projectId: worktree.projectId,
        name: worktree.name,
        branch: worktree.branch,
        path: worktree.path,
        ahead: sync.ahead,
        behind: sync.behind,
        hasUpstream: sync.hasUpstream,
        hasRemote: context.remotes.length > 0,
        divergedClean: sync.divergedClean,
        behindPrimary: relation.behindPrimary,
        unpushedCount: Option.getOrElse(probes.counts.unpushed, () => 0),
        ...nonEmpty("primaryRef", context.primaryRef),
        ...nonEmpty("primaryBranch", context.primaryBranch),
        ...baseField(baseOf(context.bases, worktree)),
        mergedIntoPrimary: relation.mergedIntoPrimary,
        changedCount: changes.count,
        ...nonEmpty("lastChangeAt", changes.lastChangeAt),
        ...nonEmpty("createdAt", probes.createdAt),
        recentCommits: commits,
        isPrimary: worktree.isPrimary,
        isExternal: worktree.isExternal,
        detached: worktree.detached,
        ...nonEmpty("rebasing", probes.rebasing ?? ""),
        shelved: isShelved(worktree, context.shelved),
        // Unlike the shelf, any checkout can follow its upstream.
        autoPull: context.autoPull.has(worktree.id),
        agentWorking: isAgentWorking(worktree, context),
        agentSessions: sessionsOf(worktree, context),
        ...nonEmpty("title", title),
        ...nonEmpty("description", description),
        projectName: context.project.name,
      };
      return { row, at, counts: probes.counts };
    });
  type Probed = Effect.Success<ReturnType<typeof probe>>;

  // Settles every row of one listing against the shelf its marks read,
  // in one transaction: a shelved row without a snapshot gets one, a
  // shelved row worked in since comes back unshelved, and a row the idle
  // shelf takes goes on the shelf with its snapshot. A row whose status
  // failed is left alone. The listing read the marks before its probes
  // and acts after them, so each write checks again: a shelve or
  // unshelve in between (which drops the snapshot) wins over the
  // listing's stale view. An idle shelve lands only while the worktree
  // is still unmarked and hasn't been unshelved since the listing read
  // the unshelve times, a seed only while the worktree is still marked
  // and has none, and a retire only while the snapshot is the one
  // compared against. A retire counts as an unshelve.
  const settle = (
    probed: ReadonlyArray<Probed>,
    marked: Pick<
      Effect.Success<typeof marks>,
      "snapshots" | "idleAfter" | "unshelvedAt"
    >,
  ) => {
    const rows = probed.map(({ row }) => row);
    return Effect.gen(function* () {
      const seeds: Array<[string, ShelfSnapshot]> = [];
      const retires: Array<[string, number]> = [];
      const shelves: Array<[string, ShelfSnapshot]> = [];
      for (const { row, at } of probed) {
        if (row.changedCount === null) continue;
        const seen: ShelfObservation = {
          at,
          head: row.recentCommits[0]?.hash ?? "",
          changed: row.changedCount,
          lastChangeAt: row.lastChangeAt ?? 0,
          followsUpstream: row.autoPull && row.unpushedCount === 0,
        };
        if (!row.shelved) {
          if (marked.idleAfter === 0 || !idleShelfCandidate(row)) continue;
          const touched = lastTouchedAt(
            row,
            yield* headMovedAt(row.path),
            marked.unshelvedAt.get(row.id) ?? 0,
          );
          if (idleShelfTakes(touched, at, marked.idleAfter)) {
            shelves.push([row.id, snapshotOf(seen)]);
          }
          continue;
        }
        const snapshot = marked.snapshots.get(row.id);
        if (snapshot === undefined) seeds.push([row.id, snapshotOf(seen)]);
        else if (shelfWorked(snapshot, seen))
          retires.push([row.id, snapshot.at]);
      }
      if (seeds.length === 0 && retires.length === 0 && shelves.length === 0)
        return rows;
      const flipped = new Map<string, boolean>();
      yield* sql.withTransaction(
        Effect.gen(function* () {
          for (const [id, { at, head, changed }] of shelves) {
            const read = marked.unshelvedAt.get(id) ?? null;
            const shelved =
              yield* sql`INSERT INTO worktree_marks (worktree_id, mark)
                SELECT ${id}, 'shelved'
                WHERE (SELECT at FROM unshelved_at WHERE worktree_id = ${id}) IS ${read}
                ON CONFLICT DO NOTHING RETURNING worktree_id`;
            if (shelved.length === 0) continue;
            yield* sql`DELETE FROM unshelved_at WHERE worktree_id = ${id}`;
            yield* sql`INSERT INTO shelf_snapshots (worktree_id, at, head, changed)
                VALUES (${id}, ${at}, ${head}, ${changed})
                ON CONFLICT (worktree_id) DO UPDATE SET at = excluded.at,
                  head = excluded.head, changed = excluded.changed`;
            flipped.set(id, true);
          }
          for (const [id, { at, head, changed }] of seeds) {
            yield* sql`INSERT INTO shelf_snapshots (worktree_id, at, head, changed)
                SELECT ${id}, ${at}, ${head}, ${changed}
                WHERE EXISTS (SELECT 1 FROM worktree_marks
                  WHERE worktree_id = ${id} AND mark = 'shelved')
                ON CONFLICT (worktree_id) DO NOTHING`;
          }
          const now = yield* Clock.currentTimeMillis;
          for (const [id, at] of retires) {
            const retired = yield* sql`DELETE FROM shelf_snapshots
                WHERE worktree_id = ${id} AND at = ${at} RETURNING worktree_id`;
            if (retired.length === 0) continue;
            yield* sql`DELETE FROM worktree_marks
                WHERE worktree_id = ${id} AND mark = 'shelved'`;
            yield* sql`INSERT INTO unshelved_at (worktree_id, at)
                VALUES (${id}, ${now})
                ON CONFLICT (worktree_id) DO UPDATE SET at = excluded.at`;
            flipped.set(id, false);
          }
        }),
      );
      return rows.map((row) => {
        const shelved = flipped.get(row.id);
        return shelved === undefined
          ? row
          : Object.assign({}, row, { shelved });
      });
    }).pipe(
      // A failed write changes no row: the next listing tries again.
      Effect.catchTags({ SqlError: () => Effect.succeed(rows) }),
    );
  };

  // Each project's last listing's counts by worktree path, under the key
  // read before their probes: a ref that moved while they ran reads a
  // new key next time. A row the listing no longer has drops out.
  const keptCounts = new Map<
    string,
    ReadonlyMap<string, { readonly key: string; readonly counts: Counts }>
  >();

  const rowsOf = Effect.fn("Worktrees.rowsOf")(function* (
    project: RegisteredProject,
    marked: Effect.Success<typeof marks>,
  ) {
    const [found, context, tips, grafts, worktreeConfig] = yield* Effect.all(
      [
        checkoutsOf(project),
        contextOf(project, marked),
        Effect.option(git.refTips(project.path)),
        graftsOf(project.path),
        Effect.option(git.worktreeConfigOn(project.path)),
      ],
      { concurrency: 5 },
    );
    const entries = new Map(
      found.map(({ worktree, entry }) => [worktree.path, entry]),
    );
    // A worktree's own config can give its branch another upstream than
    // the tips read, so with it on (or unread) nothing is kept.
    const graph = Option.flatMap(
      Option.filter(tips, () => Option.exists(worktreeConfig, (on) => !on)),
      (all) =>
        Option.map(grafts, (files) =>
          [...all]
            .filter(([ref]) => !ref.startsWith("refs/heads/"))
            .map(([ref, { tip }]) => `${ref} ${tip}`)
            .concat(files)
            .join("\n"),
        ),
    );
    const kept = keptCounts.get(project.path);
    const keeping = new Map<
      string,
      { readonly key: string; readonly counts: Counts }
    >();
    const probed = yield* Effect.forEach(
      primaryFirst(found.map(({ worktree }) => worktree)),
      (worktree) =>
        Effect.gen(function* () {
          const entry = entries.get(worktree.path);
          const read =
            entry === undefined || Option.isNone(tips) || Option.isNone(graph)
              ? undefined
              : countsKeyOf(
                  entry,
                  worktree,
                  context,
                  baseOf(context.bases, worktree),
                  tips.value,
                  graph.value,
                );
          const last = kept?.get(worktree.path);
          if (read !== undefined && last?.key === read.key) {
            keeping.set(worktree.path, last);
            return yield* probe(worktree, context, Effect.succeed(last.counts));
          }
          const fresh = yield* probe(worktree, context);
          if (
            read !== undefined &&
            readAt(fresh.counts, fresh.row.recentCommits, read)
          ) {
            keeping.set(worktree.path, {
              key: read.key,
              counts: fresh.counts,
            });
          }
          return fresh;
        }),
      { concurrency: ROW_SLOTS },
    );
    keptCounts.set(project.path, keeping);
    return yield* settle(probed, context);
  });

  const list = Effect.fn("Worktrees.list")(function* (
    projects: ReadonlyArray<RegisteredProject>,
  ) {
    const marked = yield* marks;
    return yield* across(projects, (project) => rowsOf(project, marked));
  });

  const row = Effect.fn("Worktrees.row")(function* (
    located: Located,
    options: { readonly settle?: boolean } = {},
  ) {
    const context = yield* contextOf(located.project, yield* marks, [
      located.worktree,
    ]);
    const probed = yield* probe(located.worktree, context);
    if (!options.settle) return probed.row;
    const [settled] = yield* settle([probed], context);
    return settled ?? probed.row;
  });

  // The project's primary ref and each branch's own base as the
  // identity rows carry them, asked for or not. `worktrees` narrows the
  // bases read to theirs.
  const refsOf = (
    project: RegisteredProject,
    withPrimaryRef: boolean,
    worktrees?: ReadonlyArray<WorktreeIdentity>,
  ) =>
    withPrimaryRef
      ? measuredRefsOf(project, worktrees).pipe(
          Effect.map((primary) => (worktree: WorktreeIdentity) => ({
            ...nonEmpty("primaryRef", primary.primaryRef),
            ...nonEmpty("primaryBranch", primary.primaryBranch),
            ...baseField(baseOf(primary.bases, worktree)),
          })),
        )
      : Effect.succeed(() => ({}));

  const identityList = Effect.fn("Worktrees.identityList")(function* (
    projects: ReadonlyArray<RegisteredProject>,
    options: { readonly primaryRef: boolean },
  ) {
    const marked = yield* marks;
    return yield* across(projects, (project) =>
      Effect.all([identities(project), refsOf(project, options.primaryRef)], {
        concurrency: 2,
      }).pipe(
        Effect.map(([found, refs]) =>
          primaryFirst(found).map((worktree) =>
            identityRowOf(worktree, marked, refs(worktree)),
          ),
        ),
      ),
    );
  });

  const identityRow = Effect.fn("Worktrees.identityRow")(function* (
    located: Located,
    options: { readonly primaryRef: boolean },
  ) {
    const refs = yield* refsOf(located.project, options.primaryRef, [
      located.worktree,
    ]);
    return identityRowOf(
      located.worktree,
      yield* marks,
      refs(located.worktree),
    );
  });

  const primaryTarget = Effect.fn("Worktrees.primaryTarget")(function* (
    project: RegisteredProject,
  ) {
    const { remotes, primaryRef, primaryFullRef, primaryBranch } =
      yield* primaryRefOf(project);
    return {
      remotes,
      primaryRef,
      primaryFullRef,
      remote: splitRemoteRef(primaryRef, remotes)?.remote ?? "",
      primaryBranch,
    };
  });

  return {
    deviceFlag,
    projectSettings,
    identities,
    primaryRefOf,
    measuredRefsOf,
    primaryTarget,
    marks,
    descriptionOf,
    list,
    row,
    identityList,
    identityRow,
  };
});

export type ListingArea = Effect.Success<typeof makeListing>;
