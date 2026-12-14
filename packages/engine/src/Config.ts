import {
  DEVICE_CONFIG_DEFAULTS,
  DEVICE_SETTINGS_DEFAULTS,
  DeviceConfigKeysSchema,
  type DeviceSettingsPatch,
  DeviceSettingsPatchSchema,
  modeledKeyFields,
  PROJECT_CONFIG_DEFAULTS,
  type ProjectSettingsPatch,
  ShigomoriConfigSchema,
  StoredGlobalConfigSchema,
  StoredShigomoriConfigSchema,
} from "@shigomori/contracts/schemas/config";
import {
  anyProjectSettingsSync,
  mergeSharedSettings,
  nextSharedSettingStamp,
  projectSettingsSync,
  sharedSettingKeys,
  SYNCED_PROJECT_SETTINGS,
  type SyncedProjectValues,
  syncedProjectSettingValue,
  withSharedSetting,
} from "@shigomori/contracts/sharedSettings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  type ConfigDoc,
  type ConfigKey,
  carryOverProblem,
  documentProblem,
  docGet,
  docSet,
  docDelete,
  launcherIdProblem,
  launcherProblem,
  savedConfigDoc,
  settingKeys,
} from "./configDoc.ts";
import { canonicalPath, isAnchoredHere } from "./canonicalPath.ts";
import catalog from "./data/launcher-catalog.json" with { type: "json" };
import * as Git from "./Git.ts";
import * as Identity from "./Identity.ts";
import { canonicalJson } from "./json.ts";
import * as Paths from "./Paths.ts";
import * as SharedSettings from "./SharedSettings.ts";

export type ConfigScope =
  | { readonly kind: "device" }
  | {
      readonly kind: "project";
      readonly projectId: string;
      readonly path: string;
    };

export const projectScope = (project: {
  readonly id: string;
  readonly path: string;
}) => ({ kind: "project", projectId: project.id, path: project.path }) as const;

// Set stamp: false for copies (seeds, incoming sync) so they do not outrank
// edits made elsewhere.
export type WriteOptions = { readonly stamp?: boolean };

export type Setting = {
  readonly key: string;
  readonly value: unknown;
  readonly set: boolean;
};

export class UnknownConfigKey extends Schema.TaggedError<UnknownConfigKey>()(
  "UnknownConfigKey",
  { key: Schema.String, keys: Schema.Array(Schema.String) },
) {
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    const moved =
      this.key === "theme" || this.key === "doubutsu"
        ? " Appearance moved into the app's client settings (Settings -> Appearance)."
        : "";
    return `Unknown key ${JSON.stringify(this.key)}. Keys: ${this.keys.join(", ")}.${moved}`;
  }
}

export class InvalidConfigValue extends Schema.TaggedError<InvalidConfigValue>()(
  "InvalidConfigValue",
  {
    key: Schema.String,
    reason: Schema.Literals([
      "boolean",
      "enum",
      "positiveInt",
      "absolutePath",
      "required",
      "requiredUnset",
    ]),
    choices: Schema.Array(Schema.String),
  },
) {
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    switch (this.reason) {
      case "boolean":
        return `${this.key} is a boolean: use true or false.`;
      case "enum":
        return `${this.key} must be one of: ${this.choices.join(", ")}.`;
      case "positiveInt":
        return `${this.key} must be a positive integer.`;
      case "absolutePath":
        return `${this.key} must be an absolute path.`;
      case "required":
        return `${this.key} can't be empty: it's required, so set a value instead of clearing it.`;
      case "requiredUnset":
        return `${this.key} can't be cleared: it's required, so set a different value instead.`;
    }
  }
}

export class StructuredConfigKey extends Schema.TaggedError<StructuredConfigKey>()(
  "StructuredConfigKey",
  {
    key: Schema.String,
    verbs: Schema.String,
    orTheApp: Schema.Boolean,
    binaryName: Schema.String,
  },
) {
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    const or = this.orTheApp ? " or the app" : "";
    return `${this.key} is structured: use \`${this.binaryName} ${this.verbs}\`${or}.`;
  }
}

export class ConfigChangedMeanwhile extends Schema.TaggedError<ConfigChangedMeanwhile>()(
  "ConfigChangedMeanwhile",
  {},
) {
  override get message(): string {
    return "The settings changed meanwhile.";
  }
}

