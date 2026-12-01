import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { basename } from "node:path";
import { dirname, join, realpath } from "@shigomori/engine/canonicalPath";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import { afterAll, beforeAll, it } from "vitest";
import { moveDataDir } from "../host/lib/dataDirMove.ts";
import {
  holdingStore,
  keptUnderNewId,
  rekeyForward,
  resumeDataDirMove,
} from "@shigomori/engine/dataDirMove";
import * as NodeServices from "@shared/nodeServices";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";
import {
  JOURNAL,
  rescueStrandedMove,
  reviveStore,
} from "@shigomori/engine/dataDirMoveJournal";
import { readOnly, unreadable } from "../../packages/engine/test/lib/holds.ts";
import * as Fixtures from "./lib/engineFixtures.mts";
import { addProject } from "../host/lib/projects/index.ts";
import { initDataDirAt } from "../shared/paths.ts";
import { engineDataDir, runHost } from "./lib/hostRuntime.mts";
import {
  makeTracker,
  sandboxGit,
  scrubProcessGitEnv,
  tempDir,
  waitFor,
} from "./lib/checkKit.mts";
import { trackTest } from "./lib/vitestKit.mts";

scrubProcessGitEnv();

const NOTHING_UNDER_WAY = { moving: false, bringing: [] } as const;
const { track, teardown } = makeTracker();
const git = sandboxGit();
let elsewhere: string;
let projectId: string;
let fox: string;

beforeAll(async () => {
  initDataDirAt(engineDataDir);
  elsewhere = tempDir("sm-data-move-", track);
  const repo = join(elsewhere, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "a\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "a");
  fox = join(engineDataDir, "wt", "repo", "fox");
  git(repo, "worktree", "add", "-q", "-b", "fox", fox);
  const project = await runHost(addProject(repo));
  projectId = project.id;
});
afterAll(teardown);

// Another volume, so the data folder can't be renamed. `stall` names the
// renames the crash stops for good.
const acrossVolumes = (
  real: FileSystem.FileSystem,
  stall: (from: string) => boolean = () => false,
): FileSystem.FileSystem => ({
  ...real,
  rename: (from, to) =>
    from === engineDataDir
      ? Effect.fail(
          PlatformError.systemError({
            _tag: "Unknown",
            module: "FileSystem",
            method: "rename",
            pathOrDescriptor: from,
            cause: Object.assign(new Error("cross-device link"), {
              code: "EXDEV",
            }),
          }),
        )
      : stall(from)
        ? Effect.never
        : real.rename(from, to),
});

const clearJournal = async () => {
  rmSync(join(engineDataDir, JOURNAL), { force: true });
  await runHost(reviveStore);
};

const journalLeft = () => existsSync(join(engineDataDir, JOURNAL));

const titleOf = (worktreeId: string) =>
  runHost(Fixtures.describeWorktree(projectId, worktreeId)).then(
    (row) => row.title,
    () => undefined,
  );

it("a move to another volume that crashed mid-copy is undone at the next start", async () => {
  const identity = (await runHost(Fixtures.worktreeIdentities(projectId))).find(
    (row) => row.path === fox,
  );
  assert.ok(identity !== undefined, "the worktree in the data folder");
  await runHost(Fixtures.setTitle(projectId, identity.id, "Fox"));
  assert.equal(await titleOf(identity.id), "Fox");

  const parent = join(elsewhere, "volume");
  const destination = join(parent, "moved");
  const pointerFile = join(elsewhere, "config", "data-dir");
  const copying = Deferred.makeUnsafe<string>();
  const move = runHost(
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const fs = acrossVolumes(real);
      return yield* moveDataDir(parent, {
        place: {
          dataDir: engineDataDir,
          pointerFile,
          legacyPointerFile: null,
          defaultDataDir: join(elsewhere, "home", ".sm"),
          dataDirName: "moved",
        },
        beforeMove: Effect.void,
        holdUpdater: Effect.succeed(null),
        killAllScripts: Effect.void,
        movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
        copy: (_from, to) =>
          Effect.gen(function* () {
            yield* real.makeDirectory(to, { recursive: true });
            yield* real.writeFileString(join(to, "half"), "");
            yield* Deferred.succeed(copying, to);
            return yield* Effect.never;
          }),
      }).pipe(Effect.provideService(FileSystem.FileSystem, fs));
    }).pipe(Effect.forkDetach),
  );
  const crashed = await move;
  const partial = await Effect.runPromise(Deferred.await(copying));

  assert.equal(
    await titleOf(identity.id),
    undefined,
    "the re-key ran before the copy",
  );
  assert.equal(existsSync(destination), false, "the copy fills a sibling");
  assert.equal(existsSync(partial), true);

  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(
    await titleOf(identity.id),
    "Fox",
    "the title back under the worktree's own id",
  );
  assert.equal(existsSync(partial), false, "the partial copy removed");
  assert.equal(journalLeft(), false, "the journal removed");
  assert.equal(existsSync(pointerFile), false, "no pointer committed");
  await Effect.runPromise(Fiber.interrupt(crashed));
});

