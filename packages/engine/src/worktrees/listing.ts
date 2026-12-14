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
  type BranchRefs,
  branchRefsFromTips,
  pickBaseRef,
  shortRefName,
  splitRemoteRef,
  type WorktreeEntry,
} from "../gitParse.ts";
import { keptAnswers } from "../keptAnswers.ts";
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

type ResolvedBase = {
  readonly ref: string;
  readonly fullRef: string;
  readonly branch: string;
};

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

// Cache key for ref-derived counts. None while a replace ref exists, since
// core.useReplaceRefs can turn replacement off.
const countsKeyOf = (
  entry: WorktreeEntry,
  worktree: Pick<WorktreeIdentity, "isPrimary">,
  context: { readonly primaryFullRef: string },
  base: ResolvedBase | undefined,
  tips: Effect.Success<ReturnType<Git.Git["Service"]["refTips"]>>,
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
    ]),
    head,
    hasUpstream: upstreamTip !== "",
  };
};

// Whether the counts were read in full at the key's commits: the probes answer
// a failed read with what looks like an answer, which a cache would keep.
// Diverged branches are not cached because their merge check depends on git
// config and attributes.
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

  const projectSettings = (project: RegisteredProject) =>
    config
      .read(Config.projectScope(project))
      .pipe(Effect.map(Config.projectSettingsOf));

  // Fingerprints the files git worktree list reads (with inode and mtime so an
  // undone change still invalidates).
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

  // Cache only when the fingerprint matches before and after git runs to avoid
  // concurrent races.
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

  // Concurrent reads of the same project (e.g. multiple tree views waking on
  // one file edit) share a single worktree-list + managed-bases pass. The
  // worktree files are in the key, so a read asked after a create, move or
  // rename never joins one from before it.
  const checkoutsCache = yield* keptAnswers(
    ({
      project,
    }: {
      readonly project: RegisteredProject;
      readonly files: string | null;
    }) =>
      Effect.gen(function* () {
        const [entries, bases, codexNames] = yield* Effect.all(
          [
            listWorktrees(project.path),
            layout.managedBases(project),
            Effect.cached(deviceFlag("codexWorktreeNames")),
          ],
          { concurrency: 3 },
        );
        const primaryPath = primaryCheckoutPath(entries, project.path);
        const found: Array<{
          readonly worktree: WorktreeIdentity;
          readonly entry: WorktreeEntry;
        }> = [];
        for (const entry of entries) {
          if (entry.bare) continue;
          const isPrimary = entry.path === primaryPath;
          const isExternal = !isManagedPath(entry.path, bases);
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
      }),
    0,
  );
  const checkoutsOf = (project: RegisteredProject) =>
    Effect.flatMap(worktreeFilesOf(project.path), (files) =>
      checkoutsCache.get({ project, files: Option.getOrNull(files) }),
    );

  const identities = Effect.fn("Worktrees.identities")(function* (
    project: RegisteredProject,
  ) {
    return (yield* checkoutsOf(project)).map(({ worktree }) => worktree);
  });

  const primaryRefOf = Effect.fn(function* (
    project: RegisteredProject,
    preloadedRefs?: Effect.Effect<Option.Option<BranchRefs>>,
  ) {
    const [remotes, { settings, defaultBranch }, refs] = yield* Effect.all(
      [
        git.listRemotes(project.path),
        projectSettings(project),
        preloadedRefs ?? Effect.succeed(Option.none<BranchRefs>()),
      ],
      { concurrency: 3 },
    );
    const fullRef = Option.getOrElse(
      yield* git.resolvePrimaryRef(
        project.path,
        defaultBranch,
        remotes,
        Option.getOrUndefined(refs),
      ),
      () => "",
    );
    const primaryRef = shortRefName(fullRef);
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

  const measuredRefsOf = Effect.fn(function* (
    project: RegisteredProject,
    worktrees?: ReadonlyArray<Pick<WorktreeIdentity, "branch">>,
    preloadedRefs?: Effect.Effect<Option.Option<BranchRefs>>,
  ) {
    const [primary, configured] = yield* Effect.all(
      [primaryRefOf(project, preloadedRefs), git.branchBases(project.path)],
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
    const preloaded =
      preloadedRefs !== undefined ? yield* preloadedRefs : Option.none();
    const refs = Option.isSome(preloaded)
      ? preloaded
      : yield* Effect.option(git.branchRefs(project.path));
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

  // Read marks and snapshots before probes so a concurrent shelve or unshelve
  // wins over stale probe results.
  const marks = Effect.gen(function* () {
    const [markRows, agentSessions, idleAfter] = yield* Effect.all(
      [
        sql<{ worktree_id: string; mark: string }>`
          SELECT worktree_id, mark FROM worktree_marks`.pipe(
          Effect.orElseSucceed(() => []),
        ),
        registry.agentSessions,
        Effect.map(config.device("autoShelveDays"), idleShelfAfter),
      ],
      { concurrency: 3 },
    );
    const shelved = new Set<string>();
    const autoPull = new Set<string>();
    for (const { worktree_id, mark } of markRows) {
      if (mark === "shelved") shelved.add(worktree_id);
      else if (mark === "autoPull") autoPull.add(worktree_id);
    }
    const [snapshotRows, unshelvedRows] = yield* Effect.all(
      [
        shelved.size === 0
          ? Effect.succeed(
              [] as ReadonlyArray<ShelfSnapshot & { worktree_id: string }>,
            )
          : sql<ShelfSnapshot & { worktree_id: string }>`
              SELECT worktree_id, at, head, changed FROM shelf_snapshots`.pipe(
              Effect.orElseSucceed(() => []),
            ),
        idleAfter === 0
          ? Effect.succeed(
              [] as ReadonlyArray<{ worktree_id: string; at: number }>,
            )
          : sql<{ worktree_id: string; at: number }>`
              SELECT worktree_id, at FROM unshelved_at`.pipe(
              Effect.orElseSucceed(() => []),
            ),
      ],
      { concurrency: 2 },
    );
    const snapshots = new Map<string, ShelfSnapshot>(
      snapshotRows.map(({ worktree_id, ...snapshot }) => [
        worktree_id,
        snapshot,
      ]),
    );
    const unshelvedAt = new Map<string, number>(
      unshelvedRows.map(({ worktree_id, at }) => [worktree_id, at]),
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

  const contextOf = Effect.fn(function* (
    project: RegisteredProject,
    marked: Effect.Success<typeof marks>,
    worktrees?: ReadonlyArray<WorktreeIdentity>,
    preloadedRefs?: Effect.Effect<Option.Option<BranchRefs>>,
  ) {
    const primary = yield* measuredRefsOf(project, worktrees, preloadedRefs);
    const chain = yield* Effect.cached(
      git.firstParentChain(project.path, primary.primaryFullRef),
    );
    return { project, ...primary, ...marked, chain };
  });
  type RowContext = Effect.Success<ReturnType<typeof contextOf>>;

  const adminMtime = (worktreePath: string, ...file: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const admin = yield* git.adminDirOf(worktreePath);
      if (Option.isNone(admin)) return 0;
      const info = yield* fs.stat(path.join(admin.value, ...file));
      return Math.max(mtimeOf(info), 0);
    }).pipe(Effect.orElseSucceed(() => 0));

  // commondir is written once by git worktree add.
  const createdAtOf = (worktreePath: string) =>
    adminMtime(worktreePath, "commondir");

  const headMovedAt = (worktreePath: string) =>
    adminMtime(worktreePath, "logs", "HEAD");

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

  const descriptionOf = (
    worktree: WorktreeIdentity,
    descriptions?: ReadonlyMap<string, WorktreeData.Description>,
  ) =>
    !hasWorktreeData(worktree)
      ? Effect.succeed(WorktreeData.NO_DESCRIPTION)
      : descriptions !== undefined
        ? Effect.succeed(
            descriptions.get(worktree.id) ?? WorktreeData.NO_DESCRIPTION,
          )
        : data.description(worktree.projectId, worktree.id);

  const relationOf = (
    worktree: WorktreeIdentity,
    context: RowContext,
    head?: string,
  ) => {
    if (context.primaryRef === "" || worktree.isPrimary || worktree.detached)
      return Effect.succeedSome(NO_RELATION);
    const relation = git.primaryRelation({
      worktree: worktree.path,
      primaryRef: context.primaryFullRef,
      chain: context.chain,
      head,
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

  const countsOf = (
    worktree: WorktreeIdentity,
    context: RowContext,
    head?: string,
  ) =>
    Effect.all(
      {
        sync: git.upstreamSync(worktree.path),
        relation: relationOf(worktree, context, head),
        unpushed: git.unpushedCount(worktree.path),
      },
      { concurrency: "unbounded" },
    );
  type Counts = Effect.Success<ReturnType<typeof countsOf>>;
  type RecentCommits = WorktreeRow["recentCommits"];

  const probe = (
    worktree: WorktreeIdentity,
    context: RowContext,
    options: {
      readonly counts?: Effect.Effect<Counts>;
      readonly commits?: Effect.Effect<RecentCommits>;
      readonly createdAt?: Effect.Effect<number>;
      readonly descriptions?: ReadonlyMap<string, WorktreeData.Description>;
      readonly head?: string;
    } = {},
  ) =>
    Effect.gen(function* () {
      const at = yield* Clock.currentTimeMillis;
      const probes = yield* Effect.all(
        {
          changes: Effect.result(git.workingTreeChanges(worktree.path)),
          commits:
            options.commits ??
            git.listCommits(worktree.path, {
              skip: 0,
              count: RECENT_COMMITS,
            }),
          counts: options.counts ?? countsOf(worktree, context, options.head),
          createdAt: options.createdAt ?? createdAtOf(worktree.path),
          rebasing: rebasingOf(worktree),
          described: descriptionOf(worktree, options.descriptions),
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

  // Each write re-checks pre-probe state so concurrent shelve or unshelve
  // actions win.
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
      const idleCandidates =
        marked.idleAfter === 0
          ? []
          : probed.filter(
              ({ row }) =>
                row.changedCount !== null &&
                !row.shelved &&
                idleShelfCandidate(row),
            );
      const movedAtByPath = new Map(
        yield* Effect.forEach(
          idleCandidates,
          ({ row }) =>
            Effect.map(
              headMovedAt(row.path),
              (moved) => [row.path, moved] as const,
            ),
          { concurrency: 8 },
        ),
      );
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
            movedAtByPath.get(row.path) ?? 0,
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
    }).pipe(Effect.catchTags({ SqlError: () => Effect.succeed(rows) }));
  };

  type KeptProbe = {
    readonly key: string;
    readonly counts: Counts;
    readonly commits: RecentCommits;
    readonly createdAt: number;
  };
  const keptCounts = new Map<
    string,
    { readonly graph: string; readonly rows: ReadonlyMap<string, KeptProbe> }
  >();

  const rowsOf = Effect.fn("Worktrees.rowsOf")(function* (
    project: RegisteredProject,
    marked: Effect.Success<typeof marks>,
  ) {
    const readTips = yield* Effect.cached(
      Effect.option(git.refTips(project.path)),
    );
    const readBranchRefs = Effect.map(readTips, Option.map(branchRefsFromTips));
    const [found, context, tips, grafts, worktreeConfig, descriptions] =
      yield* Effect.all(
        [
          checkoutsOf(project),
          contextOf(project, marked, undefined, readBranchRefs),
          readTips,
          graftsOf(project.path),
          Effect.option(git.worktreeConfigOn(project.path)),
          data.descriptionsByProject(project.id),
        ],
        { concurrency: 6 },
      );
    const entries = new Map(
      found.map(({ worktree, entry }) => [worktree.path, entry]),
    );
    // Disable caching when extensions.worktreeConfig is on (per-worktree
    // config can override upstreams) or any replace ref exists.
    const graph = Option.flatMap(
      Option.filter(tips, (all) => {
        if (!Option.exists(worktreeConfig, (on) => !on)) return false;
        for (const ref of all.keys()) {
          if (ref.startsWith("refs/replace/")) return false;
        }
        return true;
      }),
      (all) =>
        Option.map(grafts, (files) =>
          [...all]
            .filter(([ref]) => !ref.startsWith("refs/heads/"))
            .map(([ref, { tip }]) => `${ref} ${tip}`)
            .concat(files)
            .join("\n"),
        ),
    );
    const previous = keptCounts.get(project.path);
    const kept =
      Option.isSome(graph) && previous?.graph === graph.value
        ? previous.rows
        : undefined;
    const keeping = new Map<string, KeptProbe>();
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
                );
          const last = kept?.get(worktree.path);
          if (read !== undefined && last?.key === read.key) {
            keeping.set(worktree.path, last);
            return yield* probe(worktree, context, {
              counts: Effect.succeed(last.counts),
              commits: Effect.succeed(last.commits),
              createdAt: Effect.succeed(last.createdAt),
              descriptions,
              head: read.head,
            });
          }
          const fresh = yield* probe(worktree, context, {
            descriptions,
            head: read?.head ?? entry?.head,
          });
          if (
            read !== undefined &&
            readAt(fresh.counts, fresh.row.recentCommits, read)
          ) {
            keeping.set(worktree.path, {
              key: read.key,
              counts: fresh.counts,
              commits: fresh.row.recentCommits,
              createdAt: fresh.row.createdAt ?? 0,
            });
          }
          return fresh;
        }),
      { concurrency: ROW_SLOTS },
    );
    if (Option.isSome(graph)) {
      keptCounts.set(project.path, { graph: graph.value, rows: keeping });
    } else {
      keptCounts.delete(project.path);
    }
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
