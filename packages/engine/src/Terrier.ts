import type { TerrierReadiness } from "@shigomori/contracts/schemas/terrier";
import { lastSegment } from "@shigomori/contracts/projectPaths";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Config from "./Config.ts";
import * as Paths from "./Paths.ts";
import { byHostKind } from "./platform.ts";
import { exec, stderrOf } from "./processes.ts";
import { keptAnswers } from "./keptAnswers.ts";
import { terrierProjectId } from "./terrierId.ts";

// Only `terrier ls --json` is read, and `terrier add` and `terrier rm` by path
// written, so terrier's version doesn't matter, only that output's shape.

type TerrierTrouble = {
  readonly summary: string;
  readonly advice: string;
};

export type TerrierListing = {
  readonly paths: ReadonlyArray<string>;
  readonly trouble: Option.Option<TerrierTrouble>;
};

// The id is minted from the path, so every process agrees on it without storing
// it.
export type TerrierProject = {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly source: "terrier";
};

export class TerrierRefused extends Schema.TaggedError<TerrierRefused>()(
  "TerrierRefused",
  {
    verb: Schema.Literals(["add", "rm"]),
    reason: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `terrier ${this.verb} failed: ${this.reason}`;
  }
}

export class Terrier extends Context.Service<
  Terrier,
  {
    readonly listing: Effect.Effect<TerrierListing>;
    readonly readiness: Effect.Effect<TerrierReadiness>;
    // Already registered is a success in terrier.
    readonly add: (path: string) => Effect.Effect<void, TerrierRefused>;
    readonly remove: (path: string) => Effect.Effect<void, TerrierRefused>;
    readonly invalidate: Effect.Effect<void>;
  }
>()("sm/engine/Terrier") {}

// A missing `projects` or a row without `path` is an error, so a terrier whose
// output changed shape says so instead of quietly listing nothing.
const decodeListing = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      projects: Schema.Array(Schema.Struct({ path: Schema.String })),
    }),
  ),
);

const baseName = (path: string) => lastSegment(path) || "/";

// Code-unit order, as Go compares strings.
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const trouble = (summary: string, advice: string): TerrierListing => ({
  paths: [],
  trouble: Option.some({ summary, advice }),
});

// By name then path. The manual order goes over the merged list afterwards.
export function terrierProjects(
  registeredPaths: ReadonlySet<string>,
  paths: ReadonlyArray<string>,
): ReadonlyArray<TerrierProject> {
  const known = new Set(registeredPaths);
  const extras: TerrierProject[] = [];
  for (const path of paths) {
    if (path === "" || known.has(path)) continue;
    known.add(path);
    extras.push({
      id: terrierProjectId(path),
      name: baseName(path),
      path,
      source: "terrier",
    });
  }
  return extras.toSorted(
    (a, b) => compare(a.name, b.name) || compare(a.path, b.path),
  );
}

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const config = yield* Config.Config;
  const { expandHome, binaryName } = yield* Paths.Paths;
  const { isAbsolute } = yield* Path.Path;

  // The listing runs before every command, so a wedged terrier is ended.
  const probe = exec("terrier", ["ls", "--json"], {
    timeout: "10 seconds",
  }).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.flatMap(({ stdout }) => decodeListing(stdout)),
    Effect.map(({ projects }) => ({
      kind: "listed" as const,
      paths: projects.map(({ path }) => path),
    })),
    Effect.catchTags({
      SchemaError: (error) =>
        Effect.succeed({
          kind: "unreadable" as const,
          reason: error.message.replace(/\s*\n\s*/g, " "),
        }),
      CommandError: (error) =>
        Effect.succeed(
          error.reason === "not-found"
            ? { kind: "missing" as const }
            : { kind: "unreadable" as const, reason: error.message },
        ),
    }),
  );

  const listingOf = (listed: Effect.Success<typeof probe>): TerrierListing => {
    if (listed.kind === "missing") {
      return trouble(
        "on in Settings but `terrier` isn't on PATH, so no terrier projects are listed",
        byHostKind({
          app: "Install terrier, or turn the toggle off in the app's Settings.",
          headless: `Install terrier, or turn it off (\`${binaryName} config set terrier false\`).`,
        }),
      );
    }
    if (listed.kind === "unreadable") {
      return trouble(
        `\`terrier ls --json\` failed (${listed.reason}), so no terrier projects are listed`,
        `Run \`terrier ls --json\` by hand to see what it says, and update ${binaryName} if its output changed.`,
      );
    }
    // Never resolved against the working directory, which differs between the
    // app and a shell.
    const paths = listed.paths.flatMap((path) => {
      const expanded = expandHome(path);
      return isAbsolute(expanded) ? [expanded] : [];
    });
    return { paths, trouble: Option.none() };
  };

  // Kept briefly, so a listing's several asks share one spawn and a long-lived
  // host still sees terrier change. Invalidating it also drops a probe under
  // way, which may have started before terrier was installed or its toggle
  // flipped.
  const cache = yield* keptAnswers((_: void) => probe, "10 seconds");
  const answered = cache.get(undefined);
  const invalidate = cache.invalidate(undefined);

  const write = (verb: "add" | "rm", path: string) =>
    exec("terrier", [verb, "--", path], { timeout: "10 seconds" }).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.catchTags({
        CommandError: (cause) =>
          Effect.fail(
            new TerrierRefused({
              verb,
              reason: stderrOf(cause).replace(/^Error: /, "") || cause.message,
              cause,
            }),
          ),
      }),
      Effect.ensuring(invalidate),
    );
  return Terrier.of({
    listing: Effect.gen(function* () {
      if (!(yield* config.device("terrier"))) {
        return { paths: [], trouble: Option.none() };
      }
      return listingOf(yield* answered);
    }).pipe(Effect.orDie, Effect.withSpan("Terrier.listing")),
    readiness: Effect.map(answered, (listed) => ({
      installed: listed.kind !== "missing",
      readable: listed.kind === "listed",
    })).pipe(Effect.orDie, Effect.withSpan("Terrier.readiness")),
    add: Effect.fn("Terrier.add")(function* (path: string) {
      yield* write("add", path);
    }),
    remove: Effect.fn("Terrier.remove")(function* (path: string) {
      yield* write("rm", path);
    }),
    invalidate,
  });
});

export const layer = Layer.effect(Terrier, make);
