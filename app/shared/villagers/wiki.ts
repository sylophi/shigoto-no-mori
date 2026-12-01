// Type-only imports, so plain node can load this file from the script.
import type {
  VillagerKind,
  VillagerProfile,
} from "@shigomori/contracts/schemas/villagers";

export const WIKI_API = "https://nookipedia.com/w/api.php";
const WIKI_PAGE = "https://nookipedia.com/wiki/";
export const WIKI_USER_AGENT =
  "shigoto-no-mori/doubutsu-names (github.com/sylophi)";

// A page in the first is a villager, one only in the second a special
// character.
export const CHARACTER_CATEGORIES = [
  "Category:Villagers",
  "Category:Special characters",
] as const;

function wikiPageUrl(title: string): string {
  return WIKI_PAGE + encodeURIComponent(title.replaceAll(" ", "_"));
}

const SPLIT: Readonly<Record<string, readonly string[]>> = {
  "Timmy and Tommy": ["Timmy", "Tommy"],
};

// "Carmen (mouse)" is Carmen, since the wiki disambiguates and the game
// doesn't.
export function namesOnPage(title: string): readonly string[] {
  return SPLIT[title] ?? [title.replace(/\s*\([^)]*\)$/, "")];
}

export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[.']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Two can share a slug: the one whose page is the bare name keeps it.
export function oneBySlug<
  T extends { slug: string; name: string; page: string },
>(characters: readonly T[]): Map<string, T> {
  const bySlug = new Map<string, T>();
  for (const character of characters) {
    const held = bySlug.get(character.slug);
    if (held === undefined || character.page === character.name) {
      bySlug.set(character.slug, character);
    }
  }
  return bySlug;
}

// Infobox fields that only style the wiki page.
const PRESENTATION_FIELDS = new Set([
  "titlecolor",
  "textcolor",
  "image",
  "imagesize",
  "caption",
]);

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const pair = text.slice(i, i + 2);
    if (pair === "{{" || pair === "[[") {
      depth++;
      i++;
    } else if (pair === "}}" || pair === "]]") {
      depth--;
      i++;
    } else if (depth === 0 && text[i] === separator) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function infobox(wikitext: string): Record<string, string> {
  const start = wikitext.search(/\{\{\s*Infobox/i);
  if (start < 0) return {};
  let depth = 0;
  let end = start;
  for (; end < wikitext.length; end++) {
    const pair = wikitext.slice(end, end + 2);
    if (pair === "{{") depth++;
    else if (pair === "}}") depth--;
    else continue;
    end++;
    if (depth === 0) break;
  }
  const body = wikitext.slice(start + 2, end - 1);
  const fields: Record<string, string> = {};
  for (const part of splitTopLevel(body, "|").slice(1)) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = clean(part.slice(eq + 1));
    if (key && value && value !== "N/A" && !PRESENTATION_FIELDS.has(key)) {
      fields[key] = value;
    }
  }
  return fields;
}

function clean(value: string): string {
  let text = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[^>]*\/>/g, "")
    .replace(/<ref[\s\S]*?<\/ref>/g, "")
    .replace(/<br\s*\/?>/gi, "; ");
  // Innermost templates first, so nested ones collapse outward.
  for (let previous = ""; previous !== text;) {
    previous = text;
    text = text.replace(/\{\{([^{}]*)\}\}/g, (_, inner: string) => {
      const [name = "", ...args] = inner.split("|").map((s) => s.trim());
      if (/^(note|efn|clear)$/i.test(name)) return "";
      const positional = args.find(
        (a) => !a.includes("=") && a !== "short" && a !== "nolink",
      );
      return positional ?? name;
    });
  }
  return text
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/'''?/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function birthday(month?: string, day?: string): string | undefined {
  const m = MONTHS.indexOf(month?.toLowerCase() ?? "") + 1;
  const d = Number(day);
  if (m === 0 || !Number.isInteger(d) || d < 1 || d > 31) return undefined;
  return `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export interface WikiPage {
  title: string;
  wikitext: string;
  categories: readonly string[];
}

// A page two characters share splits a field written "A & B" between them.
export function villagerProfile(slug: string, page: WikiPage): VillagerProfile {
  const names = namesOnPage(page.title);
  const index = Math.max(
    0,
    names.findIndex((name) => slugify(name) === slug),
  );
  const name = names[index] ?? page.title;
  const box = infobox(page.wikitext);
  const own = (value: string | undefined): string | undefined => {
    if (value === undefined || names.length === 1) return value;
    const parts = value.split(" & ");
    return parts.length === names.length ? parts[index] : value;
  };
  const quoteKey =
    ["quote", "quote2", "quote3"].find(
      (key) => box[`${key}-character`] === name,
    ) ?? "quote";
  const kind: VillagerKind = page.categories.includes(CHARACTER_CATEGORIES[0])
    ? "villager"
    : "special";
  const profile: VillagerProfile = {
    name,
    kind,
    species: box.species,
    personality: box.personality,
    gender: box.gender,
    birthday: birthday(box.birthdaymonth, box.birthday),
    sign: box.sign,
    catchphrase: box.phrase,
    quote: box[quoteKey],
    japaneseName: own(box["ja-name"]),
    japaneseNameRomaji: own(box["ja-name-r"]),
    url: wikiPageUrl(page.title),
  };
  return Object.fromEntries(
    Object.entries(profile).filter(([, value]) => value !== undefined),
  ) as VillagerProfile;
}
