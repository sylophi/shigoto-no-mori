import * as Schema from "effect/Schema";
import {
  MIRROR_LABEL_MODE,
  MIRROR_STATUS_WORDS,
  type MirrorGitStatus,
  type MirrorSession,
  MirrorSessionSchema,
} from "@shigomori/contracts/modules/mirror";
import type { MirrorIgnoreMode } from "@shigomori/contracts/modules/sync";
import {
  carriedLabels,
  ignoreModeOf,
  MIRROR_LABEL_IGNORE_MODE,
  MIRROR_LABEL_LOCAL_PROJECT,
  type MirrorSessionRaw,
} from "./registry";
import type { MirrorCreateInput } from "./MirrorEngine";

const decodeMirrorSession = Schema.decodeUnknownSync(MirrorSessionSchema);

export function mirrorStartRefusal(
  worktreeId: string,
  held: {
    readonly sessions: readonly MirrorSessionRaw[];
    readonly servedWorktreeIds: readonly string[];
  },
): string | null {
  if (held.sessions.some((raw) => raw.localWorktreeId === worktreeId)) {
    return "This worktree is already mirrored. Open its Mirror button to manage that one.";
  }
  if (held.servedWorktreeIds.includes(worktreeId)) {
    return "This worktree is a mirror's copy. Mirror the original instead.";
  }
  return null;
}

export function startLabels(
  source: { projectId: string; id: string; isPrimary: boolean },
  ignoreMode: MirrorIgnoreMode,
): Record<string, string> {
  return {
    [MIRROR_LABEL_LOCAL_PROJECT]: source.projectId,
    [MIRROR_LABEL_IGNORE_MODE]: ignoreMode,
    [MIRROR_LABEL_MODE]: source.isPrimary ? "mirror-branch" : "mirror",
  };
}

export function reopenInput(
  raw: MirrorSessionRaw,
  ignoreMode: MirrorIgnoreMode,
  ignores: readonly string[],
): MirrorCreateInput {
  return {
    localRoot: raw.localRoot,
    deviceId: raw.deviceId,
    projectId: raw.projectId,
    worktreeId: raw.worktreeId,
    remoteRoot: raw.remoteRoot,
    name: raw.name,
    localWorktreeId: raw.localWorktreeId,
    labels: carriedLabels(raw, { [MIRROR_LABEL_IGNORE_MODE]: ignoreMode }),
    ignores: [...ignores],
  };
}

export function annotateMirrorSession(
  raw: MirrorSessionRaw,
  git?: MirrorGitStatus,
): MirrorSession {
  return decodeMirrorSession({
    ...raw,
    statusText: raw.paused ? "paused" : MIRROR_STATUS_WORDS[raw.status],
    localProjectId: raw.labels[MIRROR_LABEL_LOCAL_PROJECT] ?? "",
    ignoreMode: ignoreModeOf(raw.labels),
    ...(git === undefined ? {} : { git }),
  });
}