it("a move whose copy landed but whose pointer was never written is undone, its copy removed", async () => {
  const identity = (await runHost(Fixtures.worktreeIdentities(projectId))).find(
    (row) => row.path === fox,
  );
  assert.ok(identity !== undefined);
  assert.equal(await titleOf(identity.id), "Fox");
  const parent = join(elsewhere, "volume-2");
  const destination = join(parent, "moved");
  const pointerFile = join(elsewhere, "config-2", "data-dir");
  const crashed = await runHost(
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      return yield* moveDataDir(parent, {
        place: {
          dataDir: engineDataDir,
          pointerFile,
          legacyPointerFile: null,
          defaultDataDir: join(elsewhere, "home", ".sm"),
          dataDirName: "moved",
        },
        beforeMove: Effect.void,
        holdUpdater: Effect.succeed(null),
        killAllScripts: Effect.void,
        movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
      }).pipe(
        Effect.provideService(
          FileSystem.FileSystem,
          acrossVolumes(real, (from) => from.startsWith(`${pointerFile}.tmp`)),
        ),
      );
    }).pipe(Effect.forkDetach),
  );
  await waitFor(() => existsSync(destination), "the copy renamed in");
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(await titleOf(identity.id), "Fox");
  assert.equal(existsSync(destination), false, "the copy removed");
  assert.equal(existsSync(pointerFile), false, "no pointer committed");
  await Effect.runPromise(Fiber.interrupt(crashed));
});

it("a journal naming this folder with a trailing slash finishes the move, never undoes it", async () => {
  const identity = (await runHost(Fixtures.worktreeIdentities(projectId))).find(
    (row) => row.path === fox,
  );
  assert.ok(identity !== undefined);
  // The pointer names the new place with a slash at its end.
  const old = join(elsewhere, "old-data");
  mkdirSync(old);
  const journal = JSON.stringify({
    from: old,
    to: `${engineDataDir}/`,
    partial: `${engineDataDir}.partial-x`,
    moved: [
      {
        projectId,
        oldPath: join(old, "wt", "repo", "fox"),
        newPath: fox,
        capture: null,
        state: "rekeyed",
      },
    ],
  });
  writeFileSync(join(old, JOURNAL), journal);
  writeFileSync(join(engineDataDir, JOURNAL), journal);
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(await titleOf(identity.id), "Fox", "nothing re-keyed back");
  assert.equal(existsSync(old), false, "the old tree removed");
  assert.equal(journalLeft(), false);
});

it("a finished move whose worktree links couldn't be repaired keeps its journal for the next start", async () => {
  const old = join(elsewhere, "old-data-unrepaired");
  mkdirSync(old);
  // A folder that is there: one that is gone has nothing to repair.
  mkdirSync(join(elsewhere, "not-a-worktree"));
  const journal = join(engineDataDir, JOURNAL);
  writeFileSync(
    journal,
    JSON.stringify({
      from: old,
      to: engineDataDir,
      partial: null,
      moved: [
        {
          projectId,
          oldPath: join(old, "wt", "repo", "gone"),
          newPath: join(elsewhere, "not-a-worktree"),
          capture: null,
          state: "rekeyed",
        },
      ],
    }),
  );
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(journalLeft(), true, "the journal went with a repair owed");
  await clearJournal();
});

