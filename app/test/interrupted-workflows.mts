import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "@shigomori/engine/canonicalPath";
import * as Schema from "effect/Schema";
import { afterAll, it } from "vitest";
import {
  stopWrappers,
  type Stop,
} from "../../packages/engine/test/lib/stopAt.ts";
import {
  createCliRunner,
  makeTracker,
  sandboxGit,
  scrubProcessGitEnv,
  scrubbedGitEnv,
  tempDir,
  waitFor,
} from "./lib/checkKit.mts";
import { nativefs } from "../../packages/engine/test/lib/nativefs.ts";
import { whereV2Ran } from "../../packages/engine/test/lib/platform.ts";
import { addProject, builtSm, hostEngine } from "./lib/smBinary.mts";
import { processTable } from "../../test/processTable.mts";
import { own, pidIn } from "../../test/testProcesses.mts";
import { worktreeIdFromPath } from "@shigomori/engine/worktreeLayout";

const gitEnv = scrubbedGitEnv();
scrubProcessGitEnv();
const git = sandboxGit(gitEnv);
const { track, teardown } = makeTracker();
afterAll(teardown);

type Case = {
  readonly name: string;
  readonly stop: (to: string, from: string) => Stop;
  readonly crossVolume?: boolean;
  readonly ends: "from" | "to";
  readonly committed?: boolean;
};

const MOVES: ReadonlyArray<Case> = [
  {
    name: "before git's move",
    stop: () => ({ tool: "git", when: "before", match: "worktree move" }),
    ends: "from",
  },
  {
    name: "after git's move",
    stop: () => ({ tool: "git", when: "after", match: "worktree move" }),
    ends: "to",
  },
  {
    name: "after the commit, pruning the old folders",
    stop: (_to, from) => ({
      tool: "rmdir",
      when: "before",
      match: dirname(from),
    }),
    ends: "to",
    committed: true,
  },
  {
    name: "across volumes, the copy made",
    stop: () => ({ tool: "cp", when: "after", match: ".partial-" }),
    crossVolume: true,
    ends: "from",
  },
  {
    name: "across volumes, the copy renamed in",
    stop: (to) => ({
      tool: "git",
      when: "before",
      match: `worktree repair -- ${to}`,
    }),
    crossVolume: true,
    ends: "from",
  },
  {
    name: "across volumes, git pointed at the copy",
    stop: (to) => ({
      tool: "git",
      when: "after",
      match: `worktree repair -- ${to}`,
    }),
    crossVolume: true,
    ends: "to",
  },
];

// sm on Windows copies and removes in its own process, with no cp or rmdir
// to hold, so there only the git steps are cut.
const CUT =
  process.platform === "win32"
    ? MOVES.filter((cut) => cut.stop("", "").tool === "git")
    : MOVES;

const decodeRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      path: Schema.String,
      autoPull: Schema.Boolean,
      title: Schema.optional(Schema.String),
    }),
  ),
);
const decodeReport = Schema.decodeUnknownSync(
  Schema.Struct({ checks: Schema.Array(Schema.Struct({ id: Schema.String })) }),
);

// On Windows the engine runs each command on its own console, and Git Bash
// runs the held sleep with its parent gone.
function endConsoleOf(pid: number | undefined) {
  const rows = processTable();
  const host = pid === undefined ? undefined : rows.get(pid)?.console;
  assert.ok(host !== undefined, "the held wrapper has no console");
  assert.notEqual(
    host,
    rows.get(process.pid)?.console,
    "the wrapper is on ours",
  );
  execFileSync(nativefs(), [
    "end",
    ...[...rows]
      .filter(([, row]) => row.console === host)
      .map(([each, row]) => `${each}:${row.start}`),
  ]);
}

// Each beside the live process its pid names now, so a record read as still
// running shows why.
async function movingRecords(dataDir: string) {
  const db = new DatabaseSync(join(dataDir, "store.db"), { readOnly: true });
  const records = db
    .prepare("SELECT to_path, pid, started_at FROM moving")
    .all() as Array<{ to_path: string; pid: number; started_at: number }>;
  db.close();
  const live = processTable();
  return JSON.stringify(
    records.map(({ to_path, pid, started_at }) => ({
      to_path,
      pid,
      started_at,
      live: live.get(pid)?.start ?? null,
    })),
  );
}

