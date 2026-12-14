import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { QueryClient } from "@tanstack/react-query";
import type { Worktree } from "@shigomori/contracts/schemas";
import { readStored, readStoredJson, writeStored } from "@/lib/localStorage";
import { heldProjects, heldWorktreeLists } from "@/lib/viewFeed";
import { keyOf, residentOf } from "@shigomori/ui/lib/villagerVoice.ts";
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { villageProfiles } from "./speakers";
import type {
  VisitEntry,
  VisitLog,
} from "@shigomori/ui/lib/villagers/visitors.ts";

const LOG_KEY = "villagers.visits";

function readLog(): VisitLog {
  const stored = readStoredJson<Record<string, unknown>>(LOG_KEY, {});
  return Object.fromEntries(
    Object.entries(stored).filter(
      (entry): entry is [string, VisitEntry] =>
        entry[1] === null ||
        (typeof entry[1] === "object" &&
          typeof (entry[1] as { slug?: unknown }).slug === "string" &&
          Number.isFinite((entry[1] as { at?: unknown }).at)),
    ),
  );
}

const log = createExternalStore<VisitLog>(readLog());

export function useVisitLog(): VisitLog {
  return useExternalStore(log);
}

const SINCE_KEY = "villagers.visits.since";

const since = createExternalStore<number>(Number(readStored(SINCE_KEY)) || 0);

export function useVisitsSince(): number {
  return useExternalStore(since);
}

// Advances the cutoff without clearing the log so existing residents stay
// before it and copies still match.
export function resetVisits(): void {
  const now = Date.now();
  writeStored(SINCE_KEY, String(now));
  since.publish(now);
}

// Keyed by project, name and createdAt rather than worktree id, so a
// relocate keeps the visit and a recreation counts as new.
function visitKey(deviceId: string, worktree: Worktree): string {
  return `${deviceId}:${keyOf(worktree)}:${worktree.createdAt ?? ""}`;
}

function repoOf(deviceId: string, projectId: string): string | null {
  return (
    heldProjects(deviceId)?.find((project) => project.id === projectId)
      ?.identity ?? null
  );
}

function isCopy(held: VisitLog, deviceId: string, worktree: Worktree): boolean {
  const repo = repoOf(deviceId, worktree.projectId);
  if (repo === null) return false;
  return heldWorktreeLists().some(
    (other) =>
      other.deviceId !== deviceId &&
      other.list.some(
        (candidate) =>
          candidate.name === worktree.name &&
          !candidate.isPrimary &&
          held[visitKey(other.deviceId, candidate)] != null &&
          repoOf(other.deviceId, candidate.projectId) === repo,
      ),
  );
}

export async function recordVisits(
  api: RendererApi,
  queryClient: QueryClient,
  deviceId: string,
  worktrees: readonly Worktree[],
  quiet: (worktree: Worktree) => boolean,
  registry?: AtomRegistry.AtomRegistry,
): Promise<void> {
  const profiles = await villageProfiles(api, queryClient, registry).catch(
    () => null,
  );
  if (profiles === null) return;
  const next: Record<string, VisitEntry> = { ...log.get() };
  let changed = false;
  for (const worktree of worktrees) {
    const slug = residentOf(worktree, profiles)?.slug;
    if (slug === undefined) continue;
    const key = visitKey(deviceId, worktree);
    if (Object.hasOwn(next, key)) continue;
    changed = true;
    // Migrate entries recorded before hosts reported createdAt.
    const unstamped = `${deviceId}:${keyOf(worktree)}:`;
    if (worktree.createdAt !== undefined && Object.hasOwn(next, unstamped)) {
      next[key] = next[unstamped] ?? null;
      delete next[unstamped];
      continue;
    }
    next[key] =
      quiet(worktree) || isCopy(next, deviceId, worktree)
        ? null
        : { slug, at: worktree.createdAt ?? Date.now() };
  }
  if (!changed) return;
  writeStored(LOG_KEY, JSON.stringify(next));
  log.publish(next);
}

export async function recordCachedVisits(
  api: RendererApi,
  queryClient: QueryClient,
  quiet: (worktree: Worktree) => boolean,
): Promise<void> {
  // Safe in parallel because recordVisits reads and writes the log
  // synchronously after its await.
  await Promise.all(
    heldWorktreeLists().map(({ deviceId, list }) =>
      recordVisits(api, queryClient, deviceId, list, quiet),
    ),
  );
}
