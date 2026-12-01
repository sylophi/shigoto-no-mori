import type {
  DoctorFinding,
  DoctorReport,
} from "@shigomori/contracts/modules/cli";
import { RegistryFileSchema } from "@shigomori/contracts/schemas/dataDir";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as CloneCheckout from "../CloneCheckout.ts";
import * as Config from "../Config.ts";
import type { ConfigDoc } from "../configDoc.ts";
import * as NativeFs from "../NativeFs.ts";
import * as Git from "../Git.ts";
import type { CommandError } from "../processes.ts";
import { decodedLaunchers } from "../Launchers.ts";
import * as Layout from "../Layout.ts";
import { StoreImportError } from "../migrations/importJson.ts";
import * as Registry from "../Registry.ts";
import * as RunningScripts from "../RunningScripts.ts";
import {
  StagingLockUnavailable,
  stagingHolder,
  UpdateInProgress,
} from "../stagingLock.ts";
import * as Terrier from "../Terrier.ts";
import * as WorktreeData from "../WorktreeData.ts";
import * as Worktrees from "../Worktrees.ts";
import { type WorktreeIdentity } from "../Worktrees.ts";
import * as WtFolder from "../WtFolder.ts";

export type Status = "ok" | "warn" | "fail";

// Broadest blast radius first.
export type Group = "Environment" | "Data dir" | "Processes" | "Projects";

export type Finding = DoctorFinding & {
  readonly group: Group;
  readonly repairable?: true;
};

export type Repair = {
  readonly prompt: string;
  readonly label: string;
  readonly destructive: boolean;
};

export type DoctorDocument = Omit<DoctorReport, "checks"> & {
  readonly ok: boolean;
  readonly dataDir: string;
  readonly flavor: string;
  readonly version: string;
  readonly binary: string;
  readonly checks: ReadonlyArray<Finding>;
};

export type RunInput = {
  readonly version: string;
  readonly executable: string;
  // A shell hook that isn't active in this session is worth a word only at a
  // terminal.
  readonly terminal: boolean;
  // The login shell's, over the one this process was started with.
  readonly zdotdir?: string | undefined;
  // A destructive repair runs only once `approve` says yes.
  readonly fix?: {
    readonly approve: (repair: Repair) => Effect.Effect<boolean>;
    readonly failed: (line: string) => Effect.Effect<void>;
  };
};

// A prune would sever a moved worktree still waiting to be re-linked.
export class MovedWorktreePending extends Schema.TaggedError<MovedWorktreePending>()(
  "MovedWorktreePending",
  { project: Schema.String },
) {
  override get message(): string {
    return `a moved worktree in ${this.project} needs re-linking first (\`git worktree repair <new path>\`)`;
  }
}

export class LeaseRefused extends Schema.TaggedError<LeaseRefused>()(
  "LeaseRefused",
  { worktree: Schema.String, code: Schema.Int },
) {
  override get message(): string {
    return `port-pool ensure for ${this.worktree} exited with ${this.code}`;
  }
}

export class WorktreesNotMoved extends Schema.TaggedError<WorktreesNotMoved>()(
  "WorktreesNotMoved",
  { why: Schema.String },
) {
  override get message(): string {
    return this.why;
  }
}

type RepairError =
  | Worktrees.CaptureNotCarried
  | WorktreesNotMoved
  | LeaseRefused
  | CommandError
  | Git.GitError
  | PlatformError.PlatformError
  | MovedWorktreePending
  | UpdateInProgress
  | StagingLockUnavailable
  | Terrier.TerrierRefused
  // A prune that couldn't read the managed folders can't rule out severing a
  // moved worktree.
  | NativeFs.NativeFsError;

export type StoreServices =
  | SqlClient.SqlClient
  | CloneCheckout.CloneCheckout
  | Config.Config
  | Layout.Layout
  | Registry.Registry
  | RunningScripts.RunningScripts
  | Terrier.Terrier
  | Worktrees.Worktrees
  | WorktreeData.WorktreeData
  | WtFolder.WtFolder;

export const isStoreImportError = Schema.is(StoreImportError);

