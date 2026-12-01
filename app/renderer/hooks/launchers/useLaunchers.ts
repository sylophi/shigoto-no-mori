import { useMutation, useQuery, skipToken } from "@tanstack/react-query";
import type { LaunchersForProject } from "@shigomori/contracts/modules/launchers";
import type { DetectedLauncher, Launched } from "@shigomori/contracts/schemas";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";

export function useDetectedLaunchers() {
  const { api, keys } = useHostScope();
  return useQuery<readonly DetectedLauncher[]>({
    queryKey: keys.detectedLaunchers(),
    queryFn: ({ signal }) => api.run(api.launchers.detect(), { signal }),
    // Detection spawns ~15 `which` calls and only changes when an app is
    // installed or removed.
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnMount: "always",
    meta: { errorTitle: "Couldn't detect installed tools" },
  });
}

const LAUNCHER_ROW_STALE_MS = 5 * 60_000;

export function useLauncherForProject(projectId: string | null) {
  const { api, keys } = useHostScope();
  return useQuery<LaunchersForProject>({
    queryKey: keys.projectLaunchers(projectId),
    queryFn:
      projectId !== null
        ? ({ signal }) =>
            api.run(api.launchers.forProject({ projectId }), { signal })
        : skipToken,
    // The order holds while the user works, so the list doesn't reshuffle.
    staleTime: LAUNCHER_ROW_STALE_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { errorTitle: "Couldn't load launchers" },
  });
}

interface LaunchInput {
  projectId: string;
  worktreeId: string;
  launcherId: string;
}

export function useShowAppTerminal() {
  const { deviceId } = useHostScope();
  const { toTerminalOn } = useWorktreeNav();
  return (
    { projectId, worktreeId }: { projectId: string; worktreeId: string },
    { terminalId }: Launched,
  ) => {
    if (terminalId !== undefined) {
      toTerminalOn(deviceId, projectId, worktreeId, terminalId);
    }
  };
}

export function useLaunch() {
  const { api } = useHostScope();
  const show = useShowAppTerminal();
  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- by design: useLauncherForProject holds its order for minutes so the visible list doesn't reshuffle mid-interaction when bumpUseCount fires
  return useMutation<void, Error, LaunchInput>({
    mutationFn: (input) =>
      api
        .run(api.launchers.launch(input))
        .then((launched) => show(input, launched)),
    meta: { errorTitle: "Couldn't launch" },
  });
}

// Undefined on a peer's page, whose files are on the peer.
export function useOpenInEditor(worktree: {
  projectId: string;
  id: string;
}): ((path: string) => void) | undefined {
  const { api, remote } = useHostScope();
  const show = useShowAppTerminal();
  const owner = { projectId: worktree.projectId, worktreeId: worktree.id };
  const { mutate } = useMutation<void, Error, string>({
    mutationFn: (path) =>
      api
        .run(api.launchers.openFile({ ...owner, path }))
        .then((launched) => show(owner, launched)),
    meta: { errorTitle: "Couldn't open the file" },
  });
  return remote ? undefined : mutate;
}
