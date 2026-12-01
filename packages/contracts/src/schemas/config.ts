import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import { isSafeRelPath } from "../predicates/relPath.ts";
import { TERMINAL_CHOICES } from "./launchers.ts";
import { loose } from "./loose.ts";
import { ProjectScopedPayloadSchema } from "./payloads.ts";
import {
  CustomPortSchema,
  MAX_CUSTOM_PORTS,
  PortNumberSchema,
} from "./ports.ts";
import { ProjectSortModeSchema, SidebarViewSchema } from "./project.ts";
import { MergeMethodSchema } from "./pullRequest.ts";
import { strict } from "./strict.ts";

const ThemeSchema = Schema.Literals(["light", "dark", "system"]);
export type Theme = typeof ThemeSchema.Type;

export const LIGHT_THEME_IDS = [
  "snow",
  "meadow",
  "cream",
  "latte",
  "latte-sage",
  "latte-mocha",
  "sky",
  "sakura",
  "wisteria",
] as const;
export const DARK_THEME_IDS = [
  "charcoal",
  "forest",
  "wood",
  "cocoa",
  "midnight",
  "yozakura",
  "twilight",
] as const;
const LightThemeSchema = Schema.Literals(LIGHT_THEME_IDS);
const DarkThemeSchema = Schema.Literals(DARK_THEME_IDS);
export type LightTheme = typeof LightThemeSchema.Type;
export type DarkTheme = typeof DarkThemeSchema.Type;
const ThemeRotationSchema = Schema.Literals([
  "launch",
  "hourly",
  "daily",
  "weekly",
]);
export type ThemeRotation = typeof ThemeRotationSchema.Type;

const LauncherCommandSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  command: Schema.NonEmptyString,
});
export type LauncherCommand = typeof LauncherCommandSchema.Type;
export const isLauncherCommand = Schema.is(LauncherCommandSchema);

const CarryOverPathSchema = Schema.NonEmptyString.check(
  Schema.makeFilter(
    (path: string) =>
      isSafeRelPath(path) || "Path must stay within the project root",
  ),
);
const CarryOverEntrySchema = Schema.Struct({
  path: CarryOverPathSchema,
  mode: Schema.Literals(["copy", "symlink"]),
});
export type CarryOverEntry = typeof CarryOverEntrySchema.Type;
export const isCarryOverEntry = Schema.is(CarryOverEntrySchema);

export const WorktreeLayoutSchema = Schema.Literals([
  "managed-root",
  "in-project",
  "custom",
]);
export type WorktreeLayout = typeof WorktreeLayoutSchema.Type;

export const ShigomoriConfigSchema = Schema.Struct({
  scripts: Schema.optional(
    Schema.Struct({
      setup: Schema.optional(Schema.String).annotateKey({
        description: "Runs after creating a worktree",
      }),
      teardown: Schema.optional(Schema.String).annotateKey({
        description: "Runs before removing a worktree",
      }),
    }),
  ),
  launchers: Schema.optional(Schema.Array(LauncherCommandSchema)).annotateKey({
    description: "Per-project launchers (`launcher` verbs)",
  }),
  portBase: Schema.optional(
    Schema.Int.check(Schema.isGreaterThan(0)),
  ).annotateKey({
    description: "port-pool base port",
  }),
  defaultBranch: Schema.NonEmptyString.annotateKey({
    description: "Branch new worktrees fork from (required)",
  }),
  carryOver: Schema.optional(Schema.Array(CarryOverEntrySchema)).annotateKey({
    description: "Files carried into new worktrees (`carryover` verbs)",
  }),
  // Absent means true.
  useWorktreeInclude: Schema.optional(Schema.Boolean).annotateKey({
    description: "Honor the repo's .worktreeinclude file",
  }),
  worktreeLayout: Schema.optional(WorktreeLayoutSchema).annotateKey({
    description: "Where managed worktrees live",
  }),
  customWorktreePath: Schema.optional(Schema.String).annotateKey({
    description: "Absolute base dir for the custom layout",
  }),
  lastMergeMethod: Schema.optional(MergeMethodSchema).annotateKey({
    description: "Preferred PR merge method",
  }),
  showPrimaryInInbox: Schema.optional(Schema.Boolean).annotateKey({
    description: "List the primary checkout in the inbox view",
  }),
});
export type ShigomoriConfig = typeof ShigomoriConfigSchema.Type;

