import type { VillagerDataStatus } from "@shigomori/contracts/schemas";
import { assertNever } from "../../lib/utils.ts";

// `status` is undefined while it loads, which locks the row.
export function villageLifeRow(status: VillagerDataStatus | undefined): {
  locked: boolean;
  description: string;
} {
  if (status?.kind !== "ready") {
    return {
      locked: true,
      description:
        status === undefined
          ? VILLAGE_LIFE
          : `${VILLAGE_LIFE} Download villager data from Nookipedia to turn it on.`,
    };
  }
  return { locked: false, description: VILLAGE_LIFE };
}

const VILLAGE_LIFE =
  "Villagers come to life on worktrees named after them, with a little extra flair around the app. Purely cosmetic.";

export interface VillagerDataView {
  text?: string;
  action: "download" | "cancel" | "remove" | "retry";
  // 0 to 1.
  progress?: number;
}

export function villagerDataView(status: VillagerDataStatus): VillagerDataView {
  switch (status.kind) {
    case "absent":
      return { action: "download" };
    case "downloading":
      return {
        text: `Downloading… ${status.done} of ${status.villagers}`,
        action: "cancel",
        progress: status.villagers > 0 ? status.done / status.villagers : 0,
      };
    case "ready":
      return {
        text: `Downloaded ${downloadedOn(status.downloadedAt)}`,
        action: "remove",
      };
    case "failed":
      return {
        text:
          status.done > 0
            ? `Stopped at ${status.done} of ${status.villagers}. ${status.message}`
            : status.message,
        action: "retry",
      };
    default:
      return assertNever(status);
  }
}

function downloadedOn(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}
