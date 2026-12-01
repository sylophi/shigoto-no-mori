import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { access } from "node:fs/promises";
import { unmountedVolume } from "@shared/unmountedVolume";
import {
  MIRROR_LABEL_MODE,
  MIRROR_LABEL_REPLACES,
  type MirrorSessionRaw,
  mirrorEngineBlocker,
} from "@shigomori/contracts/modules/mirror";
import {
  type MirrorIgnoreMode,
  MirrorIgnoreModeSchema,
} from "@shigomori/contracts/modules/sync";
import { MirrorEngine, MirrorError } from "@host/mirror/MirrorEngine";

// Persisted in Mutagen session labels across daemon restarts. Values must fit
// Mutagen's label alphabet.
export const MIRROR_LABEL_LOCAL_PROJECT = "localProjectId";

export const MIRROR_LABEL_IGNORE_MODE = "ignoreMode";

type MirrorMode = "mirror" | "mirror-branch" | `transfer-${string}`;

const TRANSFER_PREFIX = "transfer-";

function modeOf(labels: Record<string, string>): MirrorMode | null {
  const mode = labels[MIRROR_LABEL_MODE];
  return mode === "mirror" ||
    mode === "mirror-branch" ||
    mode?.startsWith(TRANSFER_PREFIX) === true
    ? (mode as MirrorMode)
    : null;
}

export const transferModeFor = (token: string): MirrorMode =>
  `${TRANSFER_PREFIX}${token}`;

export function transferTokenOf(labels: Record<string, string>): string | null {
  const mode = modeOf(labels);
  return mode?.startsWith(TRANSFER_PREFIX) === true
    ? mode.slice(TRANSFER_PREFIX.length)
    : null;
}

export const isTransferSession = (session: {
  labels: Record<string, string>;
}): boolean => transferTokenOf(session.labels) !== null;

export const onMirrorBranch = (session: {
  labels: Record<string, string>;
}): boolean => modeOf(session.labels) === "mirror-branch";

export function carriedLabels(
  raw: MirrorSessionRaw,
  changes: Record<string, string>,
): Record<string, string> {
  return {
    ...raw.labels,
    [MIRROR_LABEL_REPLACES]: raw.session,
    ...changes,
  };
}

export type { MirrorSessionRaw };

const isMirrorIgnoreMode = Schema.is(MirrorIgnoreModeSchema);
export function ignoreModeOf(labels: Record<string, string>): MirrorIgnoreMode {
  const mode = labels[MIRROR_LABEL_IGNORE_MODE];
  return isMirrorIgnoreMode(mode) ? mode : "everything";
}

export const requireRunningEngine = Effect.flatMap(MirrorEngine, (daemon) =>
  Effect.flatMap(
    Effect.all([daemon.status, daemon.failure]),
    ([status, failure]) => {
      const blocker = mirrorEngineBlocker(status, undefined, failure);
      return blocker === undefined
        ? Effect.succeed(daemon)
        : Effect.fail(new MirrorError({ reason: blocker }));
    },
  ),
);

export const engineOrNull = Effect.map(
  Effect.serviceOption(MirrorEngine),
  Option.getOrNull,
);

export const runningEngine = Effect.flatMap(engineOrNull, (daemon) =>
  daemon === null
    ? Effect.succeed(null)
    : Effect.map(daemon.status, (status) =>
        status === "running" ? daemon : null,
      ),
);

// Excludes one-shot transfer sessions and unknown modes.
export const mirrorSessions = (
  daemon: Pick<MirrorEngine["Service"], "sessions">,
) =>
  Effect.map(daemon.sessions, (sessions) =>
    sessions.filter((raw) => {
      const mode = modeOf(raw.labels);
      return mode === "mirror" || mode === "mirror-branch";
    }),
  );

export const findSession = (daemon: MirrorEngine["Service"], session: string) =>
  Effect.map(daemon.sessions, (sessions) =>
    sessions.find((raw) => raw.session === session),
  );

// Treat non-ENOENT errors (e.g. macOS permissions) and unmounted volumes as
// still present.
export const rootExists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    (error: NodeJS.ErrnoException) =>
      error.code !== "ENOENT" || unmountedVolume(path) !== null,
  );

export const pathVisible = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

export const STOPPED_WAITING_DETAIL =
  "This worktree moved, and its mirror was stopped before the other device could be reached to re-open it. The copy on the other device stays as a worktree.";

export const ORIGINAL_GONE_DETAIL =
  "This worktree was removed outside the app, so the mirror ended. The copy on the other device stays as a worktree.";

export const LEFT_ACCOUNT_DETAIL =
  "This device left the account. The copy stays as a worktree.";
