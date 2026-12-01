// Writes shared/villagers/manifest.json and the engine's
// doubutsu-names.json from Nookipedia. Re-run it when a new game adds
// characters, then review the diff.

/* oxlint-disable no-await-in-loop -- one request at a time on purpose,
   to go easy on a community wiki's API. */
import { isValidWorktreeDirName } from "@shigomori/contracts/predicates/worktreeDirName";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { VillagerSlugSchema } from "@shigomori/contracts/schemas/villagers";
import {
  CHARACTER_CATEGORIES,
  namesOnPage,
  oneBySlug,
  slugify,
  WIKI_API,
  WIKI_USER_AGENT,
} from "../shared/villagers/wiki.ts";
import { appRoot, repoRoot } from "./lib/appRoot.mts";
import { pnpm } from "./lib/pnpm.mts";

// Not characters with a name of their own.
const EXCLUDED = new Set([
  "Starting villager",
  "Player",
  "Parents",
  "Somebody",
  "Special character",
  "Xsq",
]);

interface Character {
  slug: string;
  name: string;
  page: string;
}

// A file entry that isn't a whole image (its file is gone) reads as no
// entry.
const CategoryMembersSchema = Schema.Struct({
  continue: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  query: Schema.Struct({
    categorymembers: Schema.Array(Schema.Struct({ title: Schema.String })),
  }),
});
const ImageInfoSchema = Schema.Struct({
  query: Schema.Struct({
    normalized: Schema.optional(
      Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String })),
    ),
    pages: Schema.Array(
      Schema.Struct({
        title: Schema.String,
        missing: Schema.optional(Schema.Boolean),
        imageinfo: Schema.optional(
          Schema.Array(
            Schema.UndefinedOr(
              Schema.Struct({
                url: Schema.String,
                descriptionurl: Schema.String,
                size: Schema.Finite,
                sha1: Schema.String,
                width: Schema.Finite,
                height: Schema.Finite,
              }),
            ).pipe(Schema.catchDecoding(() => Effect.succeedSome(undefined))),
          ),
        ),
      }),
    ),
  }),
});