// Separated so layout code can import defaults without effect/Schema.
export { PROJECT_CONFIG_DEFAULTS } from "./projectConfigDefaults.ts";

function structFieldsOf(
  ast: SchemaAST.AST,
): ReadonlyArray<SchemaAST.PropertySignature> | null {
  if (SchemaAST.isUnion(ast)) {
    const members = ast.types.filter(
      (member) => !SchemaAST.isUndefined(member) && !SchemaAST.isNull(member),
    );
    return members.length === 1 && members[0] !== undefined
      ? structFieldsOf(members[0])
      : null;
  }
  return SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0
    ? ast.propertySignatures
    : null;
}

export function modeledKeyFields(
  schema: Schema.Top,
): Array<{ path: string[]; ast: SchemaAST.AST }> {
  return walkKeyFields(structFieldsOf(schema.ast) ?? [], []);
}

export function keyDescriptions(schema: Schema.Top): Record<string, string> {
  return Object.fromEntries(
    modeledKeyFields(schema).map(({ path, ast }) => [
      path.join("."),
      String(ast.context?.annotations?.["description"] ?? ""),
    ]),
  );
}

function walkKeyFields(
  fields: ReadonlyArray<SchemaAST.PropertySignature>,
  prefix: string[],
): Array<{ path: string[]; ast: SchemaAST.AST }> {
  return fields.flatMap((field) => {
    const path = prefix.concat(String(field.name));
    const nested = structFieldsOf(field.type);
    return nested ? walkKeyFields(nested, path) : [{ path, ast: field.type }];
  });
}

// Loose so keys from newer builds survive round-trips.
export const StoredShigomoriConfigSchema = loose(ShigomoriConfigSchema);

export const WorktreeIncludeStatusSchema = Schema.Struct({
  fileExists: Schema.Boolean,
  // Ignored directories keep a trailing slash.
  matchedPaths: Schema.Array(Schema.String),
});
export type WorktreeIncludeStatus = typeof WorktreeIncludeStatusSchema.Type;

const isCarryOverPath = Schema.is(CarryOverPathSchema);

export const CarryOverListingPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  // Single string instead of a union so binary codecs can distinguish it.
  relative: Schema.String.check(
    Schema.makeFilter(
      (relative) => relative === "" || isCarryOverPath(relative),
      { expected: 'a root-relative path, or "" for the root' },
    ),
  ),
  // Treat rule-matched directories as ignored even if they contain a
  // force-added file.
  ruleIgnored: Schema.optional(Schema.Boolean),
});

export const CarryOverCandidateSchema = Schema.Struct({
  name: Schema.String,
  isDirectory: Schema.Boolean,
  ignored: Schema.Boolean,
  inPrimary: Schema.Boolean,
  worktrees: Schema.Array(Schema.String),
});
export type CarryOverCandidate = typeof CarryOverCandidateSchema.Type;

export const CarryOverStatsPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  paths: Schema.Array(CarryOverPathSchema),
});

export const CarryOverStatSchema = Schema.Struct({
  isDirectory: Schema.Boolean,
  inPrimary: Schema.Boolean,
  worktrees: Schema.Array(Schema.String),
});
export type CarryOverStat = typeof CarryOverStatSchema.Type;

// Ordering stamp for mirror last-write-wins, not a wall-clock date.
const WorktreeDescriptionSchema = Schema.Struct({
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  describedAt: Schema.optional(Schema.Natural),
});
export type WorktreeDescription = typeof WorktreeDescriptionSchema.Type;

export const ShigomoriWorktreeDataSchema = Schema.Struct({
  ...WorktreeDescriptionSchema.fields,
  ports: Schema.optional(
    Schema.Array(CustomPortSchema).check(Schema.isMaxLength(MAX_CUSTOM_PORTS)),
  ),
});
export type ShigomoriWorktreeData = typeof ShigomoriWorktreeDataSchema.Type;

