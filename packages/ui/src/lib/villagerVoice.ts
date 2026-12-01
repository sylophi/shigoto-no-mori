import type {
  VillagerProfile,
  VillagerProfiles,
  Worktree,
} from "@shigomori/contracts/schemas";
import { type VillagerRarity, villagerRarity } from "./villagers/rarity.ts";

export interface Speaker {
  slug: string;
  profile: VillagerProfile;
  rarity: VillagerRarity;
  face: string | null;
  color: string | null;
}

export type Resident = Omit<Speaker, "color"> & { birthday: boolean };

export interface VillagerLine {
  lead: string;
  tail: string;
  speaker: string;
}

function speakerSlug(
  worktreeName: string,
  profiles: VillagerProfiles,
): string | null {
  if (Object.hasOwn(profiles, worktreeName)) return worktreeName;
  const base = /^(.+)-\d+$/.exec(worktreeName)?.[1];
  return base !== undefined && Object.hasOwn(profiles, base) ? base : null;
}

export function speakerFor(
  worktreeName: string,
  profiles: VillagerProfiles,
): Omit<Speaker, "face" | "color"> | null {
  const slug = speakerSlug(worktreeName, profiles);
  if (slug === null) return null;
  const profile = profiles[slug];
  if (profile === undefined) return null;
  return { slug, profile, rarity: villagerRarity(slug, profile) };
}

export function residentOf(
  worktree: Pick<Worktree, "name" | "isPrimary">,
  profiles: VillagerProfiles,
): Omit<Speaker, "face" | "color"> | null {
  return worktree.isPrimary ? null : speakerFor(worktree.name, profiles);
}

// Non-Latin scripts read as glitches inside English sentences.
const NON_LATIN_LETTER = /(?!\p{Script=Latin})\p{L}/u;
const TRAILING_PUNCTUATION = /[\s.!?…,;:]+$/u;
// Apostrophe is excluded because trailing apostrophes (rockin') still take
// punctuation.
const CLOSES_ITSELF = /[.!?…—–~]$/u;

function sayable(text: string | undefined): string | null {
  const said = text?.trim().replace(/\s+/g, " ") ?? "";
  if (!/\p{L}/u.test(said) || NON_LATIN_LETTER.test(said)) return null;
  return said;
}

export function villagerCatchphrase(profile: VillagerProfile): string | null {
  return sayable(profile.catchphrase);
}

// Strip wiki disambiguation suffixes like "Gyroid (species)".
export function villagerSpecies(profile: VillagerProfile): string | undefined {
  return profile.species?.replace(/\s*\([^)]*\)$/, "");
}

export function villagerLine(
  speaker: Pick<Speaker, "profile">,
  message: string,
): VillagerLine | null {
  const phrase = villagerCatchphrase(speaker.profile);
  if (phrase === null) return null;
  const lead = message.replace(TRAILING_PUNCTUATION, "");
  if (lead === "") return null;
  const close = CLOSES_ITSELF.test(phrase)
    ? ""
    : /\?\s*$/.test(message)
      ? "?"
      : "!";
  return { lead, tail: `, ${phrase}${close}`, speaker: speaker.profile.name };
}

export function worktreeMoves(
  before: readonly Worktree[],
  after: readonly Worktree[],
): { movedIn: Worktree[]; movedOut: Worktree[] } {
  const was = homes(before);
  const is = homes(after);
  return {
    movedIn: [...is.values()].filter((w) => !was.has(w.id)),
    movedOut: [...was.values()].filter((w) => !is.has(w.id)),
  };
}

function homes(list: readonly Worktree[]): Map<string, Worktree> {
  return new Map(list.filter((w) => !w.isPrimary).map((w) => [w.id, w]));
}

export function keyOf(worktree: Worktree): string {
  return `${worktree.projectId}\u0000${worktree.name}`;
}

// Relocates change path-derived ids, so pair by (projectId, name) to cancel
// out/in noise.
export function netMoves(
  movedIn: readonly Worktree[],
  movedOut: readonly Worktree[],
): { movedIn: Worktree[]; movedOut: Worktree[] } {
  const went = new Map<string, number>();
  for (const w of movedOut) went.set(keyOf(w), (went.get(keyOf(w)) ?? 0) + 1);
  const came: Worktree[] = [];
  for (const w of movedIn) {
    const left = went.get(keyOf(w)) ?? 0;
    if (left > 0) went.set(keyOf(w), left - 1);
    else came.push(w);
  }
  const gone = movedOut.filter((w) => {
    const left = went.get(keyOf(w)) ?? 0;
    if (left === 0) return false;
    went.set(keyOf(w), left - 1);
    return true;
  });
  return { movedIn: came, movedOut: gone };
}

export type MoveKind = "in" | "out";

export type MoveSubject = Pick<
  Worktree,
  "id" | "projectId" | "name" | "branch" | "detached" | "mergedIntoPrimary"
>;

