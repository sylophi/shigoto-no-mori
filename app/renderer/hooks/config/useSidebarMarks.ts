import { clientSetting } from "@shigomori/contracts/schemas/config";
import type { SidebarMarks } from "@shigomori/ui/views/sidebar/WorktreeEntryView.tsx";
import { useHasLocalHost } from "@/lib/localHost";
import { useClientConfigValue } from "./useClientConfig";
import { useLocalGlobalConfig } from "./useGlobalConfig";

// False until the config has loaded, so a mark switched off never flashes in.
type ClientFlag =
  | "markTerrierProjects"
  | "allowAgentWorking"
  | "markAgentsWaiting"
  | "inlineWorktrees"
  | "widenForSideTerminals";

export function useClientFlag(key: ClientFlag): boolean {
  return useClientConfigValue(
    (data) => data !== undefined && clientSetting(data, key),
  );
}

// Neither until the config has loaded, as a flag reads false.
export function useDeviceIcons(): { worktrees: boolean; projects: boolean } {
  return useClientConfigValue((data) => {
    const shown =
      data === undefined ? "none" : clientSetting(data, "showDeviceIcons");
    return { worktrees: shown !== "none", projects: shown === "all" };
  });
}

// The Settings row locks off without this machine's terrier integration, so
// the paw must not keep marking a peer's projects behind it. A hostless
// client has no integration of its own.
export function terrierMarksHere(
  hasLocalHost: boolean,
  terrier: boolean,
): boolean {
  return !hasLocalHost || terrier;
}

function useTerrierMarksHere(): boolean {
  const { data: config } = useLocalGlobalConfig();
  return terrierMarksHere(useHasLocalHost(), config?.terrier === true);
}

export function useSidebarMarks(): SidebarMarks {
  const markTerrier = useClientFlag("markTerrierProjects");
  const terrierHere = useTerrierMarksHere();
  const deviceIcons = useDeviceIcons();
  return {
    terrier: markTerrier && terrierHere,
    worktreeDevices: deviceIcons.worktrees,
    projectDevices: deviceIcons.projects,
    agentsWaiting: useClientFlag("markAgentsWaiting"),
  };
}