const GlobalConfigSchema = Schema.Struct({
  launchers: Schema.optional(Schema.Array(LauncherCommandSchema)),
  hiddenLaunchers: Schema.optional(Schema.Array(Schema.String)),
  launchScripts: Schema.optional(Schema.Boolean),
  terminal: Schema.optional(Schema.Literals(TERMINAL_CHOICES)),
  // Absent or null opens files with the OS default app.
  editor: Schema.optional(Schema.NullOr(Schema.NonEmptyString)),
  deleteBranchOnRemove: Schema.optional(Schema.Boolean),
  autoPopulateInstall: Schema.optional(Schema.Boolean),
  autoPullNew: Schema.optional(Schema.Boolean),
  autoPullPrimaryOnly: Schema.optional(Schema.Boolean),
  autoShelveDays: Schema.optional(
    Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
  ),
  // Absent reads as false for existing installs. Fresh stores seed true.
  doubutsuNames: Schema.optional(Schema.Boolean),
  codexWorktreeNames: Schema.optional(Schema.Boolean),
  managedOnProjectDrive: Schema.optional(Schema.Boolean),
  portPool: Schema.optional(Schema.Boolean),
  terrier: Schema.optional(Schema.Boolean),
  githubCli: Schema.optional(Schema.Boolean),
  directConnections: Schema.optional(Schema.Boolean),
  // Absent means on. Excluded from DeviceSettingsPatchSchema so peers cannot
  // write it.
  shareWithDevices: Schema.optional(Schema.Boolean),
  cloudflaredPath: Schema.optional(Schema.String),
});
export type GlobalConfig = typeof GlobalConfigSchema.Type;

export const StoredGlobalConfigSchema = loose(GlobalConfigSchema);

// Strict so unmanaged keys (directConnections, cloudflaredPath,
// shareWithDevices) cannot be written by peers.
export const DeviceSettingsPatchSchema = strict(
  Schema.Struct({
    launchers: GlobalConfigSchema.fields.launchers.annotateKey({
      description: "Global custom launchers (`config launcher`)",
    }),
    hiddenLaunchers: GlobalConfigSchema.fields.hiddenLaunchers.annotateKey({
      description: "Hidden launcher ids (via edit or the app)",
    }),
    launchScripts: GlobalConfigSchema.fields.launchScripts.annotateKey({
      description: "Show package scripts in the Launch section",
    }),
    terminal: GlobalConfigSchema.fields.terminal.annotateKey({
      description:
        "Terminal that terminal tools (Claude Code, Neovim, …) open in. `app` is the worktree's terminal in the app, and Terminal from the CLI",
    }),
    editor: GlobalConfigSchema.fields.editor.annotateKey({
      description:
        "Editor files open in (`worktrees edit`, a double click in the app)",
    }),
    deleteBranchOnRemove:
      GlobalConfigSchema.fields.deleteBranchOnRemove.annotateKey({
        description: "Delete the branch when removing its worktree",
      }),
    autoPopulateInstall:
      GlobalConfigSchema.fields.autoPopulateInstall.annotateKey({
        description: "Seed new projects' setup script with `<pm> install`",
      }),
    autoPullNew: GlobalConfigSchema.fields.autoPullNew.annotateKey({
      description:
        "Start new worktrees (and added projects' primaries) with auto-pull on",
    }),
    autoPullPrimaryOnly:
      GlobalConfigSchema.fields.autoPullPrimaryOnly.annotateKey({
        description: "autoPullNew applies to added projects' primaries only",
      }),
    autoShelveDays: GlobalConfigSchema.fields.autoShelveDays.annotateKey({
      description: "Shelve worktrees untouched for this many days",
    }),
    doubutsuNames: GlobalConfigSchema.fields.doubutsuNames.annotateKey({
      description:
        "Name new worktrees after Animal Crossing characters (on for new installs)",
    }),
    codexWorktreeNames:
      GlobalConfigSchema.fields.codexWorktreeNames.annotateKey({
        description:
          "Name Codex-style <name>/<repo> worktrees by their parent folder",
      }),
    managedOnProjectDrive:
      GlobalConfigSchema.fields.managedOnProjectDrive.annotateKey({
        description:
          "Keep managed worktrees on the project's drive when it is an external one",
      }),
    portPool: GlobalConfigSchema.fields.portPool.annotateKey({
      description: "Provision/release port-pool ports with worktrees",
    }),
    terrier: GlobalConfigSchema.fields.terrier.annotateKey({
      description: "List terrier-registered repos as projects",
    }),
    githubCli: GlobalConfigSchema.fields.githubCli.annotateKey({
      description: "GitHub CLI integration",
    }),
  }),
);
export type DeviceSettingsPatch = typeof DeviceSettingsPatchSchema.Type;