it("a kept journal of a copied move never deletes a folder made at the old place since", async () => {
  const old = join(elsewhere, "old-data-remade");
  mkdirSync(old);
  writeFileSync(join(old, "new.txt"), "made after the move\n");
  const journal = join(engineDataDir, JOURNAL);
  writeFileSync(
    journal,
    JSON.stringify({
      from: old,
      to: engineDataDir,
      partial: `${engineDataDir}.partial-x`,
      moved: [
        {
          projectId,
          oldPath: join(old, "wt", "repo", "gone"),
          newPath: join(elsewhere, "not-a-worktree"),
          capture: null,
          state: "rekeyed",
        },
      ],
    }),
  );
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(
    readFileSync(join(old, "new.txt"), "utf8"),
    "made after the move\n",
  );
  await clearJournal();
  rmSync(old, { recursive: true });
});

it("a copied move whose old tree couldn't be removed keeps its journal, and the next start removes it", async () => {
  const old = join(elsewhere, "old-data-stuck");
  const stuck = join(old, "stuck");
  mkdirSync(stuck, { recursive: true });
  writeFileSync(join(stuck, "file"), "");
  const journal = JSON.stringify({
    from: old,
    to: engineDataDir,
    partial: `${engineDataDir}.partial-stuck`,
    moved: [],
  });
  writeFileSync(join(old, JOURNAL), journal);
  writeFileSync(join(engineDataDir, JOURNAL), journal);
  const release = readOnly(stuck);
  trackTest(release);
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(existsSync(join(old, JOURNAL)), true, "the old tree still ours");
  assert.equal(journalLeft(), true, "the journal kept with the old tree owed");
  release();
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(existsSync(old), false, "the old tree removed");
  assert.equal(journalLeft(), false);
});

// An old tree whose journal can't be read can't be told for this move's.
it("a finish that can't read the old tree's journal keeps its own, and finishes once it can", async () => {
  const old = join(elsewhere, "old-data-unread");
  mkdirSync(old);
  const journal = JSON.stringify({
    from: old,
    to: engineDataDir,
    partial: `${engineDataDir}.partial-unread`,
    moved: [],
  });
  writeFileSync(join(old, JOURNAL), journal);
  writeFileSync(join(engineDataDir, JOURNAL), journal);
  const release = unreadable(join(old, JOURNAL));
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(journalLeft(), true);
  release();
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(existsSync(old), false);
  assert.equal(journalLeft(), false);
});

// A `planned` entry whose re-key ran before a crash took its mark is
// reversed. A `returned` one never is again.
it("an undo reverses a planned entry its re-key reached, and never a returned one", async () => {
  const identity = (await runHost(Fixtures.worktreeIdentities(projectId))).find(
    (row) => row.path === fox,
  );
  assert.ok(identity !== undefined);
  const newPath = join(elsewhere, "marks", "wt", "repo", "fox");
  const entry = (state: "planned" | "returned") => ({
    projectId,
    oldPath: fox,
    newPath,
    capture: null,
    state,
  });
  const journalAt = (state: "planned" | "returned") =>
    writeFileSync(
      join(engineDataDir, JOURNAL),
      JSON.stringify({
        from: engineDataDir,
        to: join(elsewhere, "marks-never-landed"),
        partial: null,
        moved: [entry(state)],
      }),
    );
  journalAt("planned");
  await runHost(rekeyForward(entry("planned")));
  assert.equal(await titleOf(identity.id), undefined, "the re-key ran");
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(await titleOf(identity.id), "Fox", "a planned re-key reversed");
  assert.equal(journalLeft(), false);

  journalAt("returned");
  await runHost(rekeyForward(entry("returned")));
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(await titleOf(identity.id), undefined, "a returned entry left");
  assert.equal(await runHost(keptUnderNewId(entry("returned"))), true);
  journalAt("planned");
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(await titleOf(identity.id), "Fox");
});

it("keeps a move journal it can't read, which may be all that says what a move left", async () => {
  const journal = join(engineDataDir, JOURNAL);
  writeFileSync(journal, "not a journal");
  await runHost(resumeDataDirMove(engineDataDir));
  assert.equal(readFileSync(journal, "utf8"), "not a journal");
  await clearJournal();
});

function writeTheStore(): string {
  const other = new DatabaseSync(join(engineDataDir, "store.db"));
  try {
    other.exec("UPDATE changes SET version = version + 1");
    return "written";
  } catch (error) {
    return String(error);
  } finally {
    other.close();
  }
}

