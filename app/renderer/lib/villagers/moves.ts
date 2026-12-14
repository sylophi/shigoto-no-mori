import { clientSetting } from "@shigomori/contracts/schemas/config";
import type { QueryClient } from "@tanstack/react-query";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { Worktree } from "@shigomori/contracts/schemas";
import { toastVillagerMove } from "@/components/villagers/toasts";
import { hostScopeOf } from "@/hooks/remote/useHostScope";
import { clientConfigOnce } from "@/hooks/config/useClientConfig";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { heldProjects, onWorktreeLists } from "@/lib/viewFeed";
import { remoteDeviceById } from "@/lib/remote/devices";
import {
  type MoveKind,
  moveNews,
  moveGroup,
  moveNewsFor,
  netMoves,
  type Speaker,
  worktreeMoves,
} from "@shigomori/ui/lib/villagerVoice.ts";
import { speakersFor } from "./speakers";
import { recordVisits } from "./visitLog";
import { type Deadline, deadlineIn, deadlinePassed } from "@/lib/deadline";

const SETTLE_MS = 150;
// Covers the duration of a transplant dialog.
const QUIET_MS = 5 * 60_000;

const lastSeen = new Map<string, readonly Worktree[]>();
const pending = new Map<string, { in: Worktree[]; out: Worktree[] }>();
let holds = 0;
const showing = new Map<
  string,
  { id: string; worktrees: Worktree[]; speakers: Map<string, Speaker> }
>();
const quiet = new Map<string, Deadline>();
let timer: ReturnType<typeof setTimeout> | undefined;
let started:
  | {
      api: RendererApi;
      queryClient: QueryClient;
      registry: AtomRegistry.AtomRegistry;
    }
  | undefined;

export function startVillagerMoves(
  api: RendererApi,
  queryClient: QueryClient,
  registry: AtomRegistry.AtomRegistry,
  signal: AbortSignal,
): void {
  started = { api, queryClient, registry };
  const stop = onWorktreeLists(({ key, deviceId, list }) => {
    if (list === null) {
      lastSeen.delete(key);
      return;
    }
    const before = lastSeen.get(key);
    if (list === before) return;
    lastSeen.set(key, list);
    void recordVisits(api, queryClient, deviceId, list, isQuiet, registry);
    if (before === undefined) return;
    const { movedIn, movedOut } = worktreeMoves(before, list);
    if (movedIn.length === 0 && movedOut.length === 0) return;
    const moves = pending.get(deviceId) ?? { in: [], out: [] };
    moves.in.push(...movedIn);
    moves.out.push(...movedOut);
    pending.set(deviceId, moves);
    settle();
  });
  signal.addEventListener("abort", stop, { once: true });
}

export function holdVillagerMoves(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    settle();
  };
}

export function quietVillagerMoves(keys: readonly string[]): void {
  const until = deadlineIn(QUIET_MS);
  for (const key of keys) quiet.set(key, until);
}

export function isQuiet(worktree: Worktree): boolean {
  return [worktree.id, worktree.name].some((key) => {
    const until = quiet.get(key);
    return until !== undefined && !deadlinePassed(until);
  });
}

function settle(): void {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (holds === 0 && started !== undefined) void tell(started);
  }, SETTLE_MS);
}

function settled(moves: { in: Worktree[]; out: Worktree[] }) {
  const { movedIn, movedOut } = netMoves(moves.in, moves.out);
  return {
    movedIn: movedIn.filter((w) => !isQuiet(w)),
    movedOut: movedOut.filter((w) => !isQuiet(w)),
  };
}

function forget(key: string, id: string): () => void {
  return () => {
    if (showing.get(key)?.id === id) showing.delete(key);
  };
}

async function tell({
  api,
  queryClient,
  registry,
}: {
  api: RendererApi;
  queryClient: QueryClient;
  registry: AtomRegistry.AtomRegistry;
}): Promise<void> {
  const batch = [...pending];
  pending.clear();
  const config = await clientConfigOnce(registry);
  if (!config || !clientSetting(config, "villageNews")) return;
  await Promise.all(
    batch.map(async ([deviceId, moves]) => {
      const { movedIn, movedOut } = settled(moves);
      const scope = hostScopeOf(api, registry, deviceId);
      if (scope === undefined) return;
      const speakers = await speakersFor(
        api,
        queryClient,
        [...movedIn, ...movedOut],
        { withColor: true },
      );
      const device = scope.remote
        ? remoteDeviceById(registry, deviceId)?.label
        : undefined;
      const projects = new Map(
        heldProjects(deviceId)?.map((project) => [project.id, project.name]),
      );
      const told: [MoveKind, Worktree[]][] = [
        ["in", movedIn],
        ["out", movedOut],
      ];
      for (const [kind, worktrees] of told) {
        for (const fresh of moveNewsFor(
          kind,
          worktrees,
          speakers,
          projects,
          device,
        )) {
          const key = [deviceId, kind, moveGroup(fresh.speakers[0])].join(
            "\u0000",
          );
          const shown = showing.get(key);
          const ids = new Set(fresh.worktreeIds);
          const moved = [
            ...(shown?.worktrees.filter((w) => !ids.has(w.id)) ?? []),
            ...worktrees.filter((w) => ids.has(w.id)),
          ];
          const voices = new Map(
            moved.flatMap((w) => {
              const speaker = speakers.get(w.id) ?? shown?.speakers.get(w.id);
              return speaker === undefined ? [] : [[w.id, speaker] as const];
            }),
          );
          const news = moveNews(kind, moved, voices, projects, device) ?? fresh;
          // Reusing the toast id updates the visible toast in place.
          const id =
            shown?.id ?? `villagers:${kind}:${deviceId}:${[...ids].join(",")}`;
          const before = new Set(
            [...(shown?.speakers.values() ?? [])].map((s) => s.slug),
          );
          showing.set(key, { id, worktrees: moved, speakers: voices });
          toastVillagerMove(news, id, {
            joined:
              shown &&
              new Set(
                fresh.speakers
                  .map((s) => s.slug)
                  .filter((slug) => !before.has(slug)),
              ),
            onClose: forget(key, id),
          });
        }
      }
    }),
  );
}