export const sameConfigDoc = (a: unknown, b: unknown): boolean =>
  canonicalJson(a) === canonicalJson(b);

export class MissingDefaultBranch extends Schema.TaggedError<MissingDefaultBranch>()(
  "MissingDefaultBranch",
  {
    projectId: Schema.String,
    project: Schema.String,
    binaryName: Schema.String,
  },
) {
  override get message(): string {
    return `Can't determine ${this.project}'s default branch. Set it first: ${this.binaryName} projects config set defaultBranch <ref> -p ${this.project}`;
  }
}

export class InvalidConfigDocument extends Schema.TaggedError<InvalidConfigDocument>()(
  "InvalidConfigDocument",
  { problem: Schema.String },
) {
  override get message(): string {
    return this.problem;
  }
}

export class Config extends Context.Service<
  Config,
  {
    readonly list: (
      scope: ConfigScope,
    ) => Effect.Effect<ReadonlyArray<Setting>>;
    readonly get: (
      scope: ConfigScope,
      key: string,
    ) => Effect.Effect<Setting, UnknownConfigKey>;
    readonly read: (scope: ConfigScope) => Effect.Effect<ConfigDoc | null>;
    readonly readDevice: Effect.Effect<typeof StoredGlobalConfigSchema.Type>;
    readonly readProject: (
      scope: Extract<ConfigScope, { readonly kind: "project" }>,
    ) => Effect.Effect<typeof StoredShigomoriConfigSchema.Type | null>;
    readonly device: <K extends keyof DeviceSettingsPatch>(
      key: K,
    ) => Effect.Effect<(typeof DEVICE_SETTINGS_DEFAULTS)[K]>;
    readonly patch: (
      patch: DeviceSettingsPatch,
    ) => Effect.Effect<void, InvalidConfigDocument>;
    readonly set: (
      scope: ConfigScope,
      key: string,
      raw: string,
      options?: WriteOptions,
    ) => Effect.Effect<
      unknown,
      | UnknownConfigKey
      | InvalidConfigValue
      | StructuredConfigKey
      | MissingDefaultBranch
    >;
    readonly unset: (
      scope: ConfigScope,
      key: string,
    ) => Effect.Effect<
      void,
      UnknownConfigKey | InvalidConfigValue | MissingDefaultBranch
    >;
    readonly patchProject: (
      scope: Extract<ConfigScope, { readonly kind: "project" }>,
      patch: ProjectSettingsPatch,
      options?: WriteOptions,
    ) => Effect.Effect<void, InvalidConfigDocument | MissingDefaultBranch>;
    readonly write: (
      scope: ConfigScope,
      payload: ConfigDoc,
      ifStoredIs: ConfigDoc,
    ) => Effect.Effect<
      void,
      InvalidConfigDocument | MissingDefaultBranch | ConfigChangedMeanwhile
    >;
    readonly change: (
      scope: ConfigScope,
      change: (doc: ConfigDoc) => ConfigDoc | null,
    ) => Effect.Effect<void, MissingDefaultBranch>;
    readonly storedProjectIds: Effect.Effect<ReadonlyArray<string>>;
    readonly forgetProject: (projectId: string) => Effect.Effect<void>;
  }
>()("sm/engine/Config") {}

const deviceKeys = settingKeys(
  modeledKeyFields(DeviceConfigKeysSchema),
  DEVICE_CONFIG_DEFAULTS,
  [
    "launchScripts",
    "deleteBranchOnRemove",
    "autoPopulateInstall",
    "autoPullNew",
    "autoPullPrimaryOnly",
    "autoShelveDays",
    "doubutsuNames",
    "codexWorktreeNames",
    "managedOnProjectDrive",
    "portPool",
    "terrier",
    "githubCli",
    "launchers",
    "hiddenLaunchers",
    "terminal",
    "editor",
    "directConnections",
    "cloudflaredPath",
  ],
  {
    launchers: {
      verbs: "config launcher add/rm",
      entryProblem: launcherProblem,
    },
    hiddenLaunchers: { entryProblem: launcherIdProblem },
  },
);
// Editor choices come from the launcher catalog and are enforced only on set so
// removed catalog ids still round-trip.
for (const key of deviceKeys) {
  if (key.name === "terminal") {
    Object.assign(key, { choices: key.choices.toSorted() });
  }
  if (key.name === "editor") {
    Object.assign(key, {
      choices: catalog
        .filter((app) => app.editor === true)
        .map((app) => app.id)
        .toSorted(),
    });
  }
}