it("holds the store still while a move copies it to another volume", async () => {
  const refused = await runHost(
    holdingStore(
      Effect.sync(() => {
        const other = new DatabaseSync(join(engineDataDir, "store.db"), {
          timeout: 0,
        });
        try {
          other.exec("UPDATE changes SET version = version + 1");
          return "written";
        } catch (error) {
          return String(error);
        } finally {
          other.close();
        }
      }),
    ),
  );
  assert.match(refused, /locked|busy/i, "another process's write waits");
  assert.match(writeTheStore(), /sm-data-folder-moved/);
  await runHost(reviveStore);
  assert.equal(writeTheStore(), "written");
});

function landed(at: string, from: string, partial: string | null = null): void {
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "store.db"), "");
  writeFileSync(
    join(at, JOURNAL),
    JSON.stringify({
      from,
      to: at,
      partial,
      moved: [],
    }),
  );
}

it("finds a data folder whose move a crash cut before its pointer moved", async () => {
  const root = tempDir("sm-data-rescue-", track);
  const config = join(root, "config");
  mkdirSync(config);
  const pointerFile = join(config, "data-dir");
  const defaultDataDir = join(root, "home", ".sm");
  const custom = join(root, "drive", ".sm");
  const rescue = (named: string) =>
    Effect.runPromise(
      rescueStrandedMove({
        named,
        pointerFile,
        legacyPointerFile: null,
        defaultDataDir,
      }).pipe(Effect.provide(NodeServices.layer)),
    );

  landed(custom, defaultDataDir);
  writeFileSync(`${pointerFile}.tmp.ab12`, `${custom}\n`);
  assert.equal(await rescue(defaultDataDir), custom);
  assert.equal(readFileSync(pointerFile, "utf8").trim(), custom);
  assert.equal(existsSync(`${pointerFile}.tmp.ab12`), false);
  rmSync(join(custom, JOURNAL));

  landed(defaultDataDir, custom);
  rmSync(custom, { recursive: true });
  assert.equal(await rescue(custom), defaultDataDir);
  assert.equal(existsSync(pointerFile), false);

  landed(custom, defaultDataDir);
  writeFileSync(
    join(defaultDataDir, JOURNAL),
    JSON.stringify({
      from: defaultDataDir,
      to: custom,
      partial: "x",
      moved: [],
    }),
  );
  writeFileSync(`${pointerFile}.tmp.cd34`, `${custom}\n`);
  assert.equal(await rescue(defaultDataDir), null);
  assert.equal(existsSync(pointerFile), false);

  // A copy's journal never counts, even with its source out of sight.
  rmSync(defaultDataDir, { recursive: true });
  rmSync(custom, { recursive: true });
  landed(custom, defaultDataDir, join(root, "drive", ".sm.partial-x"));
  assert.equal(await rescue(defaultDataDir), null);
  assert.equal(existsSync(pointerFile), false);

  assert.equal(await rescue(join(root, "elsewhere")), null);
});

const WINDOWS_COPIES = "Windows copies every move, renaming no folder";

it("a rename interrupted before its pointer moved keeps the staged pointer the next start finds it by", async ({
  skip,
}) => {
  skip(process.platform === "win32", WINDOWS_COPIES);
  const parent = join(elsewhere, "same-volume");
  const destination = join(parent, "moved");
  const pointerFile = join(elsewhere, "config-3", "data-dir");
  const staging = Deferred.makeUnsafe<void>();
  const move = runHost(
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const fs: FileSystem.FileSystem = {
        ...real,
        rename: (from, to) =>
          to === pointerFile
            ? Deferred.succeed(staging, undefined).pipe(
                Effect.andThen(Effect.never),
              )
            : real.rename(from, to),
      };
      return yield* moveDataDir(parent, {
        place: {
          dataDir: engineDataDir,
          pointerFile,
          legacyPointerFile: null,
          defaultDataDir: join(elsewhere, "home", ".sm"),
          dataDirName: "moved",
        },
        beforeMove: Effect.void,
        holdUpdater: Effect.succeed(null),
        killAllScripts: Effect.void,
        movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
      }).pipe(Effect.provideService(FileSystem.FileSystem, fs));
    }).pipe(Effect.forkDetach),
  );
  const fiber = await move;
  await Effect.runPromise(Deferred.await(staging));
  await Effect.runPromise(Fiber.interrupt(fiber));
  try {
    assert.ok(existsSync(join(destination, "data-dir-move.json")));
    const staged = readdirSync(dirname(pointerFile)).filter((entry) =>
      entry.startsWith("data-dir.tmp."),
    );
    assert.equal(staged.length, 1, "the staged pointer stays");
    const found = await Effect.runPromise(
      rescueStrandedMove({
        named: engineDataDir,
        pointerFile,
        legacyPointerFile: null,
        defaultDataDir: join(elsewhere, "home", ".sm"),
      }).pipe(Effect.provide(NodeServices.layer)),
    );
    assert.equal(found, destination);
    assert.equal(readFileSync(pointerFile, "utf8").trim(), destination);
  } finally {
    renameSync(destination, engineDataDir);
    rmSync(join(engineDataDir, "data-dir-move.json"), { force: true });
    await runHost(reviveStore);
  }
});

