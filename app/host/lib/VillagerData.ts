// Downloaded from Nookipedia only when the user asks. Kept in the data dir, not
// userData, because host/ never imports Electron. A download fills partial/ and
// last writes meta.json and renames it to ready/, so a half-finished download
// never looks finished and a stopped one resumes. Nothing retries on its own: a
// failure stops the download, and trying again resumes it.
import { createHash } from "node:crypto";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { messageOf } from "@shigomori/engine/errorDocument";
import type { ContractSchema } from "@shigomori/contracts/contract";
import { isAbsent } from "@shigomori/engine/platformErrors";
import {
  type VillagerDataStatus,
  type VillagerProfile,
  type VillagerProfiles,
  VillagerProfilesSchema,
} from "@shigomori/contracts/schemas";
import {
  type VillagerManifest,
  villagerManifest,
} from "@shared/villagers/manifest";
import {
  CHARACTER_CATEGORIES,
  villagerProfile,
  WIKI_API,
  WIKI_USER_AGENT,
} from "@shared/villagers/wiki";
import { dataDir } from "@shared/paths";

// BATCH is the API's cap on titles per request.
const BATCH = 50;
const CONCURRENCY = 4;
const REQUEST_TIMEOUT_MS = 30_000;

type ManifestEntry = [slug: string, VillagerManifest["villagers"][string]];

const MetaSchema = Schema.Struct({
  downloadedAt: Schema.String,
  manifest: Schema.String,
  villagers: Schema.Finite,
});
type Meta = typeof MetaSchema.Type;

// subject is Nookipedia's status or API error code, the missing page, or the
// villager whose face didn't match.
class VillagerDataError extends Schema.TaggedError<VillagerDataError>()(
  "VillagerDataError",
  {
    reason: Schema.Literals([
      "unreachable",
      "timeout",
      "unexpected",
      "refused",
      "no-page",
      "face-mismatch",
    ]),
    subject: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "unreachable":
        return "Couldn't reach Nookipedia.";
      case "timeout":
        return "Nookipedia took too long to answer.";
      case "unexpected":
        return "Nookipedia answered unexpectedly.";
      case "refused":
        return `Nookipedia answered with an error (${this.subject}).`;
      case "no-page":
        return `Nookipedia has no page ${this.subject}.`;
      case "face-mismatch":
        return `${this.subject}'s face didn't match what Nookipedia lists.`;
    }
  }
}

export class VillagerData extends Context.Service<
  VillagerData,
  {
    readonly status: Effect.Effect<VillagerDataStatus>;
    readonly start: Effect.Effect<VillagerDataStatus>;
    readonly cancel: Effect.Effect<VillagerDataStatus>;
    readonly remove: Effect.Effect<VillagerDataStatus>;
    readonly face: (slug: string) => Effect.Effect<string | null>;
    readonly profiles: Effect.Effect<VillagerProfiles | null>;
  }
>()("sm/host/VillagerData") {}

interface Options {
  readonly dir: () => string;
}

interface Stored {
  profiles: VillagerProfiles;
  faces: Set<string>;
}

// Uninterruptible so a stop never leaves a file half written or races the
// folder's removal.
const disk = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.uninterruptible(Effect.orDie(work));

