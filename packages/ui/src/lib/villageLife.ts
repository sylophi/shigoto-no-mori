// doubutsuNames reads as off when unset, which an install from before it defaulted on has,
// so an upgrade never changes its names.
import {
  type ClientConfig,
  clientSetting,
} from "@shigomori/contracts/schemas/config";
import type { VillagerDataStatus } from "@shigomori/contracts/schemas/villagers";

type VillageConfig = Pick<ClientConfig, "villageLife">;

export function villageLifeEnabled(config: VillageConfig): boolean {
  return clientSetting(config, "villageLife");
}

export function villageLifeShows(
  config: VillageConfig,
  status: Pick<VillagerDataStatus, "kind"> | undefined,
): boolean {
  return villageLifeEnabled(config) && status?.kind === "ready";
}
