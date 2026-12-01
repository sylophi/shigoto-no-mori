import { messageOf } from "@shigomori/engine/errorDocument";
import {
  anchorIgnoredPath,
  broughtPaths,
  onlyIgnores,
  unanchorIgnoredPath,
} from "@shigomori/contracts/mirrorIgnores";
import type { MirrorIgnoreMode } from "@shigomori/contracts/modules/sync";
import {
  isHaltedStatus,
  MIRROR_LABEL_MODE,
  MIRROR_STATUS_WORDS,
  mirrorProblemCount,
} from "@shigomori/contracts/modules/mirror";
import {
  isSameOrInside,
  trimTrailingSlashes,
} from "@shigomori/contracts/projectPaths";
import type { FilesBrought } from "@shigomori/contracts/schemas";
import { listed, pluralize } from "@shigomori/contracts/words";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import {
  findSession,
  transferModeFor,
  type MirrorSessionRaw,
  requireRunningEngine,
} from "./registry";
import type { MirrorEngine } from "./MirrorEngine";
import { MirrorLedger } from "./MirrorLedger";
import { elapsedMillisUnsafe } from "@shigomori/engine/elapsed";
import { log } from "@shared/log";

type Direction = "pull" | "push" | "replica";

const POLL_MS = 250;
// Daemon snapshots lag slightly behind create, so tolerate brief absence.
const MISSING_CEILING_MS = 10_000;
const CONNECT_CEILING_MS = 60_000;
// Generous ceiling for large trees like node_modules over slow links.
const SETTLE_CEILING_MS = 30 * 60_000;

function failed(error: string, conflicts = 0): FilesBrought {
  return { crossed: false, conflicts, error };
}

export const transferFilesOnce = (
  {
    direction = "pull",
    conflictsStay = false,
    ...input
  }: {
    localRoot: string;
    localWorktreeId: string;
    sourceDeviceId: string;
    sourceProjectId: string;
    sourceWorktreeId: string;
    remoteRoot: string;
    name: string;
    ignores: readonly string[];
    direction?: Direction;
    // When true, any conflict fails the transfer so the source is not deleted.
    conflictsStay?: boolean;
  },
  onProgress: (bytes: number, totalBytes: number) => void,
): Effect.Effect<FilesBrought, never, MirrorEngine | MirrorLedger> =>
  Effect.flatMap(MirrorLedger, (ledger) =>
    Effect.acquireUseRelease(
      Effect.sync(() =>
        ledger.beginTransfer({
          deviceId: input.sourceDeviceId,
          worktreeId: input.sourceWorktreeId,
          transfer: direction === "pull" ? "out" : "in",
        }),
      ),
      (token) =>
        Effect.gen(function* () {
          const daemon = yield* requireRunningEngine;
          return yield* Effect.acquireUseRelease(
            Effect.uninterruptible(
              daemon.create({
                localRoot: input.localRoot,
                deviceId: input.sourceDeviceId,
                projectId: input.sourceProjectId,
                worktreeId: input.sourceWorktreeId,
                remoteRoot: input.remoteRoot,
                name: input.name,
                localWorktreeId: input.localWorktreeId,
                labels: { [MIRROR_LABEL_MODE]: transferModeFor(token) },
                ignores: input.ignores,
                direction,
              }),
            ),
            (session) =>
              waitSettled(
                daemon,
                session,
                direction,
                conflictsStay,
                onProgress,
              ),
            (session) =>
              daemon
                .terminate(session)
                .pipe(
                  Effect.catch((error) =>
                    Effect.sync(() =>
                      log.warn(
                        `[sync] could not end the file transfer session: ${messageOf(error)}`,
                      ),
                    ),
                  ),
                ),
          );
        }).pipe(
          Effect.catch((error) => Effect.succeed(failed(messageOf(error)))),
        ),
      (token) => Effect.sync(() => ledger.endTransfer(token)),
    ),
  );

