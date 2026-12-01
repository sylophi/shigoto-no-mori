import { isSafeRelPath } from "./predicates/relPath.ts";
import {
  PatchShigomoriPayloadSchema,
  type ProjectSettingsPatch,
} from "./schemas/config.ts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import {
  MAX_SHARED_SETTING_ENTRIES,
  type SharedSettingEntry,
  type SharedSettingsDoc,
  type SharedSettingValue,
  SharedSettingValueSchema,
} from "./schemas/sharedSettings.ts";

const isSharedSettingValue = Schema.is(SharedSettingValueSchema);

export const EMPTY_SHARED_SETTINGS: SharedSettingsDoc = { entries: {} };

const PINNED_PROJECT_PREFIX = "pinnedProject/";
const WORKTREE_SORT_PREFIX = "worktreeSort/";
const PROJECT_FOLDER_PREFIX = "projectFolder/";
const PROJECT_SETTING_PREFIX = "projectSetting/";
const PROJECT_SETTINGS_SYNC_PREFIX = "projectSettingsSync/";

// Keys are synced across versions and forwarded verbatim, so never repurpose an
// existing key.
export const sharedSettingKeys = {
  quickCreateDevice: (identity: string) => `quickCreateDevice/${identity}`,
  // Stored as one JSON string to stay within the entry count limit.
  leaveOutPreset: (identity: string) => `leaveOutPreset/${identity}`,
  worktreeSort: (groupKey: string) => `${WORKTREE_SORT_PREFIX}${groupKey}`,
  pinnedProject: (groupKey: string) => `${PINNED_PROJECT_PREFIX}${groupKey}`,
  projectFolder: (groupKey: string) => `${PROJECT_FOLDER_PREFIX}${groupKey}`,
  projectSettingsSync: (identity: string) =>
    `${PROJECT_SETTINGS_SYNC_PREFIX}${identity}`,
  projectSetting: (identity: string, setting: SyncedProjectSetting) =>
    `${PROJECT_SETTING_PREFIX}${identity}/${setting}`,
  hiddenWorktreePrefixes: "hiddenWorktreePrefixes",
  groupedWorktreePrefixes: "groupedWorktreePrefixes",
};

export const SYNCED_PROJECT_SETTINGS = [
  "defaultBranch",
  "scripts.setup",
  "scripts.teardown",
  "launchers",
  "carryOver",
  "useWorktreeInclude",
  "showPrimaryInInbox",
  "worktreeLayout",
] as const;
export type SyncedProjectSetting = (typeof SYNCED_PROJECT_SETTINGS)[number];

const decodePatch = Schema.decodeUnknownOption(
  PatchShigomoriPayloadSchema.fields.patch,
);
const decodeJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Unknown),
);

export function syncedProjectSettingValue(
  setting: SyncedProjectSetting,
  value: unknown,
): SharedSettingValue | undefined {
  if (value === undefined)
    return setting === "defaultBranch" ? undefined : null;
  if (setting === "worktreeLayout" && value === "custom") return undefined;
  // Normalize through the schema so identical values serialize identically
  // across devices.
  const encoded = JSON.stringify(
    Option.match(decodePatch({ [setting]: value }), {
      onNone: () => value,
      onSome: (patch) => patch[setting],
    }),
  );
  return isSharedSettingValue(encoded) ? encoded : undefined;
}

export type SyncedProjectValues = Readonly<
  Record<SyncedProjectSetting, SharedSettingValue | undefined>
>;

export function projectSettingsSync(
  doc: SharedSettingsDoc,
  identity: string,
): SharedSettingEntry | undefined {
  const entry = doc.entries[sharedSettingKeys.projectSettingsSync(identity)];
  return entry?.value === true ? entry : undefined;
}

export function anyProjectSettingsSync(doc: SharedSettingsDoc): boolean {
  return entriesUnder(doc, PROJECT_SETTINGS_SYNC_PREFIX).some(
    ([, value]) => value === true,
  );
}

export function syncedProjectSettingsPatch(
  doc: SharedSettingsDoc,
  identity: string,
  local: SyncedProjectValues,
): ProjectSettingsPatch {
  const sync = projectSettingsSync(doc, identity);
  let patch: ProjectSettingsPatch = {};
  if (sync === undefined) return patch;
  for (const setting of SYNCED_PROJECT_SETTINGS) {
    const entry =
      doc.entries[sharedSettingKeys.projectSetting(identity, setting)];
    if (entry === undefined || entry.at < sync.at) continue;
    if (local[setting] === undefined || entry.value === local[setting]) {
      continue;
    }
    const value =
      entry.value === null ? Option.some(null) : decodeJson(entry.value);
    const taken = Option.flatMap(value, (it) =>
      decodePatch({ ...patch, [setting]: it }),
    );
    if (Option.isSome(taken)) patch = taken.value;
  }
  return patch;
}

export function projectSettingsSnapshot(
  identity: string,
  local: SyncedProjectValues,
  sync: SharedSettingEntry,
): SharedSettingsDoc {
  const entries: Record<string, SharedSettingEntry> = {};
  for (const setting of SYNCED_PROJECT_SETTINGS) {
    const value = local[setting];
    if (value === undefined) continue;
    entries[sharedSettingKeys.projectSetting(identity, setting)] = {
      ...sync,
      value,
    };
  }
  return { entries };
}

