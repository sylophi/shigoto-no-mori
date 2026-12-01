import manifestJson from "./manifest.json";

interface VillagerFaceRef {
  // The wiki's file title, e.g. "File:Ace NH Villager Icon.png".
  file: string;
  filePage: string;
  image: string;
  bytes: number;
  sha1: string;
}

export interface VillagerManifest {
  source: { name: string; url: string; retrieved: string };
  villagers: Record<string, { page: string; icon: VillagerFaceRef }>;
  missing: string[];
}

export const villagerManifest: VillagerManifest = manifestJson;
