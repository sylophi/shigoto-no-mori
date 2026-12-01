import { releasesContract } from "@shigomori/contracts/modules/releases";
import type { Handlers } from "@shigomori/contracts/types";
import { fetchReleases } from "@shared/releases";

export const releasesHandlers: Handlers<typeof releasesContract> = {
  list: () => fetchReleases(),
};
