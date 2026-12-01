import {
  type MirrorPair,
  type WorktreeAt,
  worktreeAt,
} from "@shigomori/ui/lib/forest.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Atom from "effect/reactivity/Atom";
import { hostViewAtom } from "@/lib/runtime/atoms";
import {
  useRegistry,
  useView,
  useViews,
  viewsOf,
} from "@/lib/runtime/viewHooks";
import {
  isMirrorCopyStayed,
  isMirrorStopUnconfirmed,
  mirrorContract,
  type MirrorDaemonStatus,
  mirrorEngineBlocker,
  mirrorHereBlocker,
  type MirrorEvent,
  type MirrorListResult,
  type MirrorSession,
} from "@shigomori/contracts/modules/mirror";
import type { Worktree } from "@shigomori/contracts/schemas";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import {
  type MirrorIgnoreChoice,
  type Move,
  useMoveMutation,
} from "@/hooks/remote/useMoveWorktree";
import { quietVillagerMoves } from "@/lib/villagers/moves";
import {
  useDeviceName,
  useEveryHost,
  useLiveApi,
  usePeer,
  usePeers,
} from "@/hooks/remote/useDevices";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import { useHasLocalHost } from "@/lib/localHost";
import { useViewsWanted } from "@/hooks/remote/useRemoteForests";
import { invalidateHostDevice } from "@/lib/queryKeys";
import { forgetDeletedWorktrees } from "@/hooks/worktrees/useWorktreeMutations";
import { notifyError, toast } from "@/lib/toast";
import { useApi } from "@/lib/runtime/pageApi";
import { useAcceptsCommands } from "@/hooks/account/useAccount";
import { useSharing } from "@/hooks/account/useSharing";
import {
  copySwitchOff,
  type CopySwitchOff,
} from "@shigomori/ui/lib/commandAccessCopy.ts";

const EMPTY: MirrorListResult = {
  daemon: "stopped",
  sessions: [],
  serving: [],
  starting: [],
};

const mirrorsAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(mirrorContract, "watch", undefined),
  }),
);

function useDeviceMirrors(deviceId: string, live: boolean) {
  return useView(live ? mirrorsAtom(deviceId) : null).data;
}

export function useMirrors(): MirrorListResult {
  const { deviceId, hasHost } = useHostScope();
  return useDeviceMirrors(deviceId, hasHost) ?? EMPTY;
}

export function useLocalMirrorBlocker(): string | undefined {
  const localDeviceId = useApi().deviceId;
  const hasLocalHost = useHasLocalHost();
  const list = useDeviceMirrors(localDeviceId, hasLocalHost);
  return list === undefined
    ? undefined
    : mirrorEngineBlocker(list.daemon, undefined, list.daemonFailure);
}

export function useMirrorHereBlocker(peerLabel: string): string | undefined {
  const { deviceId, hasHost } = useHostScope();
  const list = useDeviceMirrors(deviceId, hasHost);
  const acceptsCommands = useAcceptsCommands().data;
  const sharing = useSharing().data;
  return (
    mirrorHereBlocker({
      acceptsCommands: acceptsCommands !== false,
      sharing: sharing !== false,
    }) ??
    (list === undefined
      ? undefined
      : mirrorEngineBlocker(list.daemon, peerLabel, list.daemonFailure))
  );
}

export function useCopyOff(
  deviceId: string | undefined,
): { device: string; off: CopySwitchOff } | undefined {
  const localDeviceId = useApi().deviceId;
  const acceptsCommands = useAcceptsCommands().data;
  const sharing = useSharing().data;
  const peer = usePeer(deviceId);
  const device = useDeviceName(deviceId ?? "");
  const off = copySwitchOff({
    here: deviceId === localDeviceId,
    own: { acceptsCommands, sharing },
    peer: {
      acceptsCommands: peer?.acceptsCommands,
      sharing: peer?.status.phase !== "notSharing",
    },
  });
  return off === undefined ? undefined : { device, off };
}

