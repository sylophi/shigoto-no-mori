import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { canonicalPath, expandHomeAt } from "./canonicalPath.ts";
import { type Flavor, flavorNames } from "./flavor.ts";
import { rescueStrandedMove } from "./dataDirMoveJournal.ts";
import { isAbsent, isNotFound } from "./platformErrors.ts";
import { byFamily } from "./platform.ts";

// `problem` says why the target was refused, empty when it wasn't.
export type PointerFile = {
  readonly file: string;
  readonly target: string;
  readonly problem: string;
};

export type StateProbe = "present" | "absent" | "unreadable";

// "legacy" is a pre-2.0 default adopted in place.
export type DataDirSource = "env" | "pointer" | "legacy" | "default";

class RetiredRootVariable extends Schema.TaggedError<RetiredRootVariable>()(
  "RetiredRootVariable",
  {},
) {
  override get message(): string {
    return "SHIGOMORI_ROOT is no longer read. Set SHIGOMORI_DATA_DIR instead.";
  }
}

const STATE_FILES = [
  "store.db",
  "registry.json",
  "state.json",
  "config.json",
] as const;

export class Paths extends Context.Service<
  Paths,
  {
    readonly home: string;
    readonly flavor: Flavor;
    readonly expandHome: (target: string) => string;
    readonly dataDir: string;
    readonly dataDirSource: DataDirSource;
    // A managed root on a project's own drive is named after it.
    readonly dataDirName: string;
    readonly binaryName: string;
    readonly store: string;
    readonly configHome: string;
    readonly dataHome: string;
    readonly stateHome: string;
    readonly appData: string;
    // Outside the data dir, since nothing inside it can say where it is. The
    // pre-2.0 name is read only when this one is absent, and never written.
    readonly pointerFile: string;
    readonly legacyPointerFile: string | null;
    readonly defaultDataDir: string;
    // None when SHIGOMORI_DATA_DIR made it moot.
    readonly pointer: Option.Option<PointerFile>;
    // Differs from `dataDir` once a move commits after this process found it.
    readonly current: Effect.Effect<string>;
    readonly holdsState: (dir: string) => Effect.Effect<StateProbe>;
  }
>()("sm/engine/Paths") {}

const env = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Config.map(Option.filter((value) => value !== "")),
    Config.map(Option.map(canonicalPath)),
  );

