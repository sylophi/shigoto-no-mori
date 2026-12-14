import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Git from "./Git.ts";
import { splitZ } from "./gitParse.ts";
import {
  ICON_CANDIDATES,
  ICON_SOURCE_FILES,
  iconHref,
  joinRelative,
  mimeOf,
  packageRoots,
} from "./iconScan.ts";

export type IconRef = { readonly path: string; readonly mime: string };

const MISS_TTL_MS = 24 * 60 * 60 * 1000;

export class Icons extends Context.Service<
  Icons,
  {
    // A cached answer stands while its file is there.
    readonly of: (
      projectPath: string,
      options?: { readonly rescanMisses?: boolean },
    ) => Effect.Effect<Option.Option<IconRef>>;
    readonly bytes: (
      projectPath: string,
      options?: { readonly rescanMisses?: boolean },
    ) => Effect.Effect<
      Option.Option<{ readonly mime: string; readonly base64: string }>
    >;
    // In its caller's transaction when it has one.
    readonly forget: (projectPath: string) => Effect.Effect<void>;
  }
>()("sm/engine/Icons") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* Git.Git;

  const isFile = (file: string) =>
    fs.stat(file).pipe(
      Effect.flatMap((info) =>
        info.type === "File"
          ? fs.access(file, { readable: true }).pipe(Effect.as(true))
          : Effect.succeed(false),
      ),
      Effect.orElseSucceed(() => false),
    );

  // None when git can't say, which falls back to the folder as it is.
  const visibleFiles = (projectPath: string) =>
    git
      .run(
        projectPath,
        ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        // A monorepo's listing runs past the usual cap.
        { maxOutputBytes: 256 * 1024 * 1024 },
      )
      .pipe(
        Effect.map((stdout) => {
          const files = splitZ(stdout);
          return files.length === 0
            ? Option.none()
            : Option.some(new Set(files));
        }),
        Effect.orElseSucceed(() => Option.none<Set<string>>()),
      );

  const hrefOnDisk = Effect.fn(function* (
    projectPath: string,
    root: string,
    href: string,
    files: Option.Option<ReadonlySet<string>>,
  ) {
    const clean = href.replace(/^\//, "");
    for (const relative of [
      joinRelative(root, "public", clean),
      joinRelative(root, clean),
    ]) {
      const inside = Option.match(files, {
        onNone: () => relative !== ".." && !relative.startsWith("../"),
        onSome: (listed) => listed.has(relative),
      });
      const absolute = path.join(projectPath, relative);
      if (inside && (yield* isFile(absolute))) return Option.some(absolute);
    }
    return Option.none<string>();
  });

  // A file git lists must be on disk to win.
  const scanRoot = Effect.fn(function* (
    projectPath: string,
    root: string,
    files: Option.Option<ReadonlySet<string>>,
  ) {
    const listed = (relative: string) =>
      Option.match(files, {
        onNone: () => true,
        onSome: (set) => set.has(relative),
      });
    for (const candidate of ICON_CANDIDATES) {
      const relative = joinRelative(root, candidate);
      if (!listed(relative)) continue;
      const absolute = path.join(projectPath, relative);
      if (yield* isFile(absolute)) return Option.some(absolute);
    }
    for (const sourceFile of ICON_SOURCE_FILES) {
      const relative = joinRelative(root, sourceFile);
      if (!listed(relative)) continue;
      const source = yield* fs
        .readFileString(path.join(projectPath, relative))
        .pipe(Effect.option);
      const href = Option.flatMap(source, (text) =>
        Option.fromUndefinedOr(iconHref(text)),
      );
      if (Option.isNone(href)) continue;
      const found = yield* hrefOnDisk(projectPath, root, href.value, files);
      if (Option.isSome(found)) return found;
    }
    return Option.none<string>();
  });

  // Check root icon candidates via pathspec before enumerating the full repo:
  // the repo root always wins over sub-packages, so a root hit skips a full
  // monorepo ls-files scan.
  const scanRootCandidates = Effect.fn(function* (projectPath: string) {
    const matched = yield* git
      .run(projectPath, [
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        ...ICON_CANDIDATES,
      ])
      .pipe(
        Effect.map((stdout) => new Set(splitZ(stdout))),
        Effect.option,
      );
    if (Option.isNone(matched) || matched.value.size === 0) {
      return Option.none<string>();
    }
    for (const candidate of ICON_CANDIDATES) {
      if (!matched.value.has(candidate)) continue;
      const absolute = path.join(projectPath, candidate);
      if (yield* isFile(absolute)) return Option.some(absolute);
    }
    return Option.none<string>();
  });

  const scan = Effect.fn(function* (projectPath: string) {
    const rootHit = yield* scanRootCandidates(projectPath);
    if (Option.isSome(rootHit)) return rootHit;
    const files = yield* visibleFiles(projectPath);
    const roots = Option.match(files, {
      onNone: () => [""],
      onSome: (set) => packageRoots([...set]),
    });
    for (const root of roots) {
      const found = yield* scanRoot(projectPath, root, files);
      if (Option.isSome(found)) return found;
    }
    return Option.none<string>();
  });

  // Best effort, like the lookup: a cache that can't be written costs
  // the next listing a scan.
  const remember = (projectPath: string, source: Option.Option<string>) =>
    Effect.gen(function* () {
      yield* sql`INSERT OR REPLACE INTO icon_cache ${sql.insert({
        project_path: projectPath,
        source_path: Option.getOrNull(source),
        updated_at: yield* Clock.currentTimeMillis,
      })}`;
    }).pipe(Effect.ignore);

  const of = Effect.fn("Icons.of")(function* (
    projectPath: string,
    options?: { readonly rescanMisses?: boolean },
  ) {
    const [cached] = yield* sql<{
      source_path: string | null;
      updated_at: number;
    }>`SELECT source_path, updated_at FROM icon_cache
      WHERE project_path = ${projectPath}`.pipe(Effect.orElseSucceed(() => []));
    const now = yield* Clock.currentTimeMillis;
    if (cached?.source_path === null) {
      if (!options?.rescanMisses && now - cached.updated_at < MISS_TTL_MS) {
        return Option.none<IconRef>();
      }
    } else if (cached !== undefined && (yield* isFile(cached.source_path))) {
      return Option.some({
        path: cached.source_path,
        mime: mimeOf(cached.source_path),
      });
    }
    const found = yield* scan(projectPath);
    yield* remember(projectPath, found);
    return Option.map(found, (source) => ({
      path: source,
      mime: mimeOf(source),
    }));
  });

  const bytes = Effect.fn("Icons.bytes")(function* (
    projectPath: string,
    options?: { readonly rescanMisses?: boolean },
  ) {
    const icon = yield* of(projectPath, options);
    if (Option.isNone(icon)) return Option.none();
    const data = yield* fs.readFile(icon.value.path).pipe(Effect.option);
    return Option.map(data, (content) => ({
      mime: icon.value.mime,
      base64: Base64.encode(content),
    }));
  });

  const forget = Effect.fn("Icons.forget")(function* (projectPath: string) {
    yield* sql`DELETE FROM icon_cache WHERE project_path = ${projectPath}`;
  }, Effect.orDie);

  return Icons.of({ of, bytes, forget });
});

export const layer = Layer.effect(Icons, make);