export const WriteDeviceSettingsPayloadSchema = Schema.Struct({
  patch: DeviceSettingsPatchSchema,
});

// Values equal to defaults are stored as absent.
export const DEVICE_SETTINGS_DEFAULTS: Required<DeviceSettingsPatch> = {
  launchers: [],
  hiddenLaunchers: [],
  launchScripts: true,
  terminal: "app",
  editor: null,
  deleteBranchOnRemove: true,
  autoPopulateInstall: false,
  autoPullNew: true,
  autoPullPrimaryOnly: true,
  autoShelveDays: null,
  doubutsuNames: false,
  codexWorktreeNames: false,
  managedOnProjectDrive: false,
  portPool: false,
  terrier: false,
  githubCli: true,
};

export const DeviceConfigKeysSchema = Schema.Struct({
  ...DeviceSettingsPatchSchema.struct.fields,
  directConnections: GlobalConfigSchema.fields.directConnections.annotateKey({
    description:
      "Let other devices dial this one directly (its listener and tunnel)",
  }),
  cloudflaredPath: GlobalConfigSchema.fields.cloudflaredPath.annotateKey({
    description: "The cloudflared the tunnel runs, instead of sm's own",
  }),
});

export const DEVICE_CONFIG_DEFAULTS = {
  ...DEVICE_SETTINGS_DEFAULTS,
  directConnections: true,
};

const ShowDeviceIconsSchema = Schema.Literals(["none", "worktrees", "all"]);
export type ShowDeviceIcons = typeof ShowDeviceIconsSchema.Type;

