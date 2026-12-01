import type { LauncherEntry } from "@shigomori/contracts/schemas/launchers";
import { findExecutable } from "./executables.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import catalog from "./data/launcher-catalog.json" with { type: "json" };
import * as EngineConfig from "./Config.ts";
import { thisDesktop } from "./open/desktop.ts";
import * as Paths from "./Paths.ts";
import * as Usage from "./Usage.ts";

// programs are looked up on PATH on Windows (FILE_MANAGER for the desktop's
// own). A deep link opens the folder through {path}. inTerminal runs in the
// user's terminal, found by its first word on PATH. editor marks the tools
// the editor setting can name, which open a file.
export type CatalogApp = {
  readonly id: string;
  readonly label: string;
  readonly bundleNames?: ReadonlyArray<string>;
  readonly programs?: ReadonlyArray<string>;
  readonly cli?: string;
  readonly deepLink?: string;
  readonly openArgs?: ReadonlyArray<string>;
  readonly inTerminal?: string;
  readonly editor?: boolean;
};

export type CatalogEntry = {
  readonly kind: "detected";
  readonly id: string;
  readonly label: string;
  readonly available: boolean;
  readonly editor?: true;
};

// A detected app is installed by being listed.
export type RowEntry = LauncherEntry;

export type Launchable =
  | (RowEntry & {
      readonly kind: "detected";
      readonly app: CatalogApp;
      // FILE_MANAGER for the desktop's.
      readonly target: string | undefined;
      readonly cliOnPath: boolean;
    })
  | (RowEntry & { readonly kind: "custom"; readonly command: string });

export type LauncherRow = {
  // By uses in the last two weeks, then by label. Hidden ones left out.
  readonly entries: ReadonlyArray<RowEntry>;
  readonly hiddenCount: number;
  readonly usage: Readonly<Record<string, Usage.UseStat>>;
};

export class Launchers extends Context.Service<
  Launchers,
  {
    readonly catalog: Effect.Effect<ReadonlyArray<CatalogEntry>>;
    readonly row: (project: {
      readonly id: string;
      readonly path: string;
    }) => Effect.Effect<LauncherRow>;
    // Hidden ones included, in the row's order of assembly: installed apps,
    // the device's custom commands, then the project's.
    readonly launchable: (project: {
      readonly id: string;
      readonly path: string;
    }) => Effect.Effect<ReadonlyArray<Launchable>>;
    readonly installed: (id: string) => Effect.Effect<CatalogApp | undefined>;
  }
>()("sm/engine/Launchers") {}

const text = (value: unknown) =>
  value === undefined || value === null || typeof value === "string";

// A document holding a field of the wrong type reads as the defaults.
export const decodedLaunchers = (
  doc: Readonly<Record<string, unknown>> | null,
): {
  readonly custom: ReadonlyArray<{
    readonly id?: string | null;
    readonly label?: string | null;
    readonly command?: string | null;
  }>;
  readonly hidden: ReadonlyArray<string>;
} => {
  const none = { custom: [], hidden: [] };
  const { launchers = null, hiddenLaunchers = null } = doc ?? {};
  if (launchers !== null && !Array.isArray(launchers)) return none;
  if (hiddenLaunchers !== null && !Array.isArray(hiddenLaunchers)) return none;
  const entries = (launchers ?? []) as ReadonlyArray<unknown>;
  const hidden = (hiddenLaunchers ?? []) as ReadonlyArray<unknown>;
  const wellTyped =
    entries.every(
      (entry) =>
        entry === null ||
        (Predicate.isObject(entry) &&
          ["id", "label", "command"].every((field) => text(entry[field]))),
    ) && hidden.every((id) => typeof id === "string");
  if (!wellTyped) return none;
  return {
    custom: entries.map(
      (entry) =>
        (entry ?? {}) as {
          id?: string | null;
          label?: string | null;
          command?: string | null;
        },
    ),
    hidden: hidden as ReadonlyArray<string>,
  };
};

const launchersOf = (
  doc: Readonly<Record<string, unknown>> | null,
): {
  readonly custom: ReadonlyArray<RowEntry>;
  readonly hidden: ReadonlyArray<string>;
} => {
  const { custom, hidden } = decodedLaunchers(doc);
  return {
    custom: custom.map(({ id, label }) => ({
      kind: "custom" as const,
      id: `custom:${id ?? ""}`,
      label: label ?? "",
    })),
    hidden,
  };
};

// Always there where the OS has one.
export const FILE_MANAGER = "__file_manager__";

const catalogApps: ReadonlyArray<CatalogApp> = catalog;

