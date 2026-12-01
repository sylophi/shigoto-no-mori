import type { ChildProcess } from "node:child_process";
import { processTable, type Row, signalGroup } from "./processTable.mts";

const ends = new Set<() => void>();
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
let listening = false;

function runEnds(): void {
  for (const end of ends) {
    ends.delete(end);
    try {
      end();
    } catch {}
  }
  try {
    endAll();
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
  }
}

function onSignal(name: NodeJS.Signals): void {
  runEnds();
  for (const each of SIGNALS) process.off(each, onSignal);
  process.kill(process.pid, name);
}

export function endsWithRun(): void {
  if (listening) return;
  listening = true;
  process.once("exit", runEnds);
  for (const each of SIGNALS) process.on(each, onSignal);
}

export function onRunEnd(end: () => void): () => void {
  endsWithRun();
  ends.add(end);
  return () => {
    ends.delete(end);
  };
}

// Guard against empty strings: Number("") is 0, which signals our own process
// group.
export function pidIn(text: string): number | undefined {
  const pid = Number(text);
  return Number.isInteger(pid) && pid > 1 ? pid : undefined;
}

// Git Bash's $$ uses MSYS PIDs, while /proc/$$/winpid holds the Windows PID.
export const SCRIPT_PID = "$(cat /proc/$$/winpid 2>/dev/null || echo $$)";

export const scriptAlive = (pid: string) =>
  `{ if [ -e /proc/$$/winpid ]; then /usr/bin/kill -W -0 ${pid}; else kill -0 ${pid}; fi; } 2>/dev/null`;

export function signalIfAlive(pid: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

export const isAlive = (pid: number) => signalIfAlive(pid, 0);

const runScope = new Map<number, number>();
let scope = runScope;

export function own<T extends ChildProcess | number>(child: T): T {
  const pid = typeof child === "number" ? child : child.pid;
  if (pid === undefined) return child;
  endsWithRun();
  const at = Date.now();
  scope.set(pid, at);
  runScope.set(pid, at);
  return child;
}

export function caseScope(): () => void {
  const mine = new Map<number, number>();
  scope = mine;
  return () => {
    scope = runScope;
    for (const pid of mine.keys()) runScope.delete(pid);
    endTrees(mine);
  };
}

export function endAll(): void {
  const roots = new Map([[process.pid, Date.now()], ...runScope]);
  runScope.clear();
  endTrees(roots);
}

const GRACE_MS = 250;
const KILLED_WITHIN_MS = 2_000;
const POLL_MS = 50;

// Never signal this process, its ancestors, or their shared process groups.
function keptOf(rows: Map<number, Row>) {
  const pids = new Set<number>();
  const groups = new Set<number>();
  for (let pid = process.pid; pid > 1 && !pids.has(pid);) {
    const row = rows.get(pid);
    if (row === undefined) break;
    pids.add(pid);
    groups.add(row.pgid);
    pid = row.ppid;
  }
  return { pids, groups };
}

function grow(
  ours: Map<number, number>,
  rows: Map<number, Row>,
  kept: ReturnType<typeof keptOf>,
): Set<number> {
  const isOurs = (pid: number) => {
    const start = rows.get(pid)?.start;
    return start !== undefined && ours.get(pid) === start;
  };
  const groups = new Set<number>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [pid, { pgid }] of rows) {
      if (isOurs(pid) && !kept.groups.has(pgid)) {
        if (!rows.has(pgid) || isOurs(pgid)) groups.add(pgid);
      }
    }
    for (const [pid, row] of rows) {
      if (ours.has(pid) || kept.pids.has(pid)) continue;
      if (isOurs(row.ppid) || groups.has(row.pgid)) {
        ours.set(pid, row.start);
        grew = true;
      }
    }
  }
  return groups;
}

const sleepSync = (ms: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Synchronous so exit and signal handlers can call it. Walk the full tree
// before signalling because killing a parent orphans its detached children.
function endTrees(roots: ReadonlyMap<number, number>): void {
  if (roots.size === 0) return;
  let rows = processTable();
  const kept = keptOf(rows);
  const ours = new Map<number, number>();
  for (const [pid, ownedAt] of roots) {
    // A root that started after it was owned took the pid once ours had gone.
    const start = rows.get(pid)?.start;
    if (pid > 1 && start !== undefined && start <= ownedAt) {
      ours.set(pid, start);
    }
  }
  let groups = new Set<number>();
  const alive = () => {
    groups = grow(ours, rows, kept);
    return [...ours].flatMap(([pid, start]) => {
      const row = rows.get(pid);
      return !kept.pids.has(pid) && row?.start === start && !row.zombie
        ? [pid]
        : [];
    });
  };
  const signal = (name: NodeJS.Signals) => {
    const pids = alive();
    for (const group of groups) signalGroup(group, name);
    for (const pid of pids) signalIfAlive(pid, name);
  };
  const waitGone = (ms: number) => {
    const deadline = Date.now() + ms;
    while (alive().length > 0 && Date.now() < deadline) {
      sleepSync(POLL_MS);
      rows = processTable();
    }
  };
  if (alive().length === 0) return;
  signal("SIGTERM");
  waitGone(GRACE_MS);
  if (alive().length > 0) signal("SIGKILL");
  waitGone(KILLED_WITHIN_MS);
  const left = alive();
  if (left.length > 0) {
    const commands = processTable(left);
    const named = left.map((pid) => `${pid} ${commands.get(pid)?.command}`);
    throw new Error(`still running after SIGKILL: ${named.join("; ")}`);
  }
}

// Sync spawns block vitest timers, so enforce a hard timeout here.
export const SYNC_SPAWN = { timeout: 60_000, killSignal: "SIGKILL" } as const;
