import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename } from "node:path";
import { dirname, join } from "../src/canonicalPath.ts";
import * as NodeServices from "./lib/nodeServices.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { afterEach, beforeEach, it } from "vitest";
import * as DataDirLock from "../src/DataDirLock.ts";
import {
  finishMove,
  moveDataDir,
  resumeDataDirMove,
} from "../src/dataDirMove.ts";
import { JOURNAL, retired, retireStore } from "../src/dataDirMoveJournal.ts";
import { flavorNames } from "../src/flavor.ts";
import * as Paths from "../src/Paths.ts";
import * as Registry from "../src/Registry.ts";
import * as WorktreeData from "../src/WorktreeData.ts";
import * as Worktrees from "../src/Worktrees.ts";
import { openNode } from "./lib/nodeStore.ts";
import { homeEnv } from "./lib/platform.ts";
import { type Sandbox, sandbox } from "./lib/sandbox.ts";

let box: Sandbox;

const settleAt = (dir: string) =>
  box.engine(
    Effect.flatMap(DataDirLock.DataDirLock, (lock) =>
      lock.alone(resumeDataDirMove(dir), "5 seconds"),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
beforeEach(() => {
  box = sandbox();
});
afterEach(() => box.remove());

it("refuses a terminal's write while a crashed move's journal is out, and the next start undoes the move", async () => {
  const repo = box.repo("proj", { "README.md": "hi\n" });
  const dataDir = box.side("engine");
  const newPath = join(box.home, "moved", "wt", "proj", "fox");
  const made = (await box.engine(
    Effect.gen(function* () {
      const registry = yield* Registry.Registry;
      const worktrees = yield* Worktrees.Worktrees;
      const data = yield* WorktreeData.WorktreeData;
      const project = yield* registry.register({ name: "proj", path: repo });
      const { worktree } = yield* worktrees.create(
        project,
        { name: "fox", skipSetup: true },
        { report: () => Effect.void, color: false },
      );
      yield* data.describe(project.id, worktree.id, { title: "Fox" });
      // A move a crash cut after its re-key.
      yield* worktrees.rekey(project, worktree.id, newPath, { expect: null });
      writeFileSync(
        join(dataDir, JOURNAL),
        JSON.stringify({
          from: dataDir,
          to: join(box.home, "moved"),
          partial: null,
          moved: [
            {
              projectId: project.id,
              oldPath: worktree.path,
              newPath,
              capture: null,
              state: "rekeyed",
            },
          ],
        }),
      );
      yield* retireStore;
      return { projectId: project.id, worktreeId: worktree.id };
    }),
  )) as { projectId: string; worktreeId: string };

  const refused = (await box.engine(
    Effect.flatMap(WorktreeData.WorktreeData, (data) =>
      data.describe(made.projectId, made.worktreeId, { title: "Edited" }),
    ).pipe(Effect.exit),
  )) as Exit.Exit<unknown, unknown>;
  assert.ok(Exit.isFailure(refused));

  await box.start();
  assert.equal(existsSync(join(dataDir, JOURNAL)), false);
  const after = (await box.engine(
    Effect.gen(function* () {
      const data = yield* WorktreeData.WorktreeData;
      const back = yield* data.description(made.projectId, made.worktreeId);
      const written = yield* data.describe(made.projectId, made.worktreeId, {
        description: "writes again",
      });
      return { title: back.title, written: written.description };
    }),
  )) as { title: string; written: string };
  assert.deepEqual(after, { title: "Fox", written: "writes again" });
});

const lockAtHome = (home: string) =>
  DataDirLock.layer(openNode).pipe(
    Layer.provideMerge(Paths.layer("dev")),
    Layer.provide(NodeServices.layer),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromEnv({ env: homeEnv(home) })),
    ),
  );