const projectKeys = settingKeys(
  modeledKeyFields(ShigomoriConfigSchema),
  PROJECT_CONFIG_DEFAULTS,
  [
    "defaultBranch",
    "scripts.setup",
    "scripts.teardown",
    "worktreeLayout",
    "customWorktreePath",
    "useWorktreeInclude",
    "portBase",
    "lastMergeMethod",
    "showPrimaryInInbox",
    "carryOver",
    "launchers",
  ],
  {
    carryOver: {
      verbs: "projects config carryover add/rm",
      entryProblem: carryOverProblem,
    },
    launchers: {
      verbs: "projects config launcher add/rm",
      entryProblem: launcherProblem,
    },
  },
);

const keysOf = (scope: ConfigScope) =>
  scope.kind === "device" ? deviceKeys : projectKeys;

export const storedProblem = (scope: ConfigScope, doc: ConfigDoc) =>
  documentProblem(keysOf(scope), doc);

const lookupKey = (scope: ConfigScope, name: string) => {
  const keys = keysOf(scope);
  const key = keys.find((candidate) => candidate.name === name);
  return key
    ? Effect.succeed(key)
    : Effect.fail(
        new UnknownConfigKey({ key: name, keys: keys.map((k) => k.name) }),
      );
};

export const syncedProjectValues = (
  doc: ConfigDoc | null,
): SyncedProjectValues => {
  const values: Partial<Record<string, unknown>> = {};
  for (const setting of SYNCED_PROJECT_SETTINGS) {
    const [value, present] = docGet(doc ?? {}, setting);
    values[setting] = syncedProjectSettingValue(
      setting,
      present ? value : undefined,
    );
  }
  return values as SyncedProjectValues;
};

export const projectSettingsOf = (doc: ConfigDoc | null) => {
  const branch = doc?.["defaultBranch"];
  return doc !== null && typeof branch === "string" && branch.trim() !== ""
    ? { settings: doc, defaultBranch: branch }
    : { settings: null, defaultBranch: undefined };
};

// Drop only invalid keys instead of failing the whole stored config.
const readable = (
  fields: { readonly [key: string]: Schema.Decoder<unknown> },
  doc: ConfigDoc,
): ConfigDoc =>
  Object.fromEntries(
    Object.entries(doc).filter(([key, value]) => {
      const field = fields[key];
      return (
        field === undefined ||
        Option.isSome(Schema.decodeUnknownOption(field)(value))
      );
    }),
  );

const listedValue = (key: ConfigKey, doc: ConfigDoc): Setting => {
  const [value, set] = docGet(doc, key.name);
  return { key: key.name, value: set ? value : (key.default ?? null), set };
};

