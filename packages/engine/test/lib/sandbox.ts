import { execFile, execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter } from "node:path";
import { dirname, join, realpath } from "../../src/canonicalPath.ts";
import * as NodeServices from "./nodeServices.ts";
import { writeStub } from "./stubs.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import type { MigrationProgress } from "@shigomori/contracts/schemas/migration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Stream from "effect/Stream";
import * as Agents from "../../src/Agents.ts";
import * as CarryOver from "../../src/CarryOver.ts";
import * as Config from "../../src/Config.ts";
import * as DataDirLock from "../../src/DataDirLock.ts";
import * as Doctor from "../../src/Doctor.ts";
import { errorDocument } from "../../src/errorDocument.ts";
import * as Git from "../../src/Git.ts";
import * as GitHub from "../../src/GitHub.ts";
import * as Hygiene from "../../src/Hygiene.ts";
import * as Icons from "../../src/Icons.ts";
import * as Landing from "../../src/Landing.ts";
import * as Launchers from "../../src/Launchers.ts";
import * as Layout from "../../src/Layout.ts";
import * as Projects from "../../src/Projects.ts";
import * as Registry from "../../src/Registry.ts";
import * as Scripts from "../../src/Scripts.ts";
import * as Terrier from "../../src/Terrier.ts";
import * as Usage from "../../src/Usage.ts";
import { doctorLayer, migratingEngineLayer } from "../../src/layer.ts";
import * as Migration from "../../src/Migration.ts";
import * as Open from "../../src/Open.ts";
import * as Paths from "../../src/Paths.ts";
import * as ProcessTable from "../../src/ProcessTable.ts";
import * as Store from "../../src/Store.ts";
import { openNode } from "./nodeStore.ts";
import * as Worktrees from "../../src/Worktrees.ts";
import * as SqlClient from "effect/sql/SqlClient";
import * as WorktreeData from "../../src/WorktreeData.ts";
import * as WtFolder from "../../src/WtFolder.ts";
import { GIT_IDENTITY, isolateGit } from "../../../../test/gitIsolation.ts";
import { nativefs } from "./nativefs.ts";
import { SYNC_SPAWN } from "../../../../test/testProcesses.mts";
import { homeEnv } from "./platform.ts";

export type Engine =
  | Agents.Agents
  | CarryOver.CarryOver
  | Config.Config
  | DataDirLock.DataDirLock
  | Git.Git
  | GitHub.GitHub
  | Icons.Icons
  | Launchers.Launchers
  | Layout.Layout
  | Open.Open
  | Projects.Projects
  | Registry.Registry
  | Scripts.Scripts
  | Terrier.Terrier
  | Usage.Usage
  | Worktrees.Worktrees
  | Landing.Landing
  | Hygiene.Hygiene
  | Doctor.Doctor
  | WtFolder.WtFolder
  | WorktreeData.WorktreeData
  | SqlClient.SqlClient
  | Migration.Migration
  | Paths.Paths
  | ProcessTable.ProcessTable;

export const HOOK_BINARY =
  "/Applications/Shigoto no Mori.app/Contents/Resources/smd";

// The user's git config would reach the sandbox's repos, and the engine runs
// git under this process's env. Commits need the fixture identity, since git
// can't guess one from a hostname without a domain.
isolateGit();
Object.assign(process.env, {
  ...GIT_IDENTITY,
  // No background gc or maintenance: a sandbox's repos are copied while
  // git runs, and a pack rewritten mid-copy loses files.
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "gc.auto",
  GIT_CONFIG_VALUE_0: "0",
  GIT_CONFIG_KEY_1: "maintenance.auto",
  GIT_CONFIG_VALUE_1: "false",
});

const childEnv = (): NodeJS.ProcessEnv => ({ ...process.env, LC_ALL: "C" });

// Windows runs nothing without these beside PATH. Their names come in any case.
const WINDOWS_ENV =
  process.platform === "win32" ? ["SYSTEMROOT", "TEMP", "TMP", "PATHEXT"] : [];