export function normalizeWorktreePrefixes(
  prefixes: readonly string[],
): string[] {
  const trimmed = prefixes.map((prefix) => prefix.trim()).filter(Boolean);
  return [...new Set(trimmed)].toSorted();
}

export function parseWorktreePrefixes(value: string | undefined): string[] {
  return value === undefined
    ? []
    : normalizeWorktreePrefixes(value.split("\n"));
}

export function worktreePrefixesValue(
  prefixes: readonly string[],
): string | null {
  const value = normalizeWorktreePrefixes(prefixes).join("\n");
  return isSharedSettingValue(value) ? value : null;
}

type PrefixedWorktree = {
  name: string;
  branch: string;
  isPrimary: boolean;
  detached: boolean;
};

function startsWithPrefix(worktree: PrefixedWorktree, prefix: string) {
  return (
    worktree.name.startsWith(prefix) ||
    (!worktree.detached && worktree.branch.startsWith(prefix))
  );
}

export function isHiddenByPrefix(
  worktree: PrefixedWorktree,
  prefixes: readonly string[],
): boolean {
  if (worktree.isPrimary) return false;
  return prefixes.some((prefix) => startsWithPrefix(worktree, prefix));
}

export function groupPrefixOf(
  worktree: PrefixedWorktree,
  prefixes: readonly string[],
): string | null {
  if (worktree.isPrimary) return null;
  let best: string | null = null;
  for (const prefix of prefixes) {
    if (
      startsWithPrefix(worktree, prefix) &&
      prefix.length > (best?.length ?? 0)
    )
      best = prefix;
  }
  return best;
}

// Drop invalid paths instead of rejecting so one bad entry from another device
// does not break pulls.
const isPresetPath = (path: unknown): path is string =>
  typeof path === "string" &&
  path.length > 0 &&
  isSafeRelPath(path) &&
  !/[\r\n]/.test(path);
const PresetPathsSchema = Schema.Array(Schema.Unknown).pipe(
  Schema.decodeTo(
    Schema.Array(Schema.String),
    SchemaTransformation.transform<readonly string[], readonly unknown[]>({
      decode: (paths) => paths.filter(isPresetPath),
      encode: (paths) => paths,
    }),
  ),
  Schema.withDecodingDefault(Effect.succeed([])),
);
const LeaveOutPresetSchema = Schema.Struct({
  base: Schema.Literals(["everything", "gitignored"]),
  leftOut: PresetPathsSchema,
  brought: PresetPathsSchema,
});
export type LeaveOutPreset = typeof LeaveOutPresetSchema.Type;
const decodeLeaveOutPreset = Schema.decodeUnknownOption(
  Schema.fromJsonString(LeaveOutPresetSchema),
);
export type LeaveOutPresetBase = LeaveOutPreset["base"];

const NO_LEAVE_OUT_PRESET: LeaveOutPreset = {
  base: "everything",
  leftOut: [],
  brought: [],
};

export function parseLeaveOutPreset(value: string | undefined): LeaveOutPreset {
  if (value === undefined) return NO_LEAVE_OUT_PRESET;
  return Option.getOrElse(
    decodeLeaveOutPreset(value),
    () => NO_LEAVE_OUT_PRESET,
  );
}

// Drop the inactive base's exceptions if needed to fit within the value size
// limit.
export function leaveOutPresetValue(preset: LeaveOutPreset): string | null {
  const inForce = preset.base === "everything" ? "leftOut" : "brought";
  const encode = (kept: ReadonlyArray<"leftOut" | "brought">) =>
    JSON.stringify({
      base: preset.base,
      ...Object.fromEntries(
        kept
          .filter((list) => preset[list].length > 0)
          .map((list) => [list, preset[list].toSorted()]),
      ),
    });
  return (
    [encode(["leftOut", "brought"]), encode([inForce])].find(
      isSharedSettingValue,
    ) ?? null
  );
}

// Tie-break by deviceId for deterministic convergence across copies.
function outranks(a: SharedSettingEntry, b: SharedSettingEntry): boolean {
  return a.at !== b.at ? a.at > b.at : a.by > b.by;
}

// Stay above all seen stamps so a lagging clock still wins.
export function nextSharedSettingStamp(
  doc: SharedSettingsDoc,
  now: number,
): number {
  let highest = 0;
  for (const entry of Object.values(doc.entries)) {
    if (entry.at > highest) highest = entry.at;
  }
  return Math.max(Math.floor(now), highest + 1);
}

// Return base by reference when unchanged to terminate peer sync loops.
export function mergeSharedSettings(
  base: SharedSettingsDoc,
  incoming: SharedSettingsDoc,
): SharedSettingsDoc {
  let entries: Record<string, SharedSettingEntry> | null = null;
  let count = Object.keys(base.entries).length;
  for (const [key, entry] of Object.entries(incoming.entries)) {
    const held = base.entries[key];
    if (held !== undefined && !outranks(entry, held)) continue;
    // Reject new keys at capacity so the stored doc stays valid under the
    // schema.
    if (held === undefined) {
      if (count >= MAX_SHARED_SETTING_ENTRIES) continue;
      count += 1;
    }
    entries ??= { ...base.entries };
    entries[key] = entry;
  }
  return entries === null ? base : { entries };
}