export function useMirrorPairs(): MirrorPair[] {
  const thisDeviceId = useApi().deviceId;
  const hosts = useEveryHostMirrors();
  const reachable = new Set(
    usePeers()
      .filter((device) => deviceStatusView(device.status).reachable)
      .map((device) => device.deviceId),
  );
  const keptOf = (original: WorktreeAt, copy: WorktreeAt) => {
    if (original.deviceId === thisDeviceId) return original;
    if (copy.deviceId === thisDeviceId) return copy;
    return reachable.has(original.deviceId) || !reachable.has(copy.deviceId)
      ? original
      : copy;
  };
  const pairs = new Map<string, MirrorPair>();
  const add = (original: WorktreeAt, copy: WorktreeAt) => {
    const kept = keptOf(original, copy);
    pairs.set(
      `${worktreeAt(original.deviceId, original.worktreeId)}>${worktreeAt(copy.deviceId, copy.worktreeId)}`,
      { kept, folded: kept === copy ? original : copy },
    );
  };
  for (const { deviceId, data } of hosts) {
    if (data === undefined) continue;
    for (const session of [...data.sessions, ...data.starting]) {
      if (session.localWorktreeId === "") continue;
      add(
        { deviceId, worktreeId: session.localWorktreeId },
        { deviceId: session.deviceId, worktreeId: session.worktreeId },
      );
    }
    for (const stream of data.serving) {
      if (stream.peerWorktreeId === undefined) continue;
      add(
        { deviceId: stream.peerDeviceId, worktreeId: stream.peerWorktreeId },
        { deviceId, worktreeId: stream.worktreeId },
      );
    }
  }
  return [...pairs.values()];
}

const hostsMirrorsAtom = viewsOf((deviceId) => mirrorsAtom(deviceId));

function useOtherHostMirrors<T>(
  exceptDeviceId: string | undefined,
  select: (list: MirrorListResult, deviceId: string) => T,
): {
  deviceId: string;
  api: HostApi | undefined;
  data: T | undefined;
}[] {
  const candidates = useEveryHost().filter(
    (candidate) => candidate.deviceId !== exceptDeviceId,
  );
  const wanted = useViewsWanted(
    candidates.map((candidate) => candidate.deviceId),
  );
  const lists = useViews(
    hostsMirrorsAtom,
    candidates.map((candidate) =>
      wanted(candidate.deviceId) ? candidate.deviceId : null,
    ),
  );
  return candidates.map(({ deviceId, api }, index) => {
    const list = lists[index]?.data;
    return {
      deviceId,
      api,
      data: list === undefined ? undefined : select(list, deviceId),
    };
  });
}

export function useEveryHostMirrors(): {
  deviceId: string;
  api: HostApi | undefined;
  data: MirrorListResult | undefined;
}[] {
  return useOtherHostMirrors(undefined, (list) => list);
}

export type MirrorCopyAt = { projectId: string; worktreeId: string };

export type WorktreeMirrorLink = {
  runnerDeviceId: string;
  runnerApi: HostApi | undefined;
  otherDeviceId: string;
  otherCopy: MirrorCopyAt | undefined;
  session: MirrorSession | undefined;
  engine: MirrorDaemonStatus;
  engineFailure?: string;
};

// Scans other hosts' sessions rather than just served streams because paused or
// disconnected sessions serve no stream.
export function useWorktreeMirrorLinks(
  worktree: Worktree,
): WorktreeMirrorLink[] {
  const scope = useHostScope();
  const { sessions, serving: served, daemon, daemonFailure } = useMirrors();
  const own = sessions.find((s) => s.localWorktreeId === worktree.id);
  const serving = served.filter((s) => s.worktreeId === worktree.id);
  const runnerApi = useLiveApi(scope.deviceId);
  const others = useOtherHostMirrors(scope.deviceId, (list) => {
    const session = list.sessions.find(
      (s) => s.deviceId === scope.deviceId && s.worktreeId === worktree.id,
    );
    return session === undefined
      ? undefined
      : { session, engine: list.daemon, engineFailure: list.daemonFailure };
  });
  const links: WorktreeMirrorLink[] = [];
  if (own !== undefined) {
    links.push({
      runnerDeviceId: scope.deviceId,
      runnerApi,
      otherDeviceId: own.deviceId,
      otherCopy: { projectId: own.projectId, worktreeId: own.worktreeId },
      session: own,
      engine: daemon,
      engineFailure: daemonFailure,
    });
  }
  for (const { deviceId, api, data } of others) {
    if (data !== undefined) {
      links.push({
        runnerDeviceId: deviceId,
        runnerApi: api,
        otherDeviceId: deviceId,
        otherCopy:
          data.session.localWorktreeId === ""
            ? undefined
            : {
                projectId: data.session.localProjectId,
                worktreeId: data.session.localWorktreeId,
              },
        session: data.session,
        engine: data.engine,
        engineFailure: data.engineFailure,
      });
    }
  }
  for (const stream of serving) {
    if (links.some((link) => link.runnerDeviceId === stream.peerDeviceId)) {
      continue;
    }
    links.push({
      runnerDeviceId: stream.peerDeviceId,
      runnerApi: undefined,
      otherDeviceId: stream.peerDeviceId,
      otherCopy: undefined,
      session: undefined,
      engine: "running",
    });
  }
  return links;
}