// The rename and its mark are one step, so the landed folder is never
// undone where the data no longer is.
it("a cancel during the folder's rename keeps the landed folder and its staged pointer", async ({
  skip,
}) => {
  skip(process.platform === "win32", WINDOWS_COPIES);
  const parent = join(elsewhere, "same-volume-cancel");
  const destination = join(parent, "moved");
  const pointerFile = join(elsewhere, "config-5", "data-dir");
  const renaming = Deferred.makeUnsafe<void>();
  const move = runHost(
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const fs: FileSystem.FileSystem = {
        ...real,
        rename: (from, to) =>
          from === engineDataDir
            ? real
                .rename(from, to)
                .pipe(
                  Effect.andThen(Deferred.succeed(renaming, undefined)),
                  Effect.andThen(Effect.sleep("300 millis")),
                )
            : real.rename(from, to),
      };
      return yield* moveDataDir(parent, {
        place: {
          dataDir: engineDataDir,
          pointerFile,
          legacyPointerFile: null,
          defaultDataDir: join(elsewhere, "home", ".sm"),
          dataDirName: "moved",
        },
        beforeMove: Effect.void,
        holdUpdater: Effect.succeed(null),
        killAllScripts: Effect.void,
        movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
      }).pipe(Effect.provideService(FileSystem.FileSystem, fs));
    }).pipe(Effect.forkDetach),
  );
  const fiber = await move;
  await Effect.runPromise(Deferred.await(renaming));
  await Effect.runPromise(Fiber.interrupt(fiber));
  try {
    assert.ok(existsSync(join(destination, "data-dir-move.json")));
    assert.equal(existsSync(engineDataDir), false, "the folder left");
    const staged = readdirSync(dirname(pointerFile)).filter((entry) =>
      entry.startsWith("data-dir.tmp."),
    );
    assert.equal(staged.length, 1, "the staged pointer stays");
    const found = await Effect.runPromise(
      rescueStrandedMove({
        named: engineDataDir,
        pointerFile,
        legacyPointerFile: null,
        defaultDataDir: join(elsewhere, "home", ".sm"),
      }).pipe(Effect.provide(NodeServices.layer)),
    );
    assert.equal(found, destination);
  } finally {
    renameSync(destination, engineDataDir);
    rmSync(join(engineDataDir, "data-dir-move.json"), { force: true });
    await runHost(reviveStore);
  }
});

it.each([
  ["reached through a link", "linked"],
  ["spelled with trailing slashes", "slashes"],
])(
  "a data folder %s, moved through a link, carries its worktrees to the ids git will name them by",
  async (_, spelling) => {
    const identity = (
      await runHost(Fixtures.worktreeIdentities(projectId))
    ).find((row) => row.path === fox);
    assert.ok(identity !== undefined, "the worktree in the data folder");
    await runHost(Fixtures.setTitle(projectId, identity.id, "Fox"));
    let dataDir = `${engineDataDir}///`;
    if (spelling === "linked") {
      const linked = join(elsewhere, "linked");
      symlinkSync(dirname(engineDataDir), linked);
      dataDir = join(linked, basename(engineDataDir));
    }
    // Git names the moved worktree by the link's target.
    const target = join(elsewhere, `${spelling}-target`);
    mkdirSync(target);
    const parent = join(elsewhere, `${spelling}-to`);
    symlinkSync(target, parent);
    const movedFox = join(target, "moved", "wt", "repo", "fox");
    const moved = await runHost(
      moveDataDir(parent, {
        place: {
          dataDir,
          pointerFile: join(elsewhere, `config-${spelling}`, "data-dir"),
          legacyPointerFile: null,
          defaultDataDir: join(elsewhere, "home", ".sm"),
          dataDirName: "moved",
        },
        beforeMove: Effect.gen(function* () {
          const journal = JSON.parse(
            readFileSync(join(engineDataDir, JOURNAL), "utf8"),
          ) as { moved: { oldPath: string; newPath: string }[] };
          assert.deepEqual(
            journal.moved.map((one) => [one.oldPath, one.newPath]),
            [[fox, movedFox]],
          );
          assert.equal(
            yield* Effect.promise(() => titleOf(identity.id)),
            undefined,
            "the title re-keyed",
          );
          return yield* Effect.fail("stop before the folder moves");
        }),
        holdUpdater: Effect.succeed(null),
        killAllScripts: Effect.void,
        movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
      }).pipe(Effect.flip),
    );
    assert.equal(moved.message, "stop before the folder moves");
    assert.equal(await titleOf(identity.id), "Fox", "undone");
  },
);

