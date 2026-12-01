import { pluralize } from "@shigomori/contracts/words";
import {
  isHaltedStatus,
  MIRROR_HISTORY_LIMIT,
  MIRROR_STATUS_WORDS,
  type MirrorEvent,
  type MirrorEventKind,
  type MirrorGitStatus,
} from "@shigomori/contracts/modules/mirror";
import type { MirrorSessionRaw } from "@host/mirror/registry";

const LINK_KINDS: ReadonlySet<MirrorEventKind> = new Set([
  "connected",
  "disconnected",
]);

// Mutagen error substrings for dropped streams (disconnections, not sync
// failures).
const LINK_WORDS = [
  "unable to send ",
  "unable to receive ",
  "unable to decode transmission",
  "unable to encode transmission",
  "unable to flush encoded messages",
];
// Codec errors that share LINK_WORDS substrings but are not stream disconnects.
const CODEC_WORDS = [
  "message size too large",
  "unable to marshal message",
  "unable to unmarshal message",
];
const isLinkError = (error: string) =>
  LINK_WORDS.some((words) => error.includes(words)) &&
  !CODEC_WORDS.some((words) => error.includes(words));

type Seen = {
  connected: boolean;
  // Tracks an unrecovered disconnect so only regained connections log
  // connected.
  lostConnection: boolean;
  halted: boolean;
  lastError: string;
  conflicts: number;
  git: MirrorGitStatus["status"] | null;
};

function gitTroubled(
  status: MirrorGitStatus["status"] | null,
): status is "diverged" | "blocked" | "error" {
  return status === "diverged" || status === "blocked" || status === "error";
}

export function createMirrorHistory(deps: {
  threads: Record<string, readonly MirrorEvent[]>;
  save: (threads: Record<string, readonly MirrorEvent[]>) => void;
  onChange?: () => void;
}) {
  // oxlint-disable-next-line shigomori/no-wall-clock -- an event's time, for display; history keeps insertion order
  const now = Date.now;
  const events = deps.threads;
  const seen = new Map<string, Seen>();
  // Coalesce multiple events from a single observe pass into one save.
  let flushQueued = false;

  function queueFlush(): void {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      deps.save(events);
      deps.onChange?.();
    });
  }

  function note(
    localWorktreeId: string,
    kind: MirrorEventKind,
    detail: string,
  ): void {
    if (localWorktreeId === "") return;
    const thread = events[localWorktreeId] ?? [];
    // Suppress duplicate link chatter from pause/reopen while allowing repeated
    // conflict or git rows.
    const newest = thread[0];
    if (
      LINK_KINDS.has(kind) &&
      newest !== undefined &&
      newest.kind === kind &&
      newest.detail === detail
    ) {
      return;
    }
    events[localWorktreeId] = [{ at: now(), kind, detail }, ...thread].slice(
      0,
      MIRROR_HISTORY_LIMIT,
    );
    queueFlush();
  }

  function lastLinkEvent(localWorktreeId: string): MirrorEventKind | null {
    const thread = events[localWorktreeId] ?? [];
    return thread.find((event) => LINK_KINDS.has(event.kind))?.kind ?? null;
  }

  function forget(localWorktreeId: string): void {
    if (!(localWorktreeId in events)) return;
    delete events[localWorktreeId];
    queueFlush();
  }

  function move(from: string, to: string): void {
    const thread = events[from];
    if (thread === undefined || from === to) return;
    delete events[from];
    events[to] = [...thread, ...(events[to] ?? [])].slice(
      0,
      MIRROR_HISTORY_LIMIT,
    );
    queueFlush();
  }

  function restarted(): void {
    seen.clear();
  }

  function observe(
    sessions: readonly MirrorSessionRaw[],
    gitStatusOf: (session: string) => MirrorGitStatus | undefined,
  ): void {
    const live = new Set<string>();
    for (const session of sessions) {
      live.add(session.session);
      const localWorktreeId = session.localWorktreeId;
      const git = gitStatusOf(session.session);
      const previous = seen.get(session.session);
      const connected = session.local.connected && session.remote.connected;
      const error = session.lastError ?? "";
      // Stay quiet on initial connect and deliberate pauses. After a restart or
      // reopen, seed lostConnection from the thread so a subsequent reconnect
      // is still logged.
      const lost =
        !connected &&
        (previous === undefined
          ? lastLinkEvent(localWorktreeId) === "disconnected"
          : previous.lostConnection || (previous.connected && !session.paused));
      const next: Seen = {
        connected,
        lostConnection: lost,
        halted: isHaltedStatus(session.status),
        // A link error is the loss the disconnected row says, and no error
        // while the link is down isn't a recovery, so the last noted error
        // stands for both.
        lastError:
          isLinkError(error) || (!connected && error === "")
            ? (previous?.lastError ?? "")
            : error,
        conflicts: session.conflicts.length + session.excludedConflicts,
        // Hold the previous verdict while follow is off so later recovery still
        // logs.
        git:
          git?.status === "off"
            ? (previous?.git ?? null)
            : (git?.status ?? null),
      };
      seen.set(session.session, next);
      if (previous === undefined) continue;
      if (connected && previous.lostConnection) {
        note(localWorktreeId, "connected", "");
      } else if (lost && !previous.lostConnection) {
        note(
          localWorktreeId,
          "disconnected",
          MIRROR_STATUS_WORDS[session.status],
        );
      }
      if (next.halted && !previous.halted) {
        note(localWorktreeId, "halted", MIRROR_STATUS_WORDS[session.status]);
      }
      if (next.lastError !== "" && next.lastError !== previous.lastError) {
        note(localWorktreeId, "error", next.lastError);
      } else if (next.lastError === "" && previous.lastError !== "") {
        note(localWorktreeId, "recovered", "");
      }
      if (next.conflicts > previous.conflicts) {
        const [first] = session.conflicts;
        note(
          localWorktreeId,
          "conflict",
          first === undefined
            ? pluralize(next.conflicts, "conflict")
            : `${first.root}: changed on both sides`,
        );
      }
      if (next.git !== previous.git && git !== undefined) {
        if (gitTroubled(next.git)) {
          note(localWorktreeId, `git-${next.git}`, git.detail);
        } else if (next.git === "synced" && gitTroubled(previous.git)) {
          // Only log git-synced when recovering from trouble, not on initial
          // sync.
          note(localWorktreeId, "git-synced", "");
        }
      }
    }
    for (const session of seen.keys()) {
      if (!live.has(session)) seen.delete(session);
    }
  }

  return {
    note,
    forget,
    move,
    restarted,
    observe,
    eventsFor: (localWorktreeId: string): readonly MirrorEvent[] =>
      events[localWorktreeId] ?? [],
  };
}