const PASSED_ENV = new Set(["PATH", "TMPDIR", "LC_ALL", ...WINDOWS_ENV]);
const passedEnv = (name: string) => PASSED_ENV.has(name.toUpperCase());
const WINDOWS_ENGINE_ENV = Object.fromEntries(
  WINDOWS_ENV.map((name) => [name, process.env[name] ?? ""]),
);

type Run = {
  readonly code: number;
  readonly doc: unknown;
  readonly docs: ReadonlyArray<unknown>;
  readonly stdout: string;
  readonly stderr: string;
};

export type Sandbox = {
  readonly home: string;
  readonly side: (name: string) => string;
  readonly write: (file: string, value: unknown) => void;
  readonly runAt: (
    binary: string,
    side: string,
    cwd: string,
    args: ReadonlyArray<string>,
  ) => Promise<Run>;
  readonly env: (side: string) => NodeJS.ProcessEnv;
  readonly repo: (name: string, files?: Record<string, string>) => string;
  readonly git: (cwd: string, ...args: string[]) => string;
  readonly engine: <A, E>(run: Effect.Effect<A, E, Engine>) => Promise<unknown>;
  readonly start: () => Promise<ReadonlyArray<MigrationProgress>>;
  readonly migrate: (name: string) => Promise<void>;
  readonly doctor: (input: Doctor.RunInput) => Promise<Doctor.DoctorDocument>;
  readonly fakeBin: (name: string, script: string) => void;
  readonly remove: () => Promise<void>;
};

// A registered project with a worktree "fox" created in it, resolved.
export const createdWorktree = (box: Sandbox, name: string, repo: string) =>
  box.engine(
    Effect.gen(function* () {
      const project = yield* (yield* Registry.Registry).register({
        name,
        path: repo,
      });
      const worktrees = yield* Worktrees.Worktrees;
      const { worktree } = yield* worktrees.create(
        project,
        { name: "fox", skipSetup: true },
        { report: () => Effect.void, color: false },
      );
      return yield* worktrees.resolve(yield* worktrees.nowhere, {
        projectId: project.id,
        worktreeId: worktree.id,
      });
    }),
  );