function sharedSettingsAhead(
  from: SharedSettingsDoc,
  against: SharedSettingsDoc,
): SharedSettingsDoc {
  const entries: Record<string, SharedSettingEntry> = {};
  for (const [key, entry] of Object.entries(from.entries)) {
    const held = against.entries[key];
    if (held === undefined || outranks(entry, held)) entries[key] = entry;
  }
  return { entries };
}

// Skip no-op writes so a fresh stamp does not clobber a concurrent peer change.
export function withSharedSetting(
  doc: SharedSettingsDoc,
  key: string,
  value: SharedSettingValue,
  deviceId: string,
  now: number,
): SharedSettingsDoc {
  if (doc.entries[key]?.value === value) return doc;
  return mergeSharedSettings(doc, {
    entries: {
      [key]: { value, at: nextSharedSettingStamp(doc, now), by: deviceId },
    },
  });
}

export function sharedStringSetting(
  doc: SharedSettingsDoc,
  key: string,
): string | undefined {
  const value = doc.entries[key]?.value;
  return typeof value === "string" ? value : undefined;
}

function entriesUnder(
  doc: SharedSettingsDoc,
  prefix: string,
): [string, SharedSettingValue][] {
  return Object.entries(doc.entries)
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, entry]) => [key.slice(prefix.length), entry.value]);
}

export function pinnedProjectKeys(doc: SharedSettingsDoc): string[] {
  return entriesUnder(doc, PINNED_PROJECT_PREFIX)
    .filter(([, value]) => value === true)
    .map(([groupKey]) => groupKey)
    .toSorted();
}

const stringEntriesUnder = (doc: SharedSettingsDoc, prefix: string) =>
  entriesUnder(doc, prefix).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );

export function projectFolders(doc: SharedSettingsDoc): [string, string][] {
  return stringEntriesUnder(doc, PROJECT_FOLDER_PREFIX).toSorted(([a], [b]) =>
    a.localeCompare(b),
  );
}

export function worktreeSortValues(doc: SharedSettingsDoc): [string, string][] {
  return stringEntriesUnder(doc, WORKTREE_SORT_PREFIX);
}

export type SharedSettingsStorage = {
  read(): SharedSettingsDoc;
  transact(
    next: (current: SharedSettingsDoc) => SharedSettingsDoc | undefined,
  ): void;
};

export type SharedSettingsCopy = {
  read(): SharedSettingsDoc;
  set(key: string, value: SharedSettingValue): SharedSettingsDoc;
  merge(incoming: SharedSettingsDoc): SharedSettingsDoc;
  // Wipes local state on sign-out without writing tombstones that would
  // propagate to peers.
  clear(): SharedSettingsDoc;
};

export function createSharedSettingsCopy(
  storage: SharedSettingsStorage,
  opts: {
    deviceId: () => string;
    announce: (doc: SharedSettingsDoc) => void;
  },
): SharedSettingsCopy {
  function update(
    next: (current: SharedSettingsDoc) => SharedSettingsDoc,
  ): SharedSettingsDoc {
    const seen = storage.read();
    if (next(seen) === seen) return seen;
    let result = seen;
    let changed = false;
    storage.transact((current) => {
      result = next(current);
      changed = result !== current;
      return changed ? result : undefined;
    });
    if (changed) opts.announce(result);
    return result;
  }
  return {
    read: () => storage.read(),
    merge: (incoming) =>
      update((current) => mergeSharedSettings(current, incoming)),
    clear: () =>
      update((current) =>
        Object.keys(current.entries).length === 0
          ? current
          : EMPTY_SHARED_SETTINGS,
      ),
    set: (key, value) => {
      // Read before update so next stays pure across its pre-check and
      // transaction calls.
      const deviceId = opts.deviceId();
      // oxlint-disable-next-line shigomori/no-wall-clock -- a stamp for last-writer order, kept above every stamp seen, so a clock step back cannot reorder
      const now = Date.now();
      const doc = update((current) =>
        withSharedSetting(current, key, value, deviceId, now),
      );
      if (doc.entries[key]?.value !== value) {
        throw new Error("Shared settings are full on this device.");
      }
      return doc;
    },
  };
}

export type SharedSettingsEndpoint = {
  read(): Promise<SharedSettingsDoc>;
  merge(input: { doc: SharedSettingsDoc }): Promise<SharedSettingsDoc>;
};

export async function exchangeSharedSettings(
  mine: Pick<SharedSettingsEndpoint, "merge">,
  theirs: SharedSettingsEndpoint,
): Promise<void> {
  const held = await theirs.read();
  const merged = await mine.merge({ doc: held });
  const ahead = sharedSettingsAhead(merged, held);
  if (Object.keys(ahead.entries).length > 0) await theirs.merge({ doc: ahead });
}
