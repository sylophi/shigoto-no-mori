import { clientSetting } from "@shigomori/contracts/schemas/config";
import { villageLifeShows } from "@shigomori/ui/lib/villageLife.ts";
import { useVillagerDataStatus } from "@/hooks/villagers/useVillagerData";
import { useClientConfig } from "./useClientConfig";

// Every villager extra MUST gate on this, so one switch in Settings turns
// them all off together. False until loaded, so an extra never flashes in.
export function useVillageLife(): boolean {
  const { data: config } = useClientConfig();
  const on = config !== undefined && clientSetting(config, "villageLife");
  const { data: status } = useVillagerDataStatus({ enabled: on });
  return config !== undefined && villageLifeShows(config, status);
}
