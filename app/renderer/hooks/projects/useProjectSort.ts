// Kept in the window's client config, so a peer has no say in it.
import {
  clientSetting,
  storedClientSetting,
} from "@shigomori/contracts/schemas/config";
import type { ProjectSortMode } from "@shigomori/contracts/schemas";
import { useClientConfig } from "@/hooks/config/useClientConfig";
import { useClientConfigPatch } from "@/hooks/config/useClientConfigPatch";

export function useProjectSort(): ProjectSortMode {
  const { data: config } = useClientConfig();
  return clientSetting(config ?? {}, "projectsSort");
}

export function useSetProjectSort() {
  return useClientConfigPatch<ProjectSortMode>(
    (mode) => ({ projectsSort: storedClientSetting("projectsSort", mode) }),
    "Couldn't save project sort preference",
  );
}

export function useGroupProjectsByOwner(): boolean {
  const { data: config } = useClientConfig();
  return clientSetting(config ?? {}, "groupProjectsByOwner");
}

export function useSetGroupProjectsByOwner() {
  return useClientConfigPatch<boolean>(
    (on) => ({
      groupProjectsByOwner: storedClientSetting("groupProjectsByOwner", on),
    }),
    "Couldn't save project grouping preference",
  );
}