function dataDirFor(label: string) {
  const root = tempDir(`sm-cut-${label}-`, track);
  const dataDir = join(root, "data");
  const binary = builtSm();
  const env = { ...process.env, SHIGOMORI_DATA_DIR: dataDir };
  const { sm, runCli } = createCliRunner(binary, env);
  const rows = async (project: string) => {
    const { docs } = await sm("worktrees", "list", "-p", project);
    return decodeRows(docs.at(-1));
  };
  const killedAt = async (args: string[], stop: Stop, crossVolume = false) => {
    const mark = join(root, `held-${Date.now()}`);
    const child = own(
      spawn(binary, ["--json", ...args], {
        env: {
          ...env,
          ...stopWrappers(join(root, "bin"), {
            stop,
            mark,
            seconds: 600,
            crossVolume,
          }),
        },
        detached: true,
        stdio: "ignore",
      }),
    );
    const exited = new Promise<void>((resolve) =>
      child.once("exit", () => resolve()),
    );
    const held = () =>
      existsSync(mark) ? pidIn(readFileSync(mark, "utf8")) : undefined;
    await waitFor(
      () => held() !== undefined,
      `sm ${args.join(" ")} held at ${stop.tool} ${stop.when} ${stop.match}`,
      30_000,
    );
    if (process.platform === "win32") {
      if (child.pid !== undefined) process.kill(child.pid, "SIGKILL");
      endConsoleOf(held());
    } else {
      if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      const group = pidIn(
        execFileSync("ps", ["-o", "pgid=", "-p", String(held())], {
          encoding: "utf8",
        }),
      );
      assert.ok(group !== undefined, "the held wrapper has no group");
      process.kill(-group, "SIGKILL");
    }
    await exited;
  };
  return { root, dataDir, sm, runCli, rows, killedAt };
}

async function projectWithFox(
  place: ReturnType<typeof dataDirFor>,
  name: string,
) {
  const repo = join(place.root, name);
  git(place.root, "init", "-q", "-b", "main", repo);
  writeFileSync(join(repo, "README.md"), `${name}\n`);
  git(repo, "add", "README.md");
  git(repo, "commit", "-q", "-m", "first");
  await addProject(place.sm, repo);
  await place.sm(
    "worktrees",
    "create",
    "fox",
    "-p",
    name,
    "--no-cd",
    "--no-setup",
  );
  await place.sm("worktrees", "autopull", "on", "fox", "-p", name);
  await place.sm(
    "worktrees",
    "describe",
    "fox",
    "-p",
    name,
    "-t",
    `${name}'s fox`,
  );
  const fox = (await place.rows(name)).find((row) => row.name === "fox");
  assert.ok(fox);
  return { repo, fox };
}

type Cut = { project: string; from: string; to: string; ends: "from" | "to" };

async function cutMoves(place: ReturnType<typeof dataDirFor>): Promise<Cut[]> {
  const cuts: Cut[] = [];
  for (const [index, cut] of CUT.entries()) {
    const project = `p${index}`;
    const { fox } = await projectWithFox(place, project);
    // A rename, so the worktree stays managed: an external one's title isn't
    // shown.
    const to = join(dirname(fox.path), "vixen");
    await place.killedAt(
      ["worktrees", "move", "fox", to, "-p", project],
      cut.stop(to, fox.path),
      cut.crossVolume,
    );
    cuts.push({ project, from: fox.path, to, ends: cut.ends });
  }
  return cuts;
}

async function assertRecovered(
  place: ReturnType<typeof dataDirFor>,
  cuts: Cut[],
) {
  for (const [index, cut] of cuts.entries()) {
    const what = `${CUT[index]?.name} (${cut.project})`;
    const rows = (await place.rows(cut.project)).filter(
      (row) => row.path === cut.from || row.path === cut.to,
    );
    assert.equal(rows.length, 1, `${what}: one fox, ${JSON.stringify(rows)}`);
    const [fox] = rows;
    assert.ok(fox);
    const at = cut.ends === "to" ? cut.to : cut.from;
    const gone = cut.ends === "to" ? cut.from : cut.to;
    assert.equal(fox.path, at, `${what}: fox where git lists it`);
    assert.equal(
      readFileSync(join(at, "README.md"), "utf8"),
      `${cut.project}\n`,
      what,
    );
    assert.ok(!existsSync(gone), `${what}: nothing left at ${gone}`);
    assert.equal(fox.autoPull, true, `${what}: the mark under the id it has`);
    assert.equal(fox.title, `${cut.project}'s fox`, `${what}: the title too`);
    const parent = dirname(cut.to);
    const partials = existsSync(parent)
      ? readdirSync(parent).filter((entry) => entry.includes(".partial-"))
      : [];
    assert.deepEqual(partials, [], `${what}: no partial copy`);
  }
  const report = decodeReport((await place.sm("doctor")).docs.at(-1));
  assert.ok(
    !report.checks.some((check) => check.id === "project-interrupted-moves"),
    "no move left cut short",
  );
}

