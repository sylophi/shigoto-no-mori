import { spawnSync } from "node:child_process";
import { nativefs } from "../packages/engine/test/lib/nativefs.ts";

export type Row = {
  ppid: number;
  pgid: number;
  zombie: boolean;
  start: number;
  command: string;
  console?: number;
};

const windows = process.platform === "win32";

export const processTable: (named?: ReadonlyArray<number>) => Map<number, Row> =
  windows ? nativefsTable : psTable;

export function signalGroup(pgid: number, name: NodeJS.Signals): void {
  if (windows) return;
  try {
    process.kill(-pgid, name);
  } catch {}
}

function listed(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  const run = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env,
  });
  if (run.error !== undefined || run.status !== 0) {
    throw new Error(
      `${command} failed: ${run.error?.message ?? run.stderr.trim()}`,
    );
  }
  return { lines: run.stdout.split("\n"), self: run.pid };
}

function psTable(): Map<number, Row> {
  const { lines, self } = listed(
    "/bin/ps",
    ["-axo", "pid=,ppid=,pgid=,stat=,lstart=,command="],
    // Fixed locale and UTC so Date.parse reads lstart reliably.
    { ...process.env, LC_ALL: "C", TZ: "UTC" },
  );
  const rows = new Map<number, Row>();
  for (const line of lines) {
    const [pid, ppid, pgid, stat, ...rest] = line.trim().split(/\s+/);
    if (stat === undefined || Number(pid) === self) continue;
    rows.set(Number(pid), {
      ppid: Number(ppid),
      pgid: Number(pgid),
      zombie: stat.startsWith("Z"),
      start: Date.parse(`${rest.slice(0, 5).join(" ")} UTC`),
      command: rest.slice(5).join(" "),
    });
  }
  return rows;
}

type Listed = {
  pid: number;
  parent: number;
  birth: number;
  name: string;
  command?: string;
  console?: number;
};

function nativefsTable(named: ReadonlyArray<number> = []): Map<number, Row> {
  const { lines, self } = listed(nativefs(), [
    "processes",
    ...named.map(String),
  ]);
  const rows = new Map<number, Row>();
  for (const line of lines) {
    if (line.trim() === "") continue;
    const { pid, parent, birth, name, command, console } = JSON.parse(
      line,
    ) as Listed;
    if (pid === self) continue;
    rows.set(pid, {
      ppid: parent,
      pgid: pid,
      zombie: false,
      start: birth,
      command: command ?? name,
      console,
    });
  }
  return rows;
}