const ref = (id: string) => `refs/shigomori/dirty/${id}`;

it.each([
  ["one kept under the new id refuses the move", false],
  ["its own comes back", true],
])("a move and its undo and a capture: %s", async (_name, own) => {
  const repo = join(elsewhere, "repo");
  const identity = (await runHost(Fixtures.worktreeIdentities(projectId))).find(
    (row) => row.path === fox,
  );
  assert.ok(identity !== undefined);
  const parent = join(elsewhere, `captures-${String(own)}`);
  mkdirSync(parent);
  const newId = worktreeIdFromPath(
    join(realpath(parent), "moved", "wt", "repo", "fox"),
  );
  const head = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "update-ref", ref(own ? identity.id : newId), head);
  const failed = await runHost(
    moveDataDir(parent, {
      place: {
        dataDir: engineDataDir,
        pointerFile: join(
          elsewhere,
          `config-captures-${String(own)}`,
          "data-dir",
        ),
        legacyPointerFile: null,
        defaultDataDir: join(elsewhere, "home", ".sm"),
        dataDirName: "moved",
      },
      beforeMove: Effect.gen(function* () {
        const tip = git(
          repo,
          "for-each-ref",
          "--format=%(objectname)",
          ref(newId),
        ).trim();
        assert.equal(tip, head);
        return yield* Effect.fail("stop before the folder moves");
      }),
      holdUpdater: Effect.succeed(null),
      killAllScripts: Effect.void,
      movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
    }).pipe(Effect.flip),
  );
  if (own) assert.equal(failed.message, "stop before the folder moves");
  else assert.match(String(failed), /Something is still kept/);
  const tip = (id: string) =>
    git(repo, "for-each-ref", "--format=%(objectname)", ref(id)).trim();
  assert.deepEqual(
    { own: tip(identity.id), kept: tip(newId) },
    own ? { own: head, kept: "" } : { own: "", kept: head },
  );
  git(repo, "update-ref", "-d", ref(own ? identity.id : newId));
});

it("a capture made while a move kills the scripts comes back with its undo", async () => {
  const repo = join(elsewhere, "repo");
  const identity = (await runHost(Fixtures.worktreeIdentities(projectId))).find(
    (row) => row.path === fox,
  );
  assert.ok(identity !== undefined);
  const parent = join(elsewhere, "captures-late");
  mkdirSync(parent);
  const newId = worktreeIdFromPath(
    join(realpath(parent), "moved", "wt", "repo", "fox"),
  );
  const head = git(repo, "rev-parse", "HEAD").trim();
  const failed = await runHost(
    moveDataDir(parent, {
      place: {
        dataDir: engineDataDir,
        pointerFile: join(elsewhere, "config-captures-late", "data-dir"),
        legacyPointerFile: null,
        defaultDataDir: join(elsewhere, "home", ".sm"),
        dataDirName: "moved",
      },
      holdUpdater: Effect.succeed(null),
      killAllScripts: Effect.sync(() => {
        git(repo, "update-ref", ref(identity.id), head);
      }),
      beforeMove: Effect.fail("stop before the folder moves"),
      movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
    }).pipe(Effect.flip),
  );
  assert.equal(failed.message, "stop before the folder moves");
  const tip = (id: string) =>
    git(repo, "for-each-ref", "--format=%(objectname)", ref(id)).trim();
  assert.deepEqual(
    { own: tip(identity.id), moved: tip(newId) },
    { own: head, moved: "" },
  );
  git(repo, "update-ref", "-d", ref(identity.id));
});