async function cutRemoval(place: ReturnType<typeof dataDirFor>) {
  await projectWithFox(place, "gone");
  await place.killedAt(["worktrees", "rm", "fox", "-p", "gone", "-f"], {
    tool: "git",
    when: "after",
    match: "worktree remove",
  });
}
async function assertRemovalLeftNothing(place: ReturnType<typeof dataDirFor>) {
  assert.ok(!(await place.rows("gone")).some((row) => row.name === "fox"));
  await place.sm(
    "worktrees",
    "create",
    "fox",
    "-b",
    "fox-again",
    "-p",
    "gone",
    "--no-cd",
    "--no-setup",
  );
  const fox = (await place.rows("gone")).find((row) => row.name === "fox");
  assert.ok(fox);
  assert.equal(
    fox.autoPull,
    false,
    "the new fox takes no mark of the old one's",
  );
  assert.equal(fox.title, undefined, "nor its title");
}

it("the app's start finishes or undoes each move a crash cut short", async () => {
  const place = dataDirFor("app");
  const cuts = await cutMoves(place);
  await cutRemoval(place);
  const report = decodeReport((await place.sm("doctor")).docs.at(-1));
  const reported = report.checks.filter(
    (check) => check.id === "project-interrupted-moves",
  ).length;
  const cutShort = CUT.filter((cut) => cut.committed !== true).length;
  if (reported !== cutShort) {
    assert.fail(
      `the doctor reports ${reported} of ${cutShort} cut-short moves: ${await movingRecords(place.dataDir)}`,
    );
  }
  const engine = await hostEngine(
    place.dataDir,
    join(dirname(builtSm()), "nativefs"),
  );
  await engine.close();
  await assertRecovered(place, cuts);
  await assertRemovalLeftNothing(place);
}, 300_000);

it("`sm doctor --fix` finishes or undoes each move a crash cut short", async () => {
  const place = dataDirFor("doctor");
  const cuts = await cutMoves(place);
  await cutRemoval(place);
  await place.sm("doctor", "--fix", "--yes");
  await assertRecovered(place, cuts);
  await assertRemovalLeftNothing(place);
}, 300_000);

async function v2DataDir(place: ReturnType<typeof dataDirFor>) {
  const repo = join(place.root, "repo");
  git(place.root, "init", "-q", "-b", "main", repo);
  writeFileSync(join(repo, "README.md"), "repo\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-q", "-m", "first");
  const v2 = join(place.dataDir, "worktrees", "repo");
  for (const name of ["a", "b"]) {
    git(repo, "worktree", "add", "-q", "-b", name, join(v2, name));
  }
  const a = worktreeIdFromPath(join(v2, "a"));
  mkdirSync(join(place.dataDir, "projects", "P1", "worktrees"), {
    recursive: true,
  });
  writeFileSync(
    join(place.dataDir, "registry.json"),
    JSON.stringify({
      projects: [{ id: "P1", name: "repo", path: repo }],
      autoPullWorktrees: { [a]: true },
    }),
  );
  writeFileSync(
    join(place.dataDir, "projects", "P1", "worktrees", `${a}.json`),
    JSON.stringify({ title: "a's title" }),
  );
  return { v2, wt: join(place.dataDir, "wt", "repo") };
}

it("the migration's move into wt/ killed at each step is finished by the next run", async (ctx) => {
  whereV2Ran(ctx);
  const stops: ReadonlyArray<(v2: string) => Stop> = [
    () => ({ tool: "git", when: "before", match: "worktree move" }),
    () => ({ tool: "git", when: "after", match: "worktree move" }),
    (v2) => ({ tool: "rmdir", when: "before", match: v2 }),
  ];
  for (const [index, stop] of stops.entries()) {
    const place = dataDirFor(`migration-${index}`);
    const { v2, wt } = await v2DataDir(place);
    await place.killedAt(["doctor", "--fix", "--yes"], stop(v2));
    await place.sm("doctor", "--fix", "--yes");
    const rows = (await place.rows("repo")).filter(
      (row) => row.name !== "repo",
    );
    assert.deepEqual(
      rows.map((row) => row.path).toSorted(),
      [join(wt, "a"), join(wt, "b")],
      `step ${index}: both moved into wt/`,
    );
    const a = rows.find((row) => row.name === "a");
    assert.equal(a?.autoPull, true, `step ${index}: a's mark carried`);
    assert.equal(a?.title, "a's title", `step ${index}: a's title carried`);
    assert.ok(!existsSync(v2), `step ${index}: the v2 root is gone`);
  }
}, 300_000);