// Read leniently while the store can't import the 2.x files.
export type FileReads = {
  readonly config: Entry;
  readonly registry: Entry;
  readonly state: ReadonlyArray<Entry>;
  readonly refused: ReadonlyArray<Entry>;
  readonly projectFiles: ReadonlyMap<string, Entry>;
};

export type Entry<R = never> = Finding & {
  readonly repair?: Repair & {
    readonly apply: Effect.Effect<void, RepairError, R>;
    readonly writesStore?: true;
  };
};

// An empty fix is left out, as Go's omitempty does.
export const check = (group: Group, id: string, title: string) => {
  const line = (status: Status, detail: string, fix: string): Entry => ({
    group,
    id,
    title,
    status,
    detail,
    ...(fix === "" ? {} : { fix }),
  });
  return {
    ok: (detail: string) => line("ok", detail, ""),
    warn: (detail: string, fix: string) => line("warn", detail, fix),
    fail: (detail: string, fix: string) => line("fail", detail, fix),
  };
};

export const repairable = <R = never>(
  finding: Entry,
  repair: NonNullable<Entry<R>["repair"]>,
): Entry<R> => ({ ...finding, repairable: true, repair });

export const counts = (entries: ReadonlyArray<Entry<unknown>>) => ({
  ok: entries.filter(({ status }) => status === "ok").length,
  warn: entries.filter(({ status }) => status === "warn").length,
  fail: entries.filter(({ status }) => status === "fail").length,
});

export const findingOf = ({ repair: _, ...finding }: Entry<unknown>): Finding =>
  finding;

export const errorText = (error: { readonly message: string }) =>
  error instanceof Git.GitCommandError
    ? `git ${error.subcommand}: ${Git.stderrOf(error).trim()}`
    : error.message;

export const isDirMode = (mode: number) =>
  (mode & NativeFs.S_IFMT) === NativeFs.S_IFDIR;

export const lstatMtime = (entry: NativeFs.LstatEntry) =>
  entry.mtimeSec * 1000 + Math.floor(entry.mtimeNsec / 1e6);

export type Holder = Effect.Success<ReturnType<typeof stagingHolder>>;

// The writes these locks guard take milliseconds.
export const LOCK_STALE_MS = 10_000;
// A landing sweeps its ref within seconds.
export const INCOMING_REF_STALE_MS = 60 * 60 * 1000;

export type JsonFile =
  | { readonly state: "absent" }
  | { readonly state: "unreadable"; readonly why: string }
  | { readonly state: "invalid" }
  | { readonly state: "parsed"; readonly doc: ConfigDoc };

export const RegistryProjects = Schema.UndefinedOr(
  RegistryFileSchema.fields.projects,
);
export const ProjectOrder = Schema.UndefinedOr(
  Schema.NullOr(Schema.Array(Schema.String)),
);

export const StagedManifest = Schema.fromJsonString(
  Schema.Struct({ version: Schema.optional(Schema.String) }),
);

const textAt = (doc: Readonly<Record<string, unknown>> | null, key: string) => {
  const value = doc?.[key];
  return typeof value === "string" ? value : "";
};

// Every entry the settings list: one a create would skip still fails the check.
export const carryOverPaths = (settings: ConfigDoc | null) => {
  const value = settings?.["carryOver"];
  return Array.isArray(value)
    ? value.filter(Predicate.isObject).map((entry) => textAt(entry, "path"))
    : [];
};

export const launcherCommands = (doc: ConfigDoc | null) =>
  decodedLaunchers(doc).custom.map(({ label, command }) => ({
    label: label ?? "",
    command: command ?? "",
  }));

export type ProjectChecked = {
  readonly entries: ReadonlyArray<Entry<StoreServices>>;
  readonly identities: Option.Option<ReadonlyArray<WorktreeIdentity>>;
};

// A failed terrier listing leaves the list short, so checks that read
// "nothing claims this" as a leftover stand down.
export const listProjects = (listing: Terrier.TerrierListing) =>
  Effect.gen(function* () {
    const registry = yield* Registry.Registry;
    return {
      projects: yield* registry.listedOver(listing),
      complete: Option.isNone(listing.trouble),
    };
  });