it("a move settles an earlier move's journal first, and waits while it can't", async () => {
  const journal = join(engineDataDir, JOURNAL);
  const place = (name: string) => ({
    dataDir: engineDataDir,
    pointerFile: join(elsewhere, `config-${name}`, "data-dir"),
    legacyPointerFile: null,
    defaultDataDir: join(elsewhere, "home", ".sm"),
    dataDirName: "moved",
  });
  const tryMove = (name: string) => {
    const parent = join(elsewhere, name);
    mkdirSync(parent);
    return runHost(
      moveDataDir(parent, {
        place: place(name),
        holdUpdater: Effect.succeed(null),
        killAllScripts: Effect.void,
        movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
        beforeMove: Effect.fail("stop before the folder moves"),
      }).pipe(Effect.flip),
    );
  };
  writeFileSync(journal, "not a journal");
  assert.match(String(await tryMove("unsettled")), /isn't finished or undone/);
  assert.equal(readFileSync(journal, "utf8"), "not a journal");
  writeFileSync(
    journal,
    JSON.stringify({
      from: engineDataDir,
      to: join(elsewhere, "never-landed"),
      partial: null,
      moved: [],
    }),
  );
  assert.equal(
    (await tryMove("settled")).message,
    "stop before the folder moves",
  );
  assert.equal(journalLeft(), false);
});

it.each([
  ["", "alias"],
  ["///", "alias-slashes"],
])(
  "a data folder that is itself a link, spelled with %j after it, is refused",
  async (trailing, name) => {
    const alias = join(elsewhere, name);
    symlinkSync(engineDataDir, alias);
    const refused = await runHost(
      moveDataDir(join(elsewhere, `${name}-to`), {
        place: {
          dataDir: `${alias}${trailing}`,
          pointerFile: join(elsewhere, "config-alias", "data-dir"),
          legacyPointerFile: null,
          defaultDataDir: join(elsewhere, "home", ".sm"),
          dataDirName: "moved",
        },
        beforeMove: Effect.void,
        holdUpdater: Effect.succeed(null),
        killAllScripts: Effect.void,
        movesUnderWay: Effect.succeed(NOTHING_UNDER_WAY),
      }).pipe(Effect.flip),
    );
    assert.match(String(refused), /is a link to/);
    assert.equal(existsSync(join(elsewhere, `${name}-to`)), false);
  },
);

// Its files landing after the copy would be missed.
it("refuses a move while a worktree is being sent or brought", async () => {
  const parent = join(elsewhere, "while-moving");
  const refused = await runHost(
    moveDataDir(parent, {
      place: {
        dataDir: engineDataDir,
        pointerFile: join(elsewhere, "config-6", "data-dir"),
        legacyPointerFile: null,
        defaultDataDir: join(elsewhere, "home", ".sm"),
        dataDirName: "moved",
      },
      beforeMove: Effect.void,
      holdUpdater: Effect.succeed(null),
      killAllScripts: Effect.void,
      movesUnderWay: Effect.succeed({ moving: true, bringing: [] }),
    }).pipe(Effect.flip),
  );
  assert.match(String(refused), /being sent or brought/);
  assert.equal(existsSync(join(parent, "moved")), false);
  assert.equal(journalLeft(), false);
});

// The peer reads its files as the move would rename them.
it("refuses a move while a peer is bringing a worktree from here", async () => {
  const parent = join(elsewhere, "while-serving");
  const refused = await runHost(
    moveDataDir(parent, {
      place: {
        dataDir: engineDataDir,
        pointerFile: join(elsewhere, "config-7", "data-dir"),
        legacyPointerFile: null,
        defaultDataDir: join(elsewhere, "home", ".sm"),
        dataDirName: "moved",
      },
      beforeMove: Effect.void,
      holdUpdater: Effect.succeed(null),
      killAllScripts: Effect.void,
      movesUnderWay: Effect.succeed({ moving: false, bringing: ["Thinkpad"] }),
    }).pipe(Effect.flip),
  );
  assert.match(String(refused), /bringing a worktree from here/);
  assert.equal(existsSync(join(parent, "moved")), false);
  assert.equal(journalLeft(), false);
});