const make = ({ dir }: Options) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries: ManifestEntry[] = Object.entries(villagerManifest.villagers);
    const slugs = entries.map(([slug]) => slug);
    const total = entries.length;
    const readyDir = () => path.join(dir(), "ready");
    const partialDir = () => path.join(dir(), "partial");

    const writeWhole = (file: string, data: Uint8Array | string) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        const temp = `${file}.tmp.${(yield* Random.nextInt).toString(36)}`;
        yield* typeof data === "string"
          ? fs.writeFileString(temp, data)
          : fs.writeFile(temp, data);
        yield* fs
          .rename(temp, file)
          .pipe(Effect.tapError(() => Effect.ignore(fs.remove(temp))));
      });
    const writeJson = (file: string, value: unknown) =>
      writeWhole(file, `${JSON.stringify(value, null, 2)}\n`);

    // Null when missing. One that doesn't read or decode fails.
    const readJson = <S extends ContractSchema>(file: string, schema: S) =>
      fs.readFileString(file).pipe(
        Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))),
        Effect.catchTags({
          PlatformError: (error) =>
            isAbsent(error) ? Effect.succeed(null) : Effect.fail(error),
        }),
      );
    // A damaged file (cut short, or an older shape) is fetched again rather
    // than left to block the data behind it.
    const readIfValid = <S extends ContractSchema>(file: string, schema: S) =>
      readJson(file, schema).pipe(
        Effect.orElseSucceed((): S["Type"] | null => null),
      );

    const readStored = (folder: string) =>
      Effect.gen(function* () {
        const files = yield* fs.readDirectory(path.join(folder, "faces")).pipe(
          Effect.map((names): string[] | null => names),
          Effect.catchIf(isAbsent, () => Effect.succeed(null)),
        );
        if (files === null) return null;
        const profiles =
          (yield* readIfValid(
            path.join(folder, "profiles.json"),
            VillagerProfilesSchema,
          )) ?? {};
        const faces = new Set(
          files
            .filter((file) => file.endsWith(".png"))
            .map((file) => file.slice(0, -".png".length)),
        );
        return { profiles, faces } satisfies Stored;
      });

    // Closing the layer leaves partial/ for the next launch to resume.
    const download = yield* FiberHandle.make<void, never>();
    const done = yield* Ref.make(0);
    // So a remove from one client can't delete the folder a start from another
    // just made.
    const serial = yield* Semaphore.make(1);
    // A partial/ left by a download this process never ran has no reason on
    // record.
    const lastFailure = yield* Ref.make<string | null>(null);

    const countDone = (stored: Stored) =>
      slugs.filter(
        (slug) =>
          Object.hasOwn(stored.profiles, slug) && stored.faces.has(slug),
      ).length;

    const status = Effect.gen(function* () {
      if (Option.isSome(yield* FiberHandle.get(download))) {
        return {
          kind: "downloading",
          done: yield* Ref.get(done),
          villagers: total,
        } satisfies VillagerDataStatus;
      }
      const meta = yield* readIfValid(
        path.join(readyDir(), "meta.json"),
        MetaSchema,
      );
      if (meta !== null) {
        return {
          kind: "ready",
          downloadedAt: meta.downloadedAt,
          villagers: meta.villagers,
        } satisfies VillagerDataStatus;
      }
      const stored = yield* disk(readStored(partialDir()));
      if (stored !== null) {
        return {
          kind: "failed",
          done: countDone(stored),
          villagers: total,
          message:
            (yield* Ref.get(lastFailure)) ?? "The download was interrupted.",
        } satisfies VillagerDataStatus;
      }
      return { kind: "absent", villagers: total } satisfies VillagerDataStatus;
    }).pipe(Effect.withSpan("VillagerData.status"));

    // The body is read under the same failure handling, as it can stall or come
    // back as something else.
    const get = <T>(url: string, read: (response: Response) => Promise<T>) =>
      Effect.tryPromise({
        try: async (signal) => {
          const response = await fetch(url, {
            headers: { "User-Agent": WIKI_USER_AGENT },
            signal: AbortSignal.any([
              signal,
              AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            ]),
          });
          if (!response.ok) {
            throw new VillagerDataError({
              reason: "refused",
              subject: String(response.status),
            });
          }
          return await read(response);
        },
        catch: (error) => {
          if (error instanceof VillagerDataError) return error;
          if ((error as Error).name === "TimeoutError") {
            return new VillagerDataError({ reason: "timeout", cause: error });
          }
          if (error instanceof SyntaxError) {
            return new VillagerDataError({
              reason: "unexpected",
              cause: error,
            });
          }
          return new VillagerDataError({ reason: "unreachable", cause: error });
        },
      });

    const fetchProfiles = Effect.fnUntraced(function* (
      batch: readonly ManifestEntry[],
    ) {
      const titles = [...new Set(batch.map(([, entry]) => entry.page))];
      const pages = new Map<
        string,
        { wikitext: string; categories: string[] }
      >();
      const pageOf = (title: string) =>
        pages.get(title) ?? { wikitext: "", categories: [] };
      const asked = new Map<string, string>();
      let cont: Record<string, string> = {};
      for (;;) {
        const params = new URLSearchParams({
          action: "query",
          format: "json",
          formatversion: "2",
          prop: "revisions|categories",
          rvprop: "content",
          rvslots: "main",
          // The lead section holds the infobox.
          rvsection: "0",
          clcategories: CHARACTER_CATEGORIES.join("|"),
          cllimit: "max",
          redirects: "1",
          titles: titles.join("|"),
          ...cont,
        });
        // One request at a time, to go easy on the wiki.
        const data = yield* get(`${WIKI_API}?${params}`, (r) => r.json());
        // The API reports its own errors (lag, rate limits) with a 200.
        if (data.error !== undefined) {
          return yield* new VillagerDataError({
            reason: "refused",
            subject: String(data.error.code),
          });
        }
        for (const { from, to } of [
          ...(data.query?.normalized ?? []),
          ...(data.query?.redirects ?? []),
        ]) {
          asked.set(to, asked.get(from) ?? from);
        }
        for (const page of data.query?.pages ?? []) {
          const title = asked.get(page.title) ?? page.title;
          // Stop rather than store an empty profile no resume would fetch
          // again.
          if (page.missing === true) {
            return yield* new VillagerDataError({
              reason: "no-page",
              subject: title,
            });
          }
          const entry = pageOf(title);
          entry.wikitext ||= page.revisions?.[0]?.slots?.main?.content ?? "";
          for (const category of page.categories ?? []) {
            entry.categories.push(category.title);
          }
          pages.set(title, entry);
        }
        if (data.continue === undefined) break;
        cont = data.continue;
      }
      const profiles: Record<string, VillagerProfile> = {};
      for (const [slug, { page: title }] of batch) {
        profiles[slug] = villagerProfile(slug, { title, ...pageOf(title) });
      }
      return profiles;
    });

    const fetchFace = Effect.fnUntraced(function* (
      [slug, { icon }]: ManifestEntry,
      folder: string,
      name: string,
    ) {
      const { image, bytes, sha1 } = icon;
      const body = Buffer.from(yield* get(image, (r) => r.arrayBuffer()));
      if (body.length !== bytes || sha1Of(body) !== sha1) {
        return yield* new VillagerDataError({
          reason: "face-mismatch",
          subject: name,
        });
      }
      yield* disk(writeWhole(path.join(folder, "faces", `${slug}.png`), body));
    });

    const fill = Effect.fnUntraced(function* () {
      const folder = partialDir();
      const stored = yield* disk(
        Effect.gen(function* () {
          yield* fs.makeDirectory(path.join(folder, "faces"), {
            recursive: true,
          });
          const found: Stored = (yield* readStored(folder)) ?? {
            profiles: {},
            faces: new Set(),
          };
          // An app update in between may have moved the manifest.
          yield* Effect.forEach(
            [...found.faces],
            (slug) =>
              Effect.gen(function* () {
                const face = path.join(folder, "faces", `${slug}.png`);
                // hasOwn, not a lookup: the slugs here are file names.
                const entry = Object.hasOwn(villagerManifest.villagers, slug)
                  ? villagerManifest.villagers[slug]
                  : undefined;
                const held =
                  entry !== undefined &&
                  sha1Of(yield* fs.readFile(face)) === entry.icon.sha1;
                if (!held) {
                  found.faces.delete(slug);
                  yield* fs.remove(face, { force: true });
                }
              }),
            { concurrency: "unbounded", discard: true },
          );
          return found;
        }),
      );
      const { profiles, faces } = stored;
      const tally = Effect.suspend(() => Ref.set(done, countDone(stored)));
      yield* tally;

      for (let i = 0; i < entries.length; i += BATCH) {
        const batch = entries.slice(i, i + BATCH);
        const unknown = batch.filter(
          ([slug]) => !Object.hasOwn(profiles, slug),
        );
        if (unknown.length > 0) {
          Object.assign(profiles, yield* fetchProfiles(unknown));
          // Saved before its faces start.
          yield* disk(writeJson(path.join(folder, "profiles.json"), profiles));
          yield* tally;
        }
        yield* Effect.forEach(
          batch.filter(([slug]) => !faces.has(slug)),
          (entry) =>
            fetchFace(entry, folder, profiles[entry[0]]?.name ?? entry[0]).pipe(
              Effect.andThen(
                Effect.suspend(() => {
                  faces.add(entry[0]);
                  return tally;
                }),
              ),
            ),
          { concurrency: CONCURRENCY, discard: true },
        );
      }

      const meta: Meta = {
        downloadedAt: new Date(yield* Clock.currentTimeMillis).toISOString(),
        manifest: villagerManifest.source.retrieved,
        villagers: total,
      };
      yield* disk(
        Effect.gen(function* () {
          yield* writeJson(path.join(folder, "meta.json"), meta);
          yield* fs.remove(readyDir(), { recursive: true, force: true });
          yield* fs.rename(folder, readyDir());
        }),
      );
    });

    const stop = Effect.gen(function* () {
      if (Option.isNone(yield* FiberHandle.get(download))) return;
      yield* FiberHandle.clear(download);
      yield* disk(fs.remove(partialDir(), { recursive: true, force: true }));
    });

    const start = Effect.gen(function* () {
      if (Option.isNone(yield* FiberHandle.get(download))) {
        const current = yield* status;
        if (current.kind === "ready") return current;
        yield* Ref.set(lastFailure, null);
        yield* Ref.set(done, 0);
        yield* FiberHandle.run(
          download,
          fill().pipe(
            Effect.catch((error) => Ref.set(lastFailure, error.message)),
            Effect.catchDefect((defect) =>
              Ref.set(
                lastFailure,
                `Couldn't save the villager data: ${messageOf(defect)}`,
              ),
            ),
          ),
        );
      }
      return yield* status;
    }).pipe(serial.withPermits(1), Effect.withSpan("VillagerData.start"));

    const cancel = Effect.gen(function* () {
      yield* stop;
      return yield* status;
    }).pipe(serial.withPermits(1), Effect.withSpan("VillagerData.cancel"));

    const remove = Effect.gen(function* () {
      yield* stop;
      yield* disk(fs.remove(dir(), { recursive: true, force: true }));
      yield* Ref.set(lastFailure, null);
      return yield* status;
    }).pipe(serial.withPermits(1), Effect.withSpan("VillagerData.remove"));

    const face = Effect.fn("VillagerData.face")(function* (slug: string) {
      if (!Object.hasOwn(villagerManifest.villagers, slug)) return null;
      return yield* disk(
        fs.readFile(path.join(readyDir(), "faces", `${slug}.png`)).pipe(
          Effect.map((bytes): string | null =>
            Buffer.from(bytes).toString("base64"),
          ),
          Effect.catchIf(isAbsent, () => Effect.succeed(null)),
        ),
      );
    });

    return VillagerData.of({
      status,
      start,
      cancel,
      remove,
      face,
      profiles: Effect.suspend(() =>
        disk(
          readJson(
            path.join(readyDir(), "profiles.json"),
            VillagerProfilesSchema,
          ),
        ),
      ).pipe(Effect.withSpan("VillagerData.profiles")),
    });
  });

export const layer = (options: Options) =>
  Layer.effect(VillagerData, make(options));

export const deviceLayer = layer({
  dir: () => `${dataDir()}/villagers`,
});

function sha1Of(bytes: Uint8Array): string {
  return createHash("sha1").update(bytes).digest("hex");
}