const make = Effect.fn("Paths.make")(function* (flavor: Flavor) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = flavorNames(flavor);
  const home = canonicalPath(
    yield* Config.String(
      byFamily({ posix: "HOME", windows: "USERPROFILE" }),
    ).pipe(Config.withDefault(".")),
  );
  const expandHome = (target: string) => expandHomeAt(home, target);

  // Empty, missing or already holding sm's state, so a pointer at ~/Documents
  // falls back to the default instead of adopting unrelated files.
  const looksLikeDataDir = (target: string) =>
    fs.readDirectory(target).pipe(
      Effect.map(
        (entries) =>
          entries.length === 0 ||
          entries.some((entry) => STATE_FILES.some((file) => file === entry)),
      ),
      Effect.catchIf(isNotFound, () => Effect.succeed(true)),
      Effect.orElseSucceed(() => false),
    );

  const configHome = Option.getOrElse(yield* env("XDG_CONFIG_HOME"), () =>
    path.join(home, ".config"),
  );
  const dataHome = Option.getOrElse(yield* env("XDG_DATA_HOME"), () =>
    path.join(home, ".local", "share"),
  );
  const stateHome = Option.getOrElse(yield* env("XDG_STATE_HOME"), () =>
    path.join(home, ".local", "state"),
  );
  const appData = Option.getOrElse(yield* env("APPDATA"), () =>
    path.join(home, "AppData", "Roaming"),
  );
  const pointerFile = path.join(configHome, names.configDir, names.pointer);
  const legacyPointerFile =
    names.legacyPointer === null
      ? null
      : path.join(configHome, names.configDir, names.legacyPointer);
  const defaultDataDir = path.join(home, names.dataDir);

  const readPointer = Effect.gen(function* () {
    for (const file of [pointerFile, legacyPointerFile]) {
      if (file === null) continue;
      const raw = yield* fs.readFileString(file).pipe(Effect.option);
      if (Option.isNone(raw)) continue;
      const target = expandHome(raw.value.trim());
      const problem =
        target === ""
          ? "it is empty"
          : !path.isAbsolute(target)
            ? "it isn't an absolute path"
            : !(yield* looksLikeDataDir(target))
              ? "it holds files that aren't sm's"
              : "";
      return Option.some<PointerFile>({ file, target, problem });
    }
    return Option.none<PointerFile>();
  });

  const holdsState = Effect.fn(function* (dir: string) {
    let unreadable = false;
    for (const file of STATE_FILES) {
      const exists = yield* fs.exists(path.join(dir, file)).pipe(
        Effect.catchIf(isAbsent, () => Effect.succeed(false)),
        Effect.orElseSucceed(() => {
          unreadable = true;
          return false;
        }),
      );
      if (exists) return "present" as const;
    }
    return unreadable ? ("unreadable" as const) : ("absent" as const);
  });

  const resolve = Effect.gen(function* () {
    const override = yield* env("SHIGOMORI_DATA_DIR");
    if (Option.isSome(override)) {
      return {
        dataDir: path.resolve(expandHome(override.value)),
        source: "env" as const,
        pointer: Option.none<PointerFile>(),
      };
    }
    if (Option.isSome(yield* env("SHIGOMORI_ROOT"))) {
      return yield* new RetiredRootVariable();
    }
    const pointer = yield* readPointer;
    if (Option.isSome(pointer) && pointer.value.problem === "") {
      return {
        dataDir: pointer.value.target,
        source: "pointer" as const,
        pointer,
      };
    }
    const current = defaultDataDir;
    const legacy =
      names.legacyDataDir === null
        ? null
        : path.join(home, names.legacyDataDir);
    // So an upgrade never runs against an empty data dir beside a full pre-2.0
    // one.
    if (
      legacy !== null &&
      (yield* holdsState(current)) !== "present" &&
      (yield* holdsState(legacy)) !== "absent"
    ) {
      return { dataDir: legacy, source: "legacy" as const, pointer };
    }
    return { dataDir: current, source: "default" as const, pointer };
  });

  // A later read sees the environment as this process found it.
  const provider = yield* ConfigProvider.ConfigProvider;

  // A move a crash cut before its pointer moved is committed first, before
  // any process can make a fresh store at the folder that left.
  const locate = Effect.gen(function* () {
    const found = yield* resolve;
    if (
      found.source === "env" ||
      (yield* fs.exists(found.dataDir).pipe(Effect.orElseSucceed(() => true)))
    ) {
      return found;
    }
    yield* rescueStrandedMove({
      named: found.dataDir,
      pointerFile,
      legacyPointerFile,
      defaultDataDir,
    });
    // Another process may have made the same rescue first.
    return yield* resolve;
  });
  const resolved = yield* locate;

  return Paths.of({
    home,
    flavor,
    expandHome,
    dataDir: resolved.dataDir,
    dataDirSource: resolved.source,
    dataDirName: names.dataDir,
    binaryName: names.binaryName,
    store: path.join(resolved.dataDir, "store.db"),
    configHome,
    dataHome,
    stateHome,
    appData,
    pointerFile,
    legacyPointerFile,
    defaultDataDir,
    pointer: resolved.pointer,
    // Its one failure, a retired variable, would have stopped the start. A
    // rescue that can't commit leaves the folder that left, which is gone.
    current: Effect.map(locate, ({ dataDir }) => dataDir).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, provider),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.orElseSucceed(() => resolved.dataDir),
    ),
    holdsState,
  });
});

export const layer = (flavor: Flavor) => Layer.effect(Paths, make(flavor));