export function sandbox(
  options: {
    readonly env?: Readonly<Record<string, string>>;
    readonly nativefs?: string;
    readonly fileSystem?: (
      real: FileSystem.FileSystem,
    ) => FileSystem.FileSystem;
  } = {},
): Sandbox {
  const helper = options.nativefs ?? nativefs();
  const originalPath = process.env.PATH;
  const root = realpath(mkdtempSync(join(tmpdir(), "engine-sandbox-")));
  const seed = join(root, "seed");
  mkdirSync(seed);
  const sides = new Set<string>();
  const sideDir = (name: string) => {
    sides.add(name);
    const dir = join(root, name);
    // Times kept, so a file the seed backdated stays old.
    if (!existsSync(dir)) {
      cpSync(seed, dir, { recursive: true, preserveTimestamps: true });
    }
    return dir;
  };

  const node =
    options.fileSystem === undefined
      ? NodeServices.layer
      : Layer.merge(
          NodeServices.layer,
          Layer.effect(
            FileSystem.FileSystem,
            Effect.map(FileSystem.FileSystem, options.fileSystem),
          ).pipe(Layer.provide(NodeServices.layer)),
        );
  const platform = (side = "engine") =>
    Layer.merge(
      node,
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            ...homeEnv(root),
            PATH: process.env.PATH ?? "",
            ...WINDOWS_ENGINE_ENV,
            SHIGOMORI_DATA_DIR: sideDir(side),
            ...options.env,
          },
        }),
      ),
    );
  const graph = () =>
    migratingEngineLayer({
      flavor: "dev",
      store: Store.layer(openNode),
      open: openNode,
      nativefs: helper,
      sm: HOOK_BINARY,
    });
  let runtime: ManagedRuntime.ManagedRuntime<Engine, unknown> | undefined;
  const engineRuntime = () => {
    runtime ??= ManagedRuntime.make(
      graph().pipe(
        Layer.provideMerge(Migration.layer),
        Layer.provide(platform()),
      ),
    );
    return runtime;
  };

  const start = () =>
    Effect.gen(function* () {
      const seen: MigrationProgress[] = [];
      const migration = yield* Migration.Migration;
      const watching = yield* Deferred.make<void>();
      yield* migration.changes.pipe(
        Stream.runForEach((value) =>
          Effect.sync(() => seen.push(value)).pipe(
            Effect.andThen(Deferred.succeed(watching, undefined)),
          ),
        ),
        Effect.forkScoped,
      );
      yield* Deferred.await(watching);
      yield* Layer.build(graph());
      // The last change, published as the graph came up.
      yield* Effect.yieldNow;
      return seen;
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(Migration.layer, platform())),
      Effect.runPromise,
    );

  const migrate = (name: string) =>
    Effect.runPromise(
      Effect.scoped(Layer.build(graph())).pipe(
        Effect.provide(Layer.merge(Migration.layer, platform(name))),
        Effect.asVoid,
      ),
    );

  // Read when a command runs, so a test's PATH change reaches it.
  const gitEnv = () => ({ ...childEnv(), ...GIT_IDENTITY });

  // Only what the engine's runtime is given: PATH, the temp dir, and git's
  // variables.
  const sideEnv = (): NodeJS.ProcessEnv =>
    Object.fromEntries(
      Object.entries(gitEnv()).filter(
        ([name]) => passedEnv(name) || name.startsWith("GIT_"),
      ),
    );

  const env = (side: string): NodeJS.ProcessEnv => ({
    ...sideEnv(),
    ...homeEnv(root),
    SHIGOMORI_DATA_DIR: sideDir(side),
  });

  const runAt = (
    binary: string,
    side: string,
    cwd: string,
    args: ReadonlyArray<string>,
  ) =>
    new Promise<Run>((resolve, reject) => {
      execFile(
        binary,
        [...args],
        { cwd, env: env(side) },
        (error, stdout, stderr) => {
          // A spawn failure or a signal has no exit code to compare.
          if (error !== null && typeof error.code !== "number") {
            reject(error);
            return;
          }
          const docs = stdout
            .split("\n")
            .filter((line) => line.startsWith("{") || line.startsWith("["))
            .map((line) => JSON.parse(line) as unknown);
          resolve({
            code: typeof error?.code === "number" ? error.code : 0,
            doc: docs.at(-1),
            docs,
            stdout,
            stderr,
          });
        },
      );
    });

  return {
    home: root,
    side: sideDir,
    start,
    migrate,
    write: (file, value) => {
      mkdirSync(dirname(join(seed, file)), { recursive: true });
      writeFileSync(join(seed, file), JSON.stringify(value));
    },
    runAt,
    env,
    git: (cwd, ...args) =>
      execFileSync("git", args, {
        ...SYNC_SPAWN,
        cwd,
        env: gitEnv(),
        encoding: "utf8",
      }),
    repo: (name, files = {}) => {
      const dir = join(root, name);
      mkdirSync(dir);
      const git = (...args: string[]) =>
        execFileSync("git", args, {
          ...SYNC_SPAWN,
          cwd: dir,
          env: gitEnv(),
          stdio: "ignore",
        });
      git("init", "-q", "-b", "main");
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), content);
      }
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", "init");
      return dir;
    },
    engine: (run) =>
      engineRuntime().runPromise(
        run.pipe(
          Effect.match({
            onSuccess: (value) => value as unknown,
            onFailure: (error) => ({
              ok: false,
              ...errorDocument(error),
            }),
          }),
        ),
      ),
    doctor: (input) =>
      Effect.runPromise(
        Effect.flatMap(Effect.service(Doctor.Doctor), (doctor) =>
          doctor.run(input),
        ).pipe(
          Effect.provide(
            doctorLayer({
              flavor: "dev",
              open: openNode,
              nativefs: helper,
            }).pipe(Layer.provide(platform())),
          ),
        ),
      ),
    fakeBin: (name, script) => {
      const bin = join(root, "bin");
      mkdirSync(bin, { recursive: true });
      writeStub(bin, name, `#!/bin/sh\n${script}\n`);
      if (!process.env.PATH?.startsWith(`${bin}${delimiter}`)) {
        process.env.PATH = `${bin}${delimiter}${originalPath}`;
      }
    },
    remove: async () => {
      process.env.PATH = originalPath;
      await runtime?.dispose();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