// Code-unit order, as Go compares strings.
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { home } = yield* Paths.Paths;
  const settings = yield* EngineConfig.Config;
  const usage = yield* Usage.Usage;
  const { placesOf, lookIn, fileManager } = thisDesktop().launchers;
  // The provider the engine was built with, not the caller's: a fiber
  // with none set reads a copy of the environment taken once.
  const configProvider = yield* ConfigProvider.ConfigProvider;

  const exists = (file: string) =>
    fs.exists(file).pipe(Effect.orElseSucceed(() => false));

  // Where `name` is on PATH. Read on each ask, since the host outlives
  // a tool's install.
  const pathTo = (name: string) =>
    findExecutable(name).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, configProvider),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  const onPath = (name: string) => Effect.map(pathTo(name), Option.isSome);

  const inAppFolders = (folders: ReadonlyArray<string>) =>
    Effect.fnUntraced(function* (name: string) {
      for (const folder of folders) {
        const found = path.join(folder, name);
        if (yield* exists(found)) return found;
      }
      return undefined;
    });

  const foundAt =
    lookIn === "PATH"
      ? (name: string) => Effect.map(pathTo(name), Option.getOrUndefined)
      : inAppFolders(lookIn(path, home));

  const apps = catalogApps.filter(
    (app) =>
      placesOf(app).length > 0 ||
      app.cli !== undefined ||
      app.inTerminal !== undefined,
  );

  const targetOf = (app: CatalogApp) =>
    Effect.gen(function* () {
      for (const place of placesOf(app)) {
        if (place === FILE_MANAGER) return fileManager ? place : undefined;
        const found = yield* foundAt(place);
        if (found !== undefined) return found;
      }
      return undefined;
    });

  const toolOnPath = (app: CatalogApp) => {
    const tool = app.inTerminal?.trim().split(/\s+/)[0];
    return tool === undefined ? Effect.succeed(false) : onPath(tool);
  };

  const foundBy = (app: CatalogApp) =>
    Effect.gen(function* () {
      const target = yield* targetOf(app);
      const cliOnPath = app.cli !== undefined && (yield* onPath(app.cli));
      return target !== undefined || cliOnPath || (yield* toolOnPath(app))
        ? { app, target, cliOnPath }
        : undefined;
    });

  const available = (app: CatalogApp) =>
    Effect.map(foundBy(app), (found) => found !== undefined);

  const listCatalog = Effect.forEach(
    apps,
    (app) =>
      Effect.map(available(app), (installed): CatalogEntry => ({
        kind: "detected",
        id: `app:${app.id}`,
        label: app.label,
        available: installed,
        ...(app.editor === true ? { editor: true as const } : {}),
      })),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((entries) =>
      entries.toSorted(
        (a, b) =>
          compare(a.label.toLowerCase(), b.label.toLowerCase()) ||
          compare(b.label, a.label),
      ),
    ),
    Effect.withSpan("Launchers.catalog"),
  );

  const row = Effect.fn("Launchers.row")(function* (project: {
    readonly id: string;
    readonly path: string;
  }) {
    const [device, stored, installed, stats] = yield* Effect.all(
      [
        settings.read({ kind: "device" }),
        settings.read(EngineConfig.projectScope(project)),
        Effect.filter(apps, available, { concurrency: "unbounded" }),
        usage.stats("launcher", ""),
      ],
      { concurrency: "unbounded" },
    );
    const deviceLaunchers = launchersOf(device);
    // A project's own launchers count once it is configured.
    const configured = EngineConfig.projectSettingsOf(stored).settings !== null;
    const all: ReadonlyArray<RowEntry> = [
      ...installed.map((app) => ({
        kind: "detected" as const,
        id: `app:${app.id}`,
        label: app.label,
        available: true as const,
      })),
      ...deviceLaunchers.custom,
      ...(configured ? launchersOf(stored).custom : []),
    ];
    const hidden = new Set(deviceLaunchers.hidden);
    const statOf = (id: string) =>
      stats.get(id) ?? { lastUsed: 0, recentCount: 0 };
    const shown = all
      .filter(({ id }) => !hidden.has(id))
      .toSorted(
        (a, b) =>
          statOf(b.id).recentCount - statOf(a.id).recentCount ||
          compare(a.label.toLowerCase(), b.label.toLowerCase()),
      );
    return {
      entries: shown,
      hiddenCount: all.length - shown.length,
      usage: Object.fromEntries(shown.map(({ id }) => [id, statOf(id)])),
    };
  });

  const launchable = Effect.fn("Launchers.launchable")(function* (project: {
    readonly id: string;
    readonly path: string;
  }) {
    const [device, stored, installed] = yield* Effect.all(
      [
        settings.read({ kind: "device" }),
        settings.read(EngineConfig.projectScope(project)),
        Effect.forEach(apps, foundBy, { concurrency: "unbounded" }),
      ],
      { concurrency: "unbounded" },
    );
    // In the catalog's order.
    const detected = installed.flatMap((found) =>
      found === undefined
        ? []
        : [
            {
              kind: "detected" as const,
              id: `app:${found.app.id}`,
              label: found.app.label,
              available: true as const,
              ...found,
            },
          ],
    );
    const configured = EngineConfig.projectSettingsOf(stored).settings !== null;
    const custom = [
      ...decodedLaunchers(device).custom,
      ...(configured ? decodedLaunchers(stored).custom : []),
    ].map(({ id, label, command }) => ({
      kind: "custom" as const,
      id: `custom:${id ?? ""}`,
      label: label ?? "",
      command: command ?? "",
    }));
    return [...detected, ...custom] satisfies ReadonlyArray<Launchable>;
  });

  const installed = Effect.fn("Launchers.installed")(function* (id: string) {
    const app = apps.find((entry) => entry.id === id);
    return app !== undefined && (yield* available(app)) ? app : undefined;
  });

  return Launchers.of({ catalog: listCatalog, row, launchable, installed });
});

export const layer = Layer.effect(Launchers, make);
