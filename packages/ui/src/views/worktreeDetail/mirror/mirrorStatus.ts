import {
  isHaltedStatus,
  MIRROR_STATUS_WORDS,
  mirrorProblemCount,
  type MirrorDaemonStatus,
  type MirrorHaltedStatus,
  type MirrorSession,
  type MirrorStatus,
} from "@shigomori/contracts/modules/mirror";
import {
  type CopySwitchOff,
  mirrorPausedUntil,
} from "../../../lib/commandAccessCopy.ts";
import type { StatusTone } from "../../../primitives/status-dot.tsx";
import { capitalized, pluralize } from "@shigomori/contracts/words";

const MOVING: ReadonlySet<MirrorStatus> = new Set([
  "staging-local",
  "staging-remote",
  "transitioning",
]);

// Mutagen's watcher triggers these on ignored files too, so treat them as Live
// after the first cycle.
const CHECKING: ReadonlySet<MirrorStatus> = new Set([
  "scanning",
  "waiting-for-rescan",
  "reconciling",
  "saving",
]);

export type MirrorLook = {
  tone: StatusTone;
  label: string;
  detail: string;
  spinning: boolean;
  showConflicts?: boolean;
  paused?: boolean;
};

const look = (
  tone: StatusTone,
  label: string,
  detail = "",
  spinning = false,
): MirrorLook => ({ tone, label, detail, spinning });

const HALT_ADVICE: Record<MirrorHaltedStatus, string> = {
  "halted-on-root-emptied":
    "so the mirror stopped rather than empty the other side too. Resume once the files are back, or stop the mirror.",
  "halted-on-root-deletion":
    "so the mirror stopped rather than delete the other side too. Stop the mirror: the other side keeps its files.",
  "halted-on-root-type-change":
    "so the mirror stopped. Put the folder back and resume, or stop the mirror.",
};

type MirrorContext = {
  runnerAway?: string;
  engine?: MirrorDaemonStatus;
  engineFailure?: string;
  copyOff?: { device: string; off: CopySwitchOff };
};

export function describeMirror(
  session: MirrorSession,
  context: MirrorContext = {},
): MirrorLook {
  const problems = mirrorProblemCount(session.local, session.remote);
  const conflicts = session.conflicts.length + session.excludedConflicts;
  const firstPass = session.successfulCycles === 0;
  const quietCheck = CHECKING.has(session.status) && !firstPass;
  const lifecycle =
    MIRROR_STATUS_WORDS[quietCheck ? "watching" : session.status];
  if (session.stopping === true) {
    return look("slate", "Stopping", "removing the copy", true);
  }
  if (context.runnerAway !== undefined) {
    return look(
      "slate",
      "Offline",
      `${context.runnerAway} runs this mirror and is offline. It picks up when ${context.runnerAway} is back.`,
    );
  }
  if (context.engine === "failing") {
    return look(
      "rose",
      "Engine failing",
      `the mirror engine ${context.engineFailure ?? "stopped"}, and restarts on its own`,
    );
  }
  if (context.engine !== undefined && context.engine !== "running") {
    return look("amber", "Restarting", "the mirror engine is restarting", true);
  }
  if (session.paused) return { ...look("slate", "Paused"), paused: true };
  // Halts require user action and outrank copyOff auto-pauses.
  if (isHaltedStatus(session.status)) {
    return look(
      "rose",
      "Halted",
      `${capitalized(MIRROR_STATUS_WORDS[session.status])}, ${HALT_ADVICE[session.status]}`,
    );
  }
  // copyOff causes cut-stream errors, so check it before disconnect and error
  // states.
  if (context.copyOff !== undefined) {
    return {
      ...look(
        "slate",
        "Paused",
        mirrorPausedUntil(context.copyOff.device, context.copyOff.off),
      ),
      paused: true,
    };
  }
  // Disconnect causes engine and git transport errors, so check it before
  // lastError.
  if (
    session.status === "connecting-local" ||
    session.status === "connecting-remote" ||
    session.status === "disconnected"
  ) {
    return look("amber", "Reconnecting", lifecycle, true);
  }
  if (session.lastError) return look("rose", "Error", session.lastError);
  if (session.git?.status === "diverged") {
    return look(
      "amber",
      "Git diverged",
      `${session.git.detail}. Files keep syncing. Git waits until one side is put back.`,
    );
  }
  if (session.git?.status === "blocked") {
    return look("amber", "Git waiting", session.git.detail);
  }
  if (session.git?.status === "error") {
    return look("rose", "Git error", session.git.detail);
  }
  if (conflicts > 0) {
    return {
      ...look("amber", pluralize(conflicts, "conflict")),
      showConflicts: true,
    };
  }
  if (problems > 0) {
    return look(
      "rose",
      pluralize(problems, "problem"),
      [...session.local.problems, ...session.remote.problems]
        .map((p) => `${p.path}: ${p.error}`)
        .slice(0, 5)
        .join("\n"),
    );
  }
  if (
    MOVING.has(session.status) ||
    (CHECKING.has(session.status) && firstPass) ||
    session.git?.status === "following"
  ) {
    return look(
      "sky",
      "Syncing",
      session.git?.status === "following"
        ? `git ${session.git.detail}`
        : lifecycle,
      true,
    );
  }
  if (session.git === undefined || session.git.status === "off") {
    return look("sky", "Syncing", "checking git", true);
  }
  return look("emerald", "Live", lifecycle);
}

export function gitVerdict(git: MirrorSession["git"]): {
  label: string;
  tone: StatusTone;
} {
  switch (git?.status) {
    case "synced":
      return { label: "In step", tone: "emerald" };
    case "following":
      return { label: "Following", tone: "sky" };
    case "diverged":
      return { label: "Diverged", tone: "amber" };
    case "blocked":
      return { label: "Waiting", tone: "amber" };
    case "error":
      return { label: "Error", tone: "rose" };
    case "off":
      return { label: "Off", tone: "slate" };
    case undefined:
      return { label: "Starting", tone: "slate" };
  }
}
