import type { VillagerProfile } from "@shigomori/contracts/schemas";

// Rare follows the downloaded profile's kind. Legendary is picked by hand.
export type VillagerRarity = "common" | "rare" | "legendary";

const LEGENDARY = new Set([
  "tom-nook",
  "isabelle",
  "kk-slider",
  "timmy",
  "tommy",
  "blathers",
  "celeste",
  "mr-resetti",
  "redd",
  "brewster",
  "kappn",
  "pascal",
]);

export function villagerRarity(
  slug: string,
  profile: Pick<VillagerProfile, "kind">,
): VillagerRarity {
  if (LEGENDARY.has(slug)) return "legendary";
  return profile.kind === "special" ? "rare" : "common";
}
