import type {
  VillagerProfile,
  VillagerProfiles,
} from "@shigomori/contracts/schemas";
import { type VillagerRarity, villagerRarity } from "./rarity.ts";

// `at` is epoch ms. Null for a copy.
export type VisitEntry = { slug: string; at: number } | null;
export type VisitLog = Readonly<Record<string, VisitEntry>>;

export interface Visits {
  count: number;
  first: number;
  last: number;
}

export function tallyVisits(log: VisitLog, since = 0): Map<string, Visits> {
  const tally = new Map<string, Visits>();
  for (const visit of Object.values(log)) {
    if (visit === null || visit.at < since) continue;
    const held = tally.get(visit.slug);
    if (held === undefined) {
      tally.set(visit.slug, { count: 1, first: visit.at, last: visit.at });
      continue;
    }
    held.count += 1;
    held.first = Math.min(held.first, visit.at);
    held.last = Math.max(held.last, visit.at);
  }
  return tally;
}

export interface AlbumEntry {
  slug: string;
  profile: VillagerProfile;
  rarity: VillagerRarity;
  visits: Visits | null;
}

export type VisitorSort = "visits" | "recent" | "name";

const NAMES = new Intl.Collator();
const byName = (a: AlbumEntry, b: AlbumEntry) =>
  NAMES.compare(a.profile.name, b.profile.name);

export function sortAlbum(
  entries: readonly AlbumEntry[],
  sort: VisitorSort,
): AlbumEntry[] {
  return entries.toSorted((a, b) => {
    if (a.visits === null || b.visits === null) {
      if (a.visits !== b.visits) return a.visits === null ? 1 : -1;
      return byName(a, b);
    }
    if (sort === "visits") {
      return b.visits.count - a.visits.count || byName(a, b);
    }
    if (sort === "recent") return b.visits.last - a.visits.last;
    return byName(a, b);
  });
}

export type VisitedEntry = AlbumEntry & { visits: Visits };

export interface Album {
  sections: Record<VillagerRarity, AlbumEntry[]>;
  met: Record<VillagerRarity, number>;
  metTotal: number;
  // Ties go to the one seen last.
  bestFriend: VisitedEntry | null;
  newest: VisitedEntry | null;
  total: number;
  visits: number;
}

// A tally entry for a name the data doesn't know is left out: no face.
export function buildAlbum(
  profiles: VillagerProfiles,
  tally: ReadonlyMap<string, Visits>,
): Album {
  const sections: Album["sections"] = { legendary: [], rare: [], common: [] };
  const met: Album["met"] = { legendary: 0, rare: 0, common: 0 };
  let bestFriend: VisitedEntry | null = null;
  let newest: VisitedEntry | null = null;
  let metTotal = 0;
  let visits = 0;
  for (const [slug, profile] of Object.entries(profiles)) {
    const entry: AlbumEntry = {
      slug,
      profile,
      rarity: villagerRarity(slug, profile),
      visits: tally.get(slug) ?? null,
    };
    sections[entry.rarity].push(entry);
    if (entry.visits === null) continue;
    const visited = entry as VisitedEntry;
    met[entry.rarity] += 1;
    metTotal += 1;
    visits += visited.visits.count;
    const best = bestFriend?.visits;
    if (
      best === undefined ||
      visited.visits.count > best.count ||
      (visited.visits.count === best.count && visited.visits.last > best.last)
    ) {
      bestFriend = visited;
    }
    if (newest === null || visited.visits.first > newest.visits.first) {
      newest = visited;
    }
  }
  return {
    sections,
    met,
    metTotal,
    bestFriend,
    newest,
    total: Object.keys(profiles).length,
    visits,
  };
}

const NEW_FOR_MS = 7 * 24 * 60 * 60_000;

export function isNewVisitor(visits: Visits, now: number): boolean {
  return now - visits.first < NEW_FOR_MS;
}

export function visitedTimes(count: number): string {
  return count === 1 ? "once" : `${count} times`;
}

const DATE = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function visitDate(at: number): string {
  return DATE.format(at);
}

// Read off the slug so it is the same every render.
export function stickerTilt(slug: string): number {
  let hash = 0;
  for (const char of slug) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (Math.abs(hash) % 7) - 3;
}