async function api<T>(
  params: Record<string, string>,
  schema: Schema.Decoder<T>,
): Promise<T> {
  const url = `${WIKI_API}?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  const decode = Schema.decodeUnknownResult(schema);
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      headers: { "User-Agent": WIKI_USER_AGENT },
    });
    if (response.ok) {
      const parsed = decode(await response.json());
      if (Result.isSuccess(parsed)) return parsed.success;
      throw new Error(
        `Unexpected answer for ${url}: ${parsed.failure.message}`,
      );
    }
    if (attempt >= 4) {
      throw new Error(`${response.status} ${response.statusText} for ${url}`);
    }
    await sleep(1000 * attempt);
  }
}

async function* paged<
  T extends { readonly continue?: { readonly [key: string]: string } },
>(
  params: Record<string, string>,
  schema: Schema.Decoder<T>,
): AsyncGenerator<T> {
  let cont: Record<string, string> = {};
  for (;;) {
    const data = await api({ ...params, ...cont }, schema);
    yield data;
    if (!data.continue) return;
    cont = data.continue;
    await sleep(250);
  }
}

async function categoryPages(category: string): Promise<string[]> {
  const titles: string[] = [];
  for await (const data of paged(
    {
      action: "query",
      list: "categorymembers",
      cmtitle: category,
      cmtype: "page",
      cmlimit: "500",
    },
    CategoryMembersSchema,
  )) {
    for (const member of data.query.categorymembers) titles.push(member.title);
  }
  return titles;
}

async function collect(category: string): Promise<Character[]> {
  process.stderr.write(`${category}\n`);
  const titles = (await categoryPages(category)).filter(
    (t) => !EXCLUDED.has(t),
  );
  return titles.flatMap((page) =>
    namesOnPage(page).map((name) => ({ slug: slugify(name), name, page })),
  );
}

const [villagerCategory, specialCategory] = CHARACTER_CATEGORIES;
const villagers = await collect(villagerCategory);
const specials = await collect(specialCategory);

// Two villagers can share a name across games (Carmen the rabbit and
// Carmen the mouse).
const characters = [...villagers, ...specials].toSorted(
  (a, b) => a.slug.localeCompare(b.slug) || a.page.localeCompare(b.page),
);
// Each name can become a folder and a branch.
for (const { slug } of characters) {
  if (!Schema.is(VillagerSlugSchema)(slug) || !isValidWorktreeDirName(slug))
    throw new Error(`Bad slug: ${slug}`);
}

// Characters without a face stay out of the name pool, so every name a
// worktree can be given has a face.

// Best first. Villagers and special characters are filed under different
// names.
const PATTERNS = [
  "NH Villager Icon",
  "PC Villager Icon",
  "NH Character Icon",
  "PC Character Icon",
  "NL Villager Icon",
];

// Picked by hand on the wiki for characters the patterns miss.
const OVERRIDES: Record<string, string> = {
  // His only flat face icon is the NH question (hint) one.
  "kk-slider": "File:K.K. Slider NH Question Icon.png",
  "zipper-t-bunny": "File:Zipper NH Character Icon.png",
  "dr-shrunk": "File:Shrunk NH Character Icon.png",
  serena: "File:Serena CF Character Icon.png",
  frillard: "File:Frillard CF Character Icon.png",
  snowboy: "File:Snowboy HHD Character Icon.png",
  snowmam: "File:Snowmam HHD Character Icon.png",
  snowtyke: "File:Snowtyke HHD Character Icon.png",
};

// A file of another size is a different crop (some Pocket Camp ones are
// 72x72).
const EDGES: Record<string, number> = {
  "NH Villager Icon": 128,
  "PC Villager Icon": 128,
  "NH Character Icon": 128,
  "PC Character Icon": 128,
  "NL Villager Icon": 64,
  "NH Question Icon": 256,
  "CF Character Icon": 128,
  "HHD Character Icon": 64,
};

function edge(title: string): number | undefined {
  const kind = Object.keys(EDGES).find((k) => title.endsWith(` ${k}.png`));
  return kind === undefined ? undefined : EDGES[kind];
}

interface Icon {
  file: string;
  filePage: string;
  image: string;
  bytes: number;
  sha1: string;
}

// Timmy and Tommy share a page but each has an icon.
function faceCandidates(character: Character): string[] {
  const override = OVERRIDES[character.slug];
  if (override !== undefined) return [override];
  const bases = [...new Set([character.page, character.name])];
  return PATTERNS.flatMap((pattern) =>
    bases.map((base) => `File:${base} ${pattern}.png`),
  );
}

// 50 is the API's cap per request.
async function resolveFaces(titles: string[]): Promise<Map<string, Icon>> {
  const found = new Map<string, Icon>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const data = await api(
      {
        action: "query",
        prop: "imageinfo",
        iiprop: "url|sha1|size",
        titles: batch.join("|"),
      },
      ImageInfoSchema,
    );
    const asked = new Map<string, string>();
    for (const { from, to } of data.query.normalized ?? []) asked.set(to, from);
    for (const page of data.query.pages) {
      const info = page.imageinfo?.[0];
      if (page.missing || info === undefined) continue;
      const file = asked.get(page.title) ?? page.title;
      const size = edge(file);
      if (info.width !== size || info.height !== size) continue;
      found.set(file, {
        file,
        filePage: info.descriptionurl,
        image: info.url,
        bytes: info.size,
        sha1: info.sha1,
      });
    }
    process.stderr.write(
      `  ${Math.min(i + 50, titles.length)}/${titles.length} face files\n`,
    );
    await sleep(250);
  }
  return found;
}

const bySlug = oneBySlug(characters);
for (const slug of Object.keys(OVERRIDES)) {
  if (!bySlug.has(slug)) {
    throw new Error(`Override for ${slug}, which is not a character`);
  }
}
process.stderr.write(`Resolving faces for ${bySlug.size} characters\n`);
const tries = new Map(
  [...bySlug].map(([slug, character]) => [
    slug,
    { page: character.page, titles: faceCandidates(character) },
  ]),
);
const found = await resolveFaces([
  ...new Set([...tries.values()].flatMap((t) => t.titles)),
]);
const withFace: Record<string, { page: string; icon: Icon }> = {};
const missing: string[] = [];
for (const [slug, { page, titles }] of tries) {
  const icon = titles
    .map((title) => found.get(title))
    .find((entry): entry is Icon => entry !== undefined);
  if (icon === undefined) {
    if (slug in OVERRIDES) {
      throw new Error(`${slug}: ${OVERRIDES[slug]} is gone or resized`);
    }
    missing.push(slug);
    continue;
  }
  withFace[slug] = { page, icon };
}
const names = Object.keys(withFace);

const today = new Date().toISOString().slice(0, 10);
const namesPath = join(
  repoRoot,
  "packages",
  "engine",
  "src",
  "data",
  "doubutsu-names.json",
);
const manifestPath = join(appRoot, "shared", "villagers", "manifest.json");

// So a re-run that finds nothing new leaves no diff.
function retrieved(path: string, body: object): string {
  if (!existsSync(path)) return today;
  const { source, ...held } = JSON.parse(readFileSync(path, "utf8"));
  return JSON.stringify(held) === JSON.stringify(body)
    ? source.retrieved
    : today;
}

const source = {
  name: "Nookipedia",
  url: "https://nookipedia.com/",
  license: "CC-BY-SA-4.0",
  categories: [...CHARACTER_CATEGORIES],
};
const pool = { names };
const manifest = { villagers: withFace, missing };
writeFileSync(
  namesPath,
  JSON.stringify({
    source: { ...source, retrieved: retrieved(namesPath, pool) },
    ...pool,
  }),
);
writeFileSync(
  manifestPath,
  JSON.stringify({
    source: {
      name: source.name,
      url: source.url,
      retrieved: retrieved(manifestPath, manifest),
    },
    ...manifest,
  }),
);
const format = pnpm(["exec", "oxfmt", namesPath, manifestPath]);
execFileSync(format.command, format.args, {
  cwd: appRoot,
  stdio: "inherit",
  shell: format.shell,
});
process.stderr.write(
  `${villagers.length} villagers, ${specials.length} special characters, ${bySlug.size} names, ${names.length} with a face in the pool\n`,
);