it("refuses a change after a rename a crash cut before its pointer moved", async () => {
  const home = mkdtempSync(join(tmpdir(), "engine-lock-"));
  mkdirSync(join(home, flavorNames("dev").dataDir));
  try {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { pointerFile, dataDir } = yield* Paths.Paths;
        const moved = join(home, "ext", basename(dataDir));
        mkdirSync(join(home, "ext"));
        mkdirSync(dirname(pointerFile), { recursive: true });
        writeFileSync(`${pointerFile}.tmp.x`, `${moved}\n`);
        writeFileSync(
          join(dataDir, JOURNAL),
          JSON.stringify({
            from: dataDir,
            to: moved,
            partial: null,
            moved: [],
          }),
        );
        renameSync(dataDir, moved);
        const lock = yield* DataDirLock.DataDirLock;
        const exit = yield* Effect.exit(lock.guard(Effect.void));
        return {
          refused:
            Option.getOrUndefined(Exit.findErrorOption(exit)) instanceof
            DataDirLock.DataDirMoved,
          pointer: readFileSync(pointerFile, "utf8").trim(),
          moved,
          recreated: existsSync(dataDir),
        };
      }).pipe(Effect.provide(lockAtHome(home))),
    );
    assert.deepEqual(result, {
      refused: true,
      pointer: result.moved,
      moved: result.moved,
      recreated: false,
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

it("lets a store a move left refusing with no journal write again", async () => {
  const dataDir = box.side("engine");
  await box.engine(retireStore);
  await settleAt(dataDir);
  assert.equal(await box.engine(retired), false);
});

it("leaves a move's journal at a folder the data dir has left", async () => {
  await box.engine(Effect.void);
  const old = join(box.home, "old-data");
  mkdirSync(old);
  writeFileSync(
    join(old, JOURNAL),
    JSON.stringify({
      from: old,
      to: join(box.home, "elsewhere"),
      partial: null,
      moved: [],
    }),
  );
  await settleAt(old);
  assert.ok(existsSync(join(old, JOURNAL)));
});

it("finishes a move past a registered project whose folder is gone", async () => {
  const dataDir = box.side("engine");
  const gone = box.repo("gone", { "README.md": "hi\n" });
  await box.engine(
    Effect.flatMap(Registry.Registry, (registry) =>
      registry.register({ name: "gone", path: gone }),
    ),
  );
  rmSync(gone, { recursive: true });
  writeFileSync(
    join(dataDir, JOURNAL),
    JSON.stringify({
      from: join(box.home, "moved-from"),
      to: dataDir,
      partial: null,
      moved: [],
    }),
  );
  await settleAt(dataDir);
  assert.deepEqual(
    readdirSync(dataDir).filter((name) => name.startsWith("data-dir-move")),
    [],
  );
});

// `git worktree repair` fails on a path that isn't there.
it("finishes a move past a worktree whose folder is gone", async () => {
  const dataDir = box.side("engine");
  const repo = box.repo("proj", { "README.md": "hi\n" });
  await box.engine(
    Effect.flatMap(Registry.Registry, (registry) =>
      registry.register({ name: "proj", path: repo }),
    ),
  );
  const from = join(box.home, "moved-from");
  box.git(repo, "worktree", "add", "-q", "-b", "fox", join(from, "wt", "fox"));
  rmSync(from, { recursive: true });
  await box.engine(retireStore);
  writeFileSync(
    join(dataDir, JOURNAL),
    JSON.stringify({ from, to: dataDir, partial: null, moved: [] }),
  );
  await settleAt(dataDir);
  assert.deepEqual(
    readdirSync(dataDir).filter((name) => name.startsWith("data-dir-move")),
    [],
  );
  assert.equal(await box.engine(retired), false);
});

// The old tree stays until the store opens at the new place, so a power loss
// before the copy reached the disk still has it.
it("keeps a copied move's old tree until the store is opened at the new place", async () => {
  const dataDir = box.side("engine");
  await box.engine(Effect.void);
  const old = join(box.home, "old-data");
  mkdirSync(old);
  const journal = {
    from: old,
    to: dataDir,
    partial: `${dataDir}.partial-x`,
    moved: [],
  };
  writeFileSync(join(old, JOURNAL), JSON.stringify(journal));
  writeFileSync(join(dataDir, JOURNAL), JSON.stringify(journal));
  await box.engine(
    finishMove(journal, dataDir, { settle: false }).pipe(
      Effect.provide(NodeServices.layer),
    ),
  );
  assert.ok(existsSync(old), "the old tree kept by the moving process");
  await settleAt(dataDir);
  assert.equal(existsSync(old), false, "removed at the new place's open");
});

it("refuses a move past a project git can't list whose folder is there", async () => {
  const dataDir = box.side("engine");
  const repo = box.repo("broken", { "README.md": "hi\n" });
  const to = join(box.home, "moved", basename(dataDir));
  const result = (await box.engine(
    Effect.gen(function* () {
      const registry = yield* Registry.Registry;
      yield* registry.register({ name: "broken", path: repo });
      rmSync(join(repo, ".git"), { recursive: true });
      const { pointerFile } = yield* Paths.Paths;
      const refused = yield* Effect.flip(
        moveDataDir(
          {
            from: dataDir,
            spellings: [dataDir],
            to,
            toReal: to,
            pointerFile,
            legacyPointerFile: null,
            toDefault: false,
          },
          {
            ready: Effect.void,
            holding: () => Effect.void,
            releasing: Effect.void,
            copy: () => Effect.void,
          },
        ),
      );
      return {
        message: refused.message,
        staged: readdirSync(dirname(pointerFile)).filter((name) =>
          name.startsWith(`${basename(pointerFile)}.tmp`),
        ),
        writes: !(yield* retired),
      };
    }).pipe(Effect.provide(NodeServices.layer)),
  )) as { message: string; staged: ReadonlyArray<string>; writes: boolean };
  assert.deepEqual(result, {
    message:
      "Couldn't list the worktrees of \"broken\", so what they keep couldn't follow them. Try again.",
    staged: [],
    writes: true,
  });
  assert.equal(existsSync(join(dataDir, JOURNAL)), false);
  assert.equal(existsSync(to), false);
});

it("refuses a move past a project registered inside the data dir", async () => {
  const dataDir = box.side("engine");
  const to = join(box.home, "moved", basename(dataDir));
  const inside = join(dataDir, "inside");
  mkdirSync(inside, { recursive: true });
  let copied = false;
  const result = (await box.engine(
    Effect.gen(function* () {
      const registry = yield* Registry.Registry;
      const { pointerFile } = yield* Paths.Paths;
      const refused = yield* Effect.flip(
        moveDataDir(
          {
            from: dataDir,
            spellings: [dataDir],
            to,
            toReal: to,
            pointerFile,
            legacyPointerFile: null,
            toDefault: false,
          },
          {
            ready: Effect.asVoid(
              registry.register({ name: "inside", path: inside }),
            ),
            holding: () => Effect.void,
            releasing: Effect.void,
            copy: () =>
              Effect.sync(() => {
                copied = true;
              }),
          },
        ),
      );
      return {
        message: refused.message,
        staged: readdirSync(dirname(pointerFile)).filter((name) =>
          name.startsWith(`${basename(pointerFile)}.tmp`),
        ),
        writes: !(yield* retired),
      };
    }).pipe(Effect.provide(NodeServices.layer)),
  )) as { message: string; staged: ReadonlyArray<string>; writes: boolean };
  assert.deepEqual(result, {
    message: `Refusing to move: project "inside" lives inside ${dataDir} and would be moved with it. Move the repository out first.`,
    staged: [],
    writes: true,
  });
  assert.equal(copied, false);
  assert.equal(existsSync(join(dataDir, JOURNAL)), false);
  assert.equal(existsSync(to), false);
});