export function useStartMirror(move: Move) {
  const api = useApi();
  return useMoveMutation(move, {
    cancel: (sourceWorktreeId) =>
      api.run(api.sync.cancelMove({ sourceWorktreeId })),
    pull: ({
      sourceDeviceId,
      sourceProjectId,
      sourceWorktreeId,
      runSetup,
      ignoreMode,
      ignores,
      cloneInto,
    }) =>
      api.run(
        api.mirror.startFrom({
          sourceDeviceId,
          sourceProjectId,
          sourceWorktreeId,
          runSetup,
          ignoreMode,
          ignores,
          cloneInto,
        }),
      ),
    send: (payload) => api.run(api.mirror.startTo(payload)),
  });
}

export function useMirrorHistory(localWorktreeId: string) {
  const { api, keys } = useHostScope();
  return useQuery<readonly MirrorEvent[]>({
    queryKey: keys.mirrorHistory(localWorktreeId),
    queryFn: async ({ signal }) =>
      (await api.run(api.mirror.history({ localWorktreeId }), { signal }))
        .events,
    refetchInterval: 5_000,
    meta: { silentError: true },
  });
}

export function useSetMirrorIgnores() {
  const { api } = useHostScope();
  return useMutation({
    mutationFn: (input: { session: string } & MirrorIgnoreChoice) =>
      api.run(api.mirror.setIgnores(input)),
    onError: (err) =>
      notifyError("Couldn't change what the mirror leaves out", err),
    meta: { silentError: true },
  });
}

export function useMirrorControls() {
  const page = useApi();
  const localDeviceId = page.deviceId;
  const { api } = useHostScope();
  const queryClient = useQueryClient();
  const registry = useRegistry();
  // Toasts live here because the dialog unmounts as soon as the session leaves
  // the list.
  const stop = useMutation({
    mutationFn: ({
      session,
      force,
    }: {
      session: MirrorSession;
      force?: boolean;
      copyName: string;
    }) => {
      quietVillagerMoves([session.worktreeId]);
      return api.run(api.mirror.stop({ session: session.session, force }));
    },
    onSuccess: (result, { copyName }) => {
      toast.success(
        result?.removedCopy === false
          ? `Mirror stopped. The original is gone, so the copy on ${copyName} stays.`
          : `Mirror stopped. The copy on ${copyName} is removed.`,
      );
    },
    onError: (error, { copyName }) => {
      if (isMirrorStopUnconfirmed(error)) return;
      if (isMirrorCopyStayed(error)) {
        notifyError(
          `Mirror stopped, but the copy on ${copyName} couldn't be removed. Delete it from its page.`,
        );
        return;
      }
      notifyError("Couldn't stop mirroring", error);
    },
    onSettled: (result, error, { session }) => {
      if (error !== null && !isMirrorCopyStayed(error)) return;
      const removed = error === null && result?.removedCopy !== false;
      if (removed && session.deviceId === localDeviceId) {
        forgetDeletedWorktrees(
          queryClient,
          registry,
          localDeviceId,
          session.projectId,
          [session.worktreeId],
        );
      } else {
        invalidateHostDevice(queryClient, session.deviceId);
      }
    },
    meta: { silentError: true },
  });
  const pause = useMutation({
    mutationFn: (session: string) => api.run(api.mirror.pause({ session })),
    onError: (err) => notifyError("Couldn't pause mirroring", err),
    meta: { silentError: true },
  });
  const resume = useMutation({
    mutationFn: (session: string) => api.run(api.mirror.resume({ session })),
    onError: (err) => notifyError("Couldn't resume mirroring", err),
    meta: { silentError: true },
  });
  return { stop, pause, resume };
}