// Must stay non-strict so keys from newer builds pass through.
export const ClientConfigSchema = Schema.Struct({
  theme: Schema.optional(ThemeSchema),
  // Mirrored to localStorage so startup paints without a flash.
  doubutsu: Schema.optional(Schema.Boolean),
  lightTheme: Schema.optional(LightThemeSchema),
  darkTheme: Schema.optional(DarkThemeSchema),
  themeRotation: Schema.optional(ThemeRotationSchema),
  themeRotatedAt: Schema.optional(Schema.Finite),
  villageLife: Schema.optional(Schema.Boolean),
  villageNews: Schema.optional(Schema.Boolean),
  markTerrierProjects: Schema.optional(Schema.Boolean),
  showDeviceIcons: Schema.optional(ShowDeviceIconsSchema),
  allowAgentWorking: Schema.optional(Schema.Boolean),
  markAgentsWaiting: Schema.optional(Schema.Boolean),
  notifyAgentWaiting: Schema.optional(Schema.Boolean),
  notifyAgentDone: Schema.optional(Schema.Boolean),
  inlineWorktrees: Schema.optional(Schema.Boolean),
  pauseAnimationsOnBattery: Schema.optional(Schema.Boolean),
  darkTerminals: Schema.optional(Schema.Boolean),
  terminalFontSize: Schema.optional(Schema.Finite),
  // Chromium zoom level (each step is a factor of 1.2).
  zoomLevel: Schema.optional(Schema.Finite),
  widenForSideTerminals: Schema.optional(Schema.Boolean),
  keepReachable: Schema.optional(Schema.Boolean),
  // Keyed by `${deviceId}:${remotePort}`. Only ports differing from the remote
  // port are stored.
  forwardLocalPorts: Schema.optional(
    Schema.Record(Schema.String, PortNumberSchema),
  ),
  sidebarView: Schema.optional(SidebarViewSchema),
  projectsSort: Schema.optional(ProjectSortModeSchema),
  groupProjectsByOwner: Schema.optional(Schema.Boolean),
  collapsedProjects: Schema.optional(Schema.Array(Schema.String)),
  keybindings: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
export type ClientConfig = typeof ClientConfigSchema.Type;

// Prefix cannot collide with repo identities (root:, remote:) or local project
// ids (no /).
export const peerProjectKey = (deviceId: string, projectId: string) =>
  `device:${deviceId}/${projectId}`;

export function withoutPeerState(config: ClientConfig): ClientConfig {
  const {
    forwardLocalPorts: _forwardLocalPorts,
    collapsedProjects: _collapsedProjects,
    ...rest
  } = config;
  return rest;
}

export const departed = (change: {
  readonly before: string | null;
  readonly after: string | null;
}): boolean => change.before !== null && change.after !== change.before;

const CLIENT_CONFIG_DEFAULTS = {
  theme: "system",
  doubutsu: true,
  villageLife: false,
  villageNews: true,
  markTerrierProjects: false,
  showDeviceIcons: "all",
  allowAgentWorking: false,
  markAgentsWaiting: true,
  notifyAgentWaiting: true,
  notifyAgentDone: false,
  inlineWorktrees: false,
  pauseAnimationsOnBattery: true,
  darkTerminals: false,
  widenForSideTerminals: false,
  keepReachable: true,
  zoomLevel: 0,
  projectsSort: "manual",
  groupProjectsByOwner: true,
} satisfies {
  readonly [K in keyof ClientConfig]?: NonNullable<ClientConfig[K]>;
};
type ClientSettingKey = keyof typeof CLIENT_CONFIG_DEFAULTS;

export const clientSetting = <K extends ClientSettingKey>(
  config: Pick<ClientConfig, K>,
  key: K,
): NonNullable<ClientConfig[K]> => config[key] ?? CLIENT_CONFIG_DEFAULTS[key];

export const storedClientSetting = <K extends ClientSettingKey>(
  key: K,
  value: NonNullable<ClientConfig[K]>,
): ClientConfig[K] =>
  value === CLIENT_CONFIG_DEFAULTS[key] ? undefined : value;

export const StoredClientConfigSchema = loose(ClientConfigSchema);

// Patch semantics so concurrent window edits do not overwrite each other.
export const PatchClientConfigPayloadSchema = Schema.Struct({
  set: ClientConfigSchema,
  clear: Schema.Array(
    Schema.Literals(
      Object.keys(ClientConfigSchema.fields) as [
        keyof typeof ClientConfigSchema.fields,
        ...(keyof typeof ClientConfigSchema.fields)[],
      ],
    ),
  ),
});

export const RotatePalettePayloadSchema = Schema.Struct({
  launching: Schema.Boolean,
});

const cleared = <S extends Schema.Top>(schema: S) =>
  Schema.optional(Schema.NullOr(schema));
const ProjectSettingsPatchSchema = strict(
  Schema.Struct({
    defaultBranch: Schema.optional(ShigomoriConfigSchema.fields.defaultBranch),
    "scripts.setup": cleared(Schema.String),
    "scripts.teardown": cleared(Schema.String),
    launchers: cleared(Schema.Array(LauncherCommandSchema)),
    carryOver: cleared(Schema.Array(CarryOverEntrySchema)),
    useWorktreeInclude: cleared(Schema.Boolean),
    worktreeLayout: cleared(WorktreeLayoutSchema),
    customWorktreePath: cleared(Schema.String),
    showPrimaryInInbox: cleared(Schema.Boolean),
  }),
);
export type ProjectSettingsPatch = typeof ProjectSettingsPatchSchema.Type;

export const PatchShigomoriPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  patch: ProjectSettingsPatchSchema,
});

export const SyncProjectSettingsPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  on: Schema.Boolean,
});

// Matches worktreeIdFromPath so payloads can key rows without re-listing git.
export const WorktreeIdSchema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{12}$/),
);

export const ReadWorktreeDataPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  worktreeId: WorktreeIdSchema,
});

// Applied in order: remove first, then put (replacing matching port numbers).
export const PatchWorktreePortsPayloadSchema = Schema.Struct({
  ...ReadWorktreeDataPayloadSchema.fields,
  remove: Schema.optional(
    Schema.Array(CustomPortSchema.fields.port).check(
      Schema.isMaxLength(MAX_CUSTOM_PORTS),
    ),
  ),
  put: Schema.optional(
    Schema.Array(CustomPortSchema).check(Schema.isMaxLength(MAX_CUSTOM_PORTS)),
  ),
});

export const WriteWorktreeDescriptionPayloadSchema = Schema.Struct({
  ...ReadWorktreeDataPayloadSchema.fields,
  description: WorktreeDescriptionSchema,
});

export const PreviewThemePayloadSchema = Schema.Struct({
  theme: ThemeSchema,
});

export const NotifyPayloadSchema = Schema.Struct({
  title: Schema.String,
  body: Schema.String,
  route: Schema.String,
});