export interface MoveNews {
  kind: MoveKind;
  worktreeIds: string[];
  project: string | null;
  device: string | null;
  title: string;
  line: VillagerLine | null;
  words: string | null;
  detail: MoveDetail | null;
  speakers: [Speaker, ...Speaker[]];
  rarity: VillagerRarity;
}

export interface MoveDetail {
  lead: string;
  branch?: string;
  tail?: string;
}

const RANK: Record<VillagerRarity, number> = {
  common: 0,
  rare: 1,
  legendary: 2,
};

function rarest(speakers: readonly Speaker[]): VillagerRarity {
  return speakers.reduce<VillagerRarity>(
    (top, { rarity }) => (RANK[rarity] > RANK[top] ? rarity : top),
    "common",
  );
}

// Sized so dialogue boxes and letters finish animating before dismissing.
export const MOVE_TOAST_MS: Record<VillagerRarity, number> = {
  common: 6_000,
  rare: 9_000,
  legendary: 14_000,
};

function names(list: readonly string[]): string {
  const [first, second, third, fourth] = list;
  if (first === undefined) return "";
  if (second === undefined) return first;
  if (third === undefined) return `${first} and ${second}`;
  if (fourth === undefined) return `${first}, ${second} and ${third}`;
  return `${first}, ${second} and ${list.length - 2} others`;
}

function landedSummary(worktrees: readonly MoveSubject[]): string | null {
  const branches = worktrees.filter((w) => !w.detached);
  const landed = branches.filter((w) => w.mergedIntoPrimary);
  if (landed.length === 0) return null;
  if (landed.length < branches.length) {
    return `Landed ${landed.length} of ${branches.length} branches`;
  }
  if (branches.length === 1) return "Landed their branch";
  if (branches.length === 2) return "Landed both branches";
  return `Landed all ${branches.length} branches`;
}

export function movedWhere({
  kind,
  project,
  device,
}: Pick<MoveNews, "kind" | "project" | "device">): string {
  const [bare, to] =
    kind === "in" ? ["moved in", "moved into"] : ["moved out", "moved out of"];
  const verb = project === null ? bare : `${to} ${project}`;
  return device === null ? verb : `${verb} on ${device}`;
}

export function moveNews(
  kind: MoveKind,
  worktrees: readonly MoveSubject[],
  speakers: ReadonlyMap<string, Speaker>,
  projects: ReadonlyMap<string, string>,
  device?: string,
): MoveNews | null {
  const moving = worktrees.flatMap((w) => {
    const speaker = speakers.get(w.id);
    return speaker === undefined ? [] : [{ ...w, speaker }];
  });
  const [first] = moving;
  if (first === undefined) return null;
  const others = new Map(moving.map(({ speaker }) => [speaker.slug, speaker]));
  others.delete(first.speaker.slug);
  const who: [Speaker, ...Speaker[]] = [first.speaker, ...others.values()];
  const place = {
    kind,
    project: moving.every((w) => w.projectId === first.projectId)
      ? (projects.get(first.projectId) ?? null)
      : null,
    device: device ?? null,
  };
  const title = `${names(who.map((s) => s.profile.name))} ${movedWhere(place)}`;
  const shared = {
    ...place,
    worktreeIds: moving.map((w) => w.id),
    title,
    speakers: who,
    rarity: rarest(who),
  };

  if (who.length > 1) {
    const landed = kind === "out" ? landedSummary(moving) : null;
    return {
      ...shared,
      line: null,
      words: null,
      detail: landed === null ? null : { lead: landed },
    };
  }

  const worktree = first;
  const { speaker } = first;
  return {
    ...shared,
    line: villagerLine(speaker, title),
    words:
      speaker.rarity === "common"
        ? null
        : (sayable(speaker.profile.quote) ??
          (kind === "in" ? "I'm moving in!" : "I'm moving out!")),
    detail: worktree.detached
      ? null
      : kind === "in"
        ? { lead: "Living on", branch: worktree.branch }
        : worktree.mergedIntoPrimary
          ? { lead: "Landed", branch: worktree.branch }
          : { lead: "Left", branch: worktree.branch, tail: " behind" },
  };
}

export function moveGroup(speaker: Speaker): string {
  return speaker.rarity === "common" ? "" : speaker.slug;
}

// Rarest last so it lands on top of the toast stack.
export function moveNewsFor(
  kind: MoveKind,
  worktrees: readonly MoveSubject[],
  speakers: ReadonlyMap<string, Speaker>,
  projects: ReadonlyMap<string, string>,
  device?: string,
): MoveNews[] {
  const groups = new Map<string, MoveSubject[]>();
  for (const worktree of worktrees) {
    const speaker = speakers.get(worktree.id);
    if (speaker === undefined) continue;
    const group = moveGroup(speaker);
    groups.set(group, [...(groups.get(group) ?? []), worktree]);
  }
  return [...groups.values()]
    .flatMap((group) => {
      const news = moveNews(kind, group, speakers, projects, device);
      return news === null ? [] : [news];
    })
    .toSorted((a, b) => RANK[a.rarity] - RANK[b.rarity]);
}
