import { type AgentSession, anyActive } from "./agentSessions.ts";

// `head` is null when the log came back empty: no commits yet, or a failed
// read.
export type ShelfSnapshot = {
  readonly at: number;
  readonly head: string | null;
  readonly changed: number;
};

export type ShelfObservation = {
  // When the row's probes started: a snapshot from them covers every older
  // change.
  readonly at: number;
  readonly head: string;
  readonly changed: number;
  readonly lastChangeAt: number;
  // The app fast-forwards such a worktree itself, so a HEAD move there isn't
  // the user's.
  readonly followsUpstream: boolean;
};

export const snapshotOf = (seen: ShelfObservation): ShelfSnapshot => ({
  at: seen.at,
  head: seen.head === "" ? null : seen.head,
  changed: seen.changed,
});

// Git lengthens abbreviated hashes as a repository grows. A first commit
// after an unreadable head still shows in the changed count.
const sameCommit = (seen: string, recorded: string | null) =>
  recorded === null || seen.startsWith(recorded) || recorded.startsWith(seen);

// The mtime check only sees the paths the change probe stats, so a new edit
// in a very dirty tree can slip past it. The count still catches the rest.
export const shelfWorked = (
  snapshot: ShelfSnapshot,
  seen: ShelfObservation,
): boolean =>
  (seen.head !== "" &&
    !sameCommit(seen.head, snapshot.head) &&
    !seen.followsUpstream) ||
  seen.changed !== snapshot.changed ||
  seen.lastChangeAt > snapshot.at;

const MAX_IDLE_SHELF_DAYS = 36500;
const DAY_MS = 24 * 60 * 60 * 1000;

export const idleShelfAfter = (days: unknown): number =>
  typeof days === "number" && Number.isInteger(days) && days > 0
    ? Math.min(days, MAX_IDLE_SHELF_DAYS) * DAY_MS
    : 0;

export type TouchedRow = {
  readonly isPrimary: boolean;
  readonly isExternal: boolean;
  readonly lastChangeAt?: number | undefined;
  readonly createdAt?: number | undefined;
  readonly autoPull: boolean;
  readonly unpushedCount: number;
  readonly recentCommits: ReadonlyArray<{ readonly date: string }>;
  readonly agentSessions?: ReadonlyArray<AgentSession> | undefined;
};

// A commit's own date can be old (a rebase or a checkout keeps it), so the
// HEAD reflog's mtime (`headMovedAt`) stands in for the move itself.
export const lastTouchedAt = (
  row: TouchedRow,
  headMovedAt: number,
  unshelvedAt: number,
): number => {
  const followsUpstream = row.autoPull && row.unpushedCount === 0;
  const committed = Date.parse(row.recentCommits[0]?.date ?? "");
  return Math.max(
    row.lastChangeAt ?? 0,
    row.createdAt ?? 0,
    unshelvedAt,
    followsUpstream || Number.isNaN(committed) ? 0 : committed,
    followsUpstream ? 0 : headMovedAt,
    ...(row.agentSessions ?? []).map((session) => session.at),
  );
};

// A session mid-turn dates from when the turn started, so it can look idle.
export const idleShelfCandidate = (row: TouchedRow) =>
  !row.isPrimary && !row.isExternal && !anyActive(row.agentSessions ?? []);

export const idleShelfTakes = (touched: number, at: number, after: number) =>
  after > 0 && touched > 0 && touched < at - after;