// Only transfer ignored paths because tracked files differ across line-ending
// settings. Fails if patterns exceed the cap or contain nested .git repos,
// which Mutagen skips.
export const carryIgnoredOnce = <R>(
  {
    ignoreMode,
    ignores,
    ignoredPaths,
    ignoredRepos,
    ...input
  }: Omit<
    Parameters<typeof transferFilesOnce>[0],
    "ignores" | "conflictsStay"
  > & {
    direction: "pull" | "push";
    ignoreMode: MirrorIgnoreMode;
    ignores: readonly string[];
    ignoredPaths: Effect.Effect<readonly string[], unknown, R>;
    ignoredRepos: Effect.Effect<readonly string[], unknown, R>;
  },
  onProgress: (bytes: number, totalBytes: number) => void,
) =>
  Effect.gen(function* () {
    const leftOut = ignores.map(unanchorIgnoredPath);
    const isLeftOut = (path: string) =>
      ignoreMode !== "bring" &&
      leftOut.some((left) => isSameOrInside(path, left));
    const paths =
      ignoreMode === "bring"
        ? broughtPaths(ignores)
        : (yield* ignoredPaths).filter((path) => !isLeftOut(path));
    const carry = onlyIgnores(paths);
    const left = paths.filter(
      (path) => !carry.includes(`!${anchorIgnoredPath(path)}/**`),
    ).length;
    const files = yield* transferFilesOnce(
      {
        ...input,
        ignores: ignoreMode === "bring" ? carry : [...carry, ...ignores],
        conflictsStay: true,
      },
      onProgress,
    );
    if (!files.crossed) return files;
    if (left > 0) {
      return failed(
        `${pluralize(left, "ignored path")} didn't fit in one pass`,
        files.conflicts,
      );
    }
    const repos =
      paths.length === 0
        ? []
        : (yield* ignoredRepos)
            .filter(
              (repo) =>
                paths.some((path) => isSameOrInside(repo, path)) &&
                !isLeftOut(repo),
            )
            .map(trimTrailingSlashes);
    if (repos.length > 0) {
      return failed(
        `the git history of ${someOf(repos, repos.length)} isn't copied`,
        files.conflicts,
      );
    }
    return files;
  }).pipe(Effect.catch((error) => Effect.succeed(failed(messageOf(error)))));

const someOf = (paths: readonly string[], total: number) => {
  const shown = paths.slice(0, 3);
  const more = total - shown.length;
  return listed(more > 0 ? [...shown, `${more} more`] : shown);
};

function settled(raw: MirrorSessionRaw): boolean {
  return (
    raw.status === "watching" &&
    raw.successfulCycles >= 1 &&
    raw.local.scanned &&
    raw.remote.scanned &&
    raw.local.staging === undefined &&
    raw.remote.staging === undefined
  );
}

// A file one side couldn't write or read never crossed, so a move's source
// still holds the only one. Replica is a mirror's initial pass, which reports
// problems once running.
function outcome(
  raw: MirrorSessionRaw,
  direction: Direction,
  conflictsStay: boolean,
): FilesBrought {
  if (direction === "replica") {
    return { crossed: true, conflicts: raw.conflicts.length };
  }
  const count = mirrorProblemCount(raw.local, raw.remote);
  if (count > 0) {
    const paths = [...raw.local.problems, ...raw.remote.problems].map(
      (problem) => problem.path,
    );
    return failed(
      `${pluralize(count, "file")} couldn't be copied (${someOf(paths, count)})`,
      raw.conflicts.length,
    );
  }
  const conflicts = raw.conflicts.length + raw.excludedConflicts;
  if (!conflictsStay || conflicts === 0) {
    return { crossed: true, conflicts: raw.conflicts.length };
  }
  const roots = raw.conflicts.map((conflict) => conflict.root);
  return failed(
    `${someOf(roots, conflicts)} ${conflicts === 1 ? "was" : "were"} already on the copy with other content`,
    conflicts,
  );
}

const waitSettled = (
  daemon: MirrorEngine["Service"],
  session: string,
  direction: Direction,
  conflictsStay: boolean,
  onProgress: (bytes: number, totalBytes: number) => void,
) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const now = () => elapsedMillisUnsafe(clock);
    const startedAt = now();
    let missingSince: number | null = null;
    let reportedBytes = -1;
    // Fail dropped mid-transfer links at CONNECT_CEILING_MS instead of waiting
    // out SETTLE_CEILING_MS.
    let disconnectedSince: number | null = null;
    let everConnected = false;
    while (now() - startedAt < SETTLE_CEILING_MS) {
      const raw =
        (yield* daemon.status) === "running"
          ? yield* findSession(daemon, session)
          : undefined;
      if (raw === undefined) {
        missingSince ??= now();
        if (now() - missingSince > MISSING_CEILING_MS) {
          return failed("the transfer session was lost with the engine");
        }
      } else {
        missingSince = null;
        const staging = raw.local.staging ?? raw.remote.staging;
        if (staging !== undefined && staging.receivedSize !== reportedBytes) {
          reportedBytes = staging.receivedSize;
          onProgress(staging.receivedSize, staging.expectedSize);
        }
        if (isHaltedStatus(raw.status)) {
          return failed(raw.lastError ?? MIRROR_STATUS_WORDS[raw.status]);
        }
        const connected = raw.local.connected && raw.remote.connected;
        if (connected) {
          everConnected = true;
          disconnectedSince = null;
        } else if (everConnected) {
          disconnectedSince ??= now();
          if (now() - disconnectedSince > CONNECT_CEILING_MS) {
            return failed(
              raw.lastError ?? "the other device went away mid-transfer",
            );
          }
        }
        if (!everConnected && now() - startedAt > CONNECT_CEILING_MS) {
          return failed(
            raw.lastError ?? "the other device could not be reached",
          );
        }
        if (settled(raw)) return outcome(raw, direction, conflictsStay);
      }
      yield* Effect.sleep(POLL_MS);
    }
    const last = yield* findSession(daemon, session);
    if (last !== undefined && settled(last)) {
      return outcome(last, direction, conflictsStay);
    }
    return failed("the transfer did not settle in time");
  });
