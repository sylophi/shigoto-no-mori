import { clientSetting } from "@shigomori/contracts/schemas/config";
import { useVillagerDataStatus } from "@/hooks/villagers/useVillagerData";
import { useClientConfigValue } from "./useClientConfig";

// Every villager extra MUST gate on this, so one switch in Settings turns
// them all off together. False until loaded, so an extra never flashes in.
export function useVillageLife(): boolean {
  const on = useClientConfigValue(
    (config) => config !== undefined && clientSetting(config, "villageLife"),
  );
  const { data: status } = useVillagerDataStatus({ enabled: on });
  return on && status?.kind === "ready";
}