const parseValue = (
  key: ConfigKey,
  kind: Exclude<ConfigKey["kind"], "list">,
  raw: string,
) => {
  const invalid = (reason: InvalidConfigValue["reason"]) =>
    Effect.fail(
      new InvalidConfigValue({ key: key.name, reason, choices: key.choices }),
    );
  switch (kind) {
    case "boolean": {
      const word = raw.toLowerCase();
      if (["true", "on", "yes", "1"].includes(word))
        return Effect.succeed(true);
      if (["false", "off", "no", "0"].includes(word))
        return Effect.succeed(false);
      return invalid("boolean");
    }
    case "enum":
      return key.choices.includes(raw) ? Effect.succeed(raw) : invalid("enum");
    case "int": {
      const n = Number(raw);
      return /^[+-]?\d+$/.test(raw) && Number.isSafeInteger(n) && n > 0
        ? Effect.succeed(n)
        : invalid("positiveInt");
    }
    case "string": {
      if (key.choices.length > 0 && !key.choices.includes(raw))
        return invalid("enum");
      if (key.name !== "customWorktreePath") return Effect.succeed(raw);
      const path = canonicalPath(raw);
      return isAnchoredHere(path)
        ? Effect.succeed(path)
        : invalid("absolutePath");
    }
  }
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { binaryName } = yield* Paths.Paths;
  const git = yield* Git.Git;
  const identities = yield* Identity.Identity;
  const sharedSettings = yield* SharedSettings.SharedSettings;

  const load = (scope: ConfigScope) =>
    (scope.kind === "device"
      ? sql<{
          key: string;
          value: string;
        }>`SELECT key, value FROM device_config`
      : sql<{ key: string; value: string }>`
          SELECT key, value FROM project_config WHERE project_id = ${scope.projectId}`
    ).pipe(
      Effect.map((rows) =>
        rows.length === 0 && scope.kind === "project"
          ? null
          : Object.fromEntries(
              rows.map(({ key, value }) => [key, JSON.parse(value) as unknown]),
            ),
      ),
      Effect.orDie,
    );

  const loadKey = (scope: ConfigScope, key: string) =>
    (scope.kind === "device"
      ? sql<{ value: string }>`
          SELECT value FROM device_config WHERE key = ${key}`
      : sql<{ value: string }>`
          SELECT value FROM project_config
          WHERE project_id = ${scope.projectId} AND key = ${key}`
    ).pipe(
      Effect.map(([row]) =>
        row === undefined ? undefined : (JSON.parse(row.value) as unknown),
      ),
      Effect.orDie,
    );

  const store = (scope: ConfigScope, before: ConfigDoc, next: ConfigDoc) =>
    Effect.forEach(
      new Set([...Object.keys(before), ...Object.keys(next)]),
      (key) => {
        const encoded = JSON.stringify(next[key]);
        if (encoded === JSON.stringify(before[key])) return Effect.void;
        const statement = !(key in next)
          ? scope.kind === "device"
            ? sql`DELETE FROM device_config WHERE key = ${key}`
            : sql`DELETE FROM project_config
                  WHERE project_id = ${scope.projectId} AND key = ${key}`
          : scope.kind === "device"
            ? sql`INSERT INTO device_config (key, value) VALUES (${key}, ${encoded})
                  ON CONFLICT (key) DO UPDATE SET value = excluded.value`
            : sql`INSERT INTO project_config (project_id, key, value)
                  VALUES (${scope.projectId}, ${key}, ${encoded})
                  ON CONFLICT (project_id, key) DO UPDATE SET value = excluded.value`;
        return Effect.asVoid(statement);
      },
      { discard: true },
    );

  // Resolved before the write transaction because git runs outside the DB lock.
  const stampTarget = Effect.fnUntraced(function* (
    scope: ConfigScope,
    options: WriteOptions,
  ) {
    if (scope.kind !== "project" || options.stamp === false) return undefined;
    if (!anyProjectSettingsSync(yield* sharedSettings.read)) return undefined;
    const [device] = yield* sql<{ readonly device_id: string }>`
      SELECT device_id FROM device WHERE id = 1`.pipe(Effect.orDie);
    if (device === undefined) return undefined;
    const { identity } = yield* identities.of(scope.path);
    return identity === null
      ? undefined
      : { identity, deviceId: device.device_id };
  });

  // Re-stamp entries older than sync.at even when the value matches, because
  // peers ignore pre-sync entries.
  const stampSynced = Effect.fnUntraced(function* (
    target: { readonly identity: string; readonly deviceId: string },
    before: ConfigDoc,
    next: ConfigDoc,
  ) {
    const was = syncedProjectValues(before);
    const now = syncedProjectValues(next);
    const changed = SYNCED_PROJECT_SETTINGS.flatMap((setting) => {
      const value = now[setting];
      return value !== undefined && value !== was[setting]
        ? [[setting, value] as const]
        : [];
    });
    if (changed.length === 0) return;
    const at = yield* Clock.currentTimeMillis;
    yield* sharedSettings.update((doc) => {
      const sync = projectSettingsSync(doc, target.identity);
      if (sync === undefined) return doc;
      return changed.reduce((held, [setting, value]) => {
        const key = sharedSettingKeys.projectSetting(target.identity, setting);
        const entry = held.entries[key];
        return entry !== undefined && entry.at < sync.at
          ? mergeSharedSettings(held, {
              entries: {
                [key]: {
                  value,
                  at: nextSharedSettingStamp(held, at),
                  by: target.deviceId,
                },
              },
            })
          : withSharedSetting(held, key, value, target.deviceId, at);
      }, doc);
    });
  });

  const update = (
    scope: ConfigScope,
    change: (doc: ConfigDoc) => void | false,
    options: WriteOptions = {},
  ) => {
    const attempt = (
      target: Effect.Success<ReturnType<typeof stampTarget>>,
      fallbackBranch: Option.Option<string>,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const before = (yield* load(scope)) ?? {};
          const next = structuredClone(before);
          if (change(next) === false) return false;
          if (
            scope.kind === "project" &&
            projectSettingsOf(next).settings === null
          ) {
            if (Option.isNone(fallbackBranch)) {
              const [row] = yield* sql<{ readonly name: string }>`
                SELECT name FROM projects WHERE id = ${scope.projectId}`;
              return yield* new MissingDefaultBranch({
                projectId: scope.projectId,
                project: row?.name ?? scope.projectId,
                binaryName,
              });
            }
            docSet(next, "defaultBranch", fallbackBranch.value);
          }
          yield* store(scope, before, next);
          if (target !== undefined) yield* stampSynced(target, before, next);
          return docGet(next, "worktreeLayout")[0] === "in-project";
        }),
      );
    return Effect.flatMap(stampTarget(scope, options), (target) =>
      attempt(target, Option.none()).pipe(
        // Run git outside the write transaction to avoid holding the store
        // lock.
        Effect.catchTags({
          MissingDefaultBranch: (missing) =>
            scope.kind === "project"
              ? git
                  .resolveDefaultBranch(scope.path)
                  .pipe(
                    Effect.flatMap((found) =>
                      Option.isSome(found)
                        ? attempt(target, found)
                        : Effect.fail(missing),
                    ),
                  )
              : Effect.fail(missing),
        }),
        Effect.tap((inProject) =>
          scope.kind === "project" && inProject
            ? git.appendExcludes(scope.path, [".shigomori"])
            : Effect.void,
        ),
        Effect.catchTags({ SqlError: Effect.die }),
      ),
    );
  };

  const list = Effect.fn("Config.list")(function* (scope: ConfigScope) {
    const doc = (yield* load(scope)) ?? {};
    return keysOf(scope).map((key) => listedValue(key, doc));
  });

  const get = Effect.fn("Config.get")(function* (
    scope: ConfigScope,
    name: string,
  ) {
    const key = yield* lookupKey(scope, name);
    // A dotted key lives in its top-level row.
    const [row = key.name] = key.name.split(".");
    const value = yield* loadKey(scope, row);
    return listedValue(key, value === undefined ? {} : { [row]: value });
  });

  const read = Effect.fn("Config.read")(function* (scope: ConfigScope) {
    return yield* load(scope);
  });

  const readDevice = Effect.flatMap(read({ kind: "device" }), (doc) =>
    Schema.decodeUnknownEffect(StoredGlobalConfigSchema)(
      readable(StoredGlobalConfigSchema.schema.fields, doc ?? {}),
    ),
  ).pipe(Effect.orDie, Effect.withSpan("Config.readDevice"));

  const readProject = Effect.fn("Config.readProject")(function* (
    scope: Extract<ConfigScope, { readonly kind: "project" }>,
  ) {
    const doc = yield* read(scope);
    if (doc === null) return null;
    return Option.getOrNull(
      Schema.decodeUnknownOption(StoredShigomoriConfigSchema)(
        readable(StoredShigomoriConfigSchema.schema.fields, doc),
      ),
    );
  });

  const device = Effect.fn("Config.device")(function* <
    K extends keyof DeviceSettingsPatch,
  >(key: K) {
    const raw = yield* loadKey({ kind: "device" }, key);
    const field: Schema.Decoder<unknown> =
      DeviceSettingsPatchSchema.struct.fields[key];
    const stored = Schema.decodeUnknownOption(field)(raw);
    return (Option.getOrUndefined(stored) ??
      DEVICE_SETTINGS_DEFAULTS[key]) as (typeof DEVICE_SETTINGS_DEFAULTS)[K];
  });

  const patch = Effect.fn("Config.patch")(function* (
    changes: DeviceSettingsPatch,
  ) {
    const given = Object.entries(changes).filter(
      ([, value]) => value !== undefined,
    );
    const problem = documentProblem(
      keysOf({ kind: "device" }).filter(({ name }) =>
        given.some(([key]) => key === name),
      ),
      Object.fromEntries(given),
    );
    if (problem !== undefined) {
      return yield* new InvalidConfigDocument({ problem });
    }
    yield* update({ kind: "device" }, (doc) => {
      for (const [key, value] of given) {
        if (
          value === null ||
          JSON.stringify(value) ===
            JSON.stringify(
              DEVICE_SETTINGS_DEFAULTS[key as keyof DeviceSettingsPatch],
            )
        ) {
          docDelete(doc, key);
        } else {
          docSet(doc, key, value);
        }
      }
    }).pipe(
      Effect.catchTags({
        MissingDefaultBranch: (missing) => Effect.die(missing),
      }),
    );
  });

  const patchProject = Effect.fn("Config.patchProject")(function* (
    scope: Extract<ConfigScope, { readonly kind: "project" }>,
    changes: ProjectSettingsPatch,
    options?: WriteOptions,
  ) {
    const given = Object.entries(changes).filter(
      ([, value]) => value !== undefined,
    );
    const values: ConfigDoc = {};
    for (const [key, value] of given) {
      if (value !== null) docSet(values, key, value);
    }
    const problem = documentProblem(
      projectKeys.filter(({ name }) =>
        given.some(([key, value]) => key === name && value !== null),
      ),
      values,
    );
    if (problem !== undefined) {
      return yield* new InvalidConfigDocument({ problem });
    }
    yield* update(
      scope,
      (doc) => {
        for (const [key, value] of given) {
          if (value === null) docDelete(doc, key);
          else docSet(doc, key, value);
        }
      },
      options,
    );
  });

  const unset = Effect.fn("Config.unset")(function* (
    scope: ConfigScope,
    name: string,
  ) {
    const key = yield* lookupKey(scope, name);
    if (key.required) {
      return yield* new InvalidConfigValue({
        key: key.name,
        reason: "requiredUnset",
        choices: [],
      });
    }
    yield* update(scope, (doc) => docDelete(doc, key.name));
  });

  const set = Effect.fn("Config.set")(function* (
    scope: ConfigScope,
    name: string,
    raw: string,
    options?: WriteOptions,
  ) {
    const key = yield* lookupKey(scope, name);
    if (key.kind === "list") {
      return yield* new StructuredConfigKey({
        key: key.name,
        verbs:
          key.verbs ??
          (scope.kind === "device" ? "config edit" : "projects config edit"),
        orTheApp: key.verbs === undefined,
        binaryName,
      });
    }
    if (key.required && raw.trim() === "") {
      return yield* new InvalidConfigValue({
        key: key.name,
        reason: "required",
        choices: [],
      });
    }
    if (key.kind === "string" && raw === "") {
      yield* unset(scope, name);
      return undefined;
    }
    const value = yield* parseValue(key, key.kind, raw);
    yield* update(
      scope,
      (doc) =>
        JSON.stringify(value) === JSON.stringify(key.default)
          ? docDelete(doc, key.name)
          : docSet(doc, key.name, value),
      options,
    );
    return value;
  });

  const write = Effect.fn("Config.write")(function* (
    scope: ConfigScope,
    payload: ConfigDoc,
    ifStoredIs: ConfigDoc,
  ) {
    const problem = documentProblem(keysOf(scope), payload);
    if (problem !== undefined) {
      return yield* new InvalidConfigDocument({ problem });
    }
    let stale = false;
    yield* update(scope, (doc) => {
      if (!sameConfigDoc(doc, ifStoredIs)) {
        stale = true;
        return false;
      }
      for (const key of Object.keys(doc)) delete doc[key];
      Object.assign(doc, savedConfigDoc(payload));
    });
    if (stale) return yield* new ConfigChangedMeanwhile();
  });

  const change = Effect.fn("Config.change")(function* (
    scope: ConfigScope,
    changed: (doc: ConfigDoc) => ConfigDoc | null,
  ) {
    yield* update(scope, (doc) => {
      const next = changed(structuredClone(doc));
      if (next === null) return false;
      for (const key of Object.keys(doc)) delete doc[key];
      Object.assign(doc, next);
    });
  });

  const storedProjectIds = sql<{ project_id: string }>`
    SELECT DISTINCT project_id FROM project_config`.pipe(
    Effect.map((rows) => rows.map(({ project_id }) => project_id)),
    Effect.orDie,
    Effect.withSpan("Config.storedProjectIds"),
  );

  return Config.of({
    list,
    get,
    read,
    readDevice,
    readProject,
    device,
    patch,
    patchProject,
    set,
    unset,
    write,
    change,
    storedProjectIds,
    forgetProject: Effect.fn("Config.forgetProject")(function* (
      projectId: string,
    ) {
      yield* sql`DELETE FROM project_config WHERE project_id = ${projectId}`;
    }, Effect.orDie),
  });
});

export const layer = Layer.effect(Config, make);
