import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import {
  addOurs,
  codexHookHash,
  codexTrustedHashes,
  type Harness,
  HARNESSES,
  harnessById,
  hookCommand,
  hooksDocText,
  isOurCommand,
  MalformedHooksFile,
  ourEntries,
  readHooksDoc,
  removeOurs,
  snakeCase,
} from "./agentHooks.ts";
import type { GuideStart } from "@shigomori/contracts/modules/guide";
import type { AgentHarnessStatus } from "@shigomori/contracts/schemas/agents";
import {
  GUIDE_LAUNCHERS,
  guideCommand,
  type GuideSource,
  writeGuideFolder,
} from "./agentGuide.ts";
import {
  type AgentSession,
  applyAgentEvent,
  parseAgentEvent,
} from "./agentSessions.ts";
import { canonicalPath } from "./canonicalPath.ts";
import { envVar } from "./environment.ts";
import { programFile } from "./executables.ts";
import { installedVersionOf, linuxInstall } from "./linuxInstall.ts";
import * as Launchers from "./Launchers.ts";
import * as Open from "./Open.ts";
import * as Paths from "./Paths.ts";
import { byFamily } from "./platform.ts";
import { errnoText, isNotFound } from "./platformErrors.ts";
import * as Registry from "./Registry.ts";
import * as Shells from "./Shells.ts";
import * as Worktrees from "./Worktrees.ts";
import { isDirectory } from "./entries.ts";
import { windowsCliBinDir } from "./windowsInstall.ts";

export type SessionRef = {
  readonly harness: string;
  readonly session: string;
};

export class UnknownHarness extends Schema.TaggedError<UnknownHarness>()(
  "UnknownHarness",
  { harness: Schema.String },
) {
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    return `Unknown harness ${JSON.stringify(this.harness)}. Known: ${HARNESSES.map(({ id }) => id).join(", ")}.`;
  }
}

export class HarnessMissing extends Schema.TaggedError<HarnessMissing>()(
  "HarnessMissing",
  { label: Schema.String, dir: Schema.String },
) {
  override get message(): string {
    return `${this.label} isn't set up here (no ${this.dir})`;
  }
}

export class HooksFileError extends Schema.TaggedError<HooksFileError>()(
  "HooksFileError",
  {
    stage: Schema.Literals(["read", "write"]),
    path: Schema.String,
    problem: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.stage === "read"
      ? `${this.path} ${this.problem}. Fix it, then retry.`
      : `Couldn't write ${this.path}: ${this.problem}`;
  }
}

export class BindRefused extends Schema.TaggedError<BindRefused>()(
  "BindRefused",
  {},
) {
  override get message(): string {
    return "Only managed worktrees can be bound to an agent session, not the primary checkout or an external one";
  }
}

export class CantResume extends Schema.TaggedError<CantResume>()("CantResume", {
  harness: Schema.String,
}) {
  override get message(): string {
    return `Don't know how to resume a ${this.harness} session`;
  }
}

export class GuideFolderFailed extends Schema.TaggedError<GuideFolderFailed>()(
  "GuideFolderFailed",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Couldn't set up the guide's folder at ${this.path}.`;
  }
}

export class GuideHarnessMissing extends Schema.TaggedError<GuideHarnessMissing>()(
  "GuideHarnessMissing",
  { label: Schema.String, command: Schema.String },
) {
  override get message(): string {
    return `${this.label} isn't installed here: there's no \`${this.command}\` on the PATH.`;
  }
}

export type GuideLaunch = GuideStart & {
  readonly session: string;
  readonly source: GuideSource;
};

export class Agents extends Context.Service<
  Agents,
  {
    readonly caller: Effect.Effect<Option.Option<SessionRef>>;
    readonly starting: (
      ref: SessionRef,
    ) => Effect.Effect<Pick<AgentSession, "harness" | "session" | "state">>;
    readonly autoBind: (at: Worktrees.Here) => Effect.Effect<void>;
    readonly bind: (
      worktree: Worktrees.WorktreeIdentity,
      ref: SessionRef,
    ) => Effect.Effect<void, BindRefused>;
    readonly unbind: (ref: SessionRef) => Effect.Effect<boolean>;
    readonly idle: (
      worktree: Worktrees.WorktreeIdentity,
    ) => Effect.Effect<void>;
    readonly resume: (
      located: Worktrees.Located,
      ref: SessionRef,
    ) => Effect.Effect<void, CantResume | Open.LaunchFailed>;
    readonly guide: (
      input: GuideLaunch,
    ) => Effect.Effect<
      void,
      GuideHarnessMissing | GuideFolderFailed | Open.LaunchFailed
    >;
    readonly event: (
      harness: string,
      raw: string,
      cwd: string,
    ) => Effect.Effect<void>;
    readonly statuses: Effect.Effect<ReadonlyArray<AgentHarnessStatus>>;
    readonly setHooks: (
      ids: ReadonlyArray<string>,
      install: boolean,
    ) => Effect.Effect<
      ReadonlyArray<AgentHarnessStatus>,
      UnknownHarness | HarnessMissing | HooksFileError
    >;
  }
>()("sm/engine/Agents") {}

// Absolute path to sm because GUI-launched harnesses may lack the user's PATH.
const make = (binary: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const secureRandom = yield* SecureRandom.SecureRandom;
    const path = yield* Path.Path;
    const paths = yield* Paths.Paths;
    const { home, binaryName, dataDir } = paths;
    const registry = yield* Registry.Registry;
    const worktrees = yield* Worktrees.Worktrees;
    const open = yield* Open.Open;
    const launchers = yield* Launchers.Launchers;
    const shells = yield* Shells.Shells;
    // Resolve symlinks so app and CLI agree on hook currency. Use Linux's
    // current symlink or Windows' CLI launcher so updates do not break
    // installed hooks.
    const realBinary = yield* fs
      .realPath(binary)
      .pipe(Effect.orElseSucceed(() => binary));
    const linux = linuxInstall(paths.flavor, paths);
    const launcher = path.join(
      windowsCliBinDir(path.dirname(realBinary)),
      programFile(binaryName),
    );
    const launched = yield* byFamily({
      posix: Effect.succeed(false),
      windows: fs.exists(launcher).pipe(Effect.orElseSucceed(() => false)),
    });
    const sm =
      installedVersionOf(linux, realBinary) !== undefined
        ? path.join(linux.current, binaryName)
        : launched
          ? launcher
          : realBinary;
    // Capture the engine's ConfigProvider so fibers read it instead of a cached
    // default.
    const configProvider = yield* ConfigProvider.ConfigProvider;
    const env = (name: string) =>
      envVar(name).pipe(
        Effect.provideService(ConfigProvider.ConfigProvider, configProvider),
      );

    const command = (harness: Harness) => hookCommand(harness, sm, home);
    const ours = (harness: Harness) => (line: string) =>
      isOurCommand(harness, binaryName, line);

    const dirOf = (harness: Harness) =>
      Effect.map(env(harness.dirEnv), (dir) =>
        dir === "" ? path.join(home, harness.dirName) : dir,
      );
    const hooksPath = (harness: Harness) =>
      Effect.map(dirOf(harness), (dir) => path.join(dir, harness.file));
    const detected = (harness: Harness) =>
      Effect.flatMap(dirOf(harness), (dir) => isDirectory(fs, dir));

    // Follow symlinks (including dangling ones) so writing replaces the target
    // and keeps the symlink.
    const linkTarget = (file: string) =>
      Effect.gen(function* () {
        const target = yield* fs.readLink(file).pipe(Effect.option);
        if (Option.isNone(target)) return file;
        const real = yield* fs.realPath(file).pipe(Effect.option);
        if (Option.isSome(real)) return real.value;
        return path.isAbsolute(target.value)
          ? target.value
          : path.join(path.dirname(file), target.value);
      });

    const readDoc = (file: string) =>
      fs.readFileString(file).pipe(
        Effect.catchIf(isNotFound, () => Effect.succeed("")),
        Effect.mapError(
          (cause) =>
            new HooksFileError({
              stage: "read",
              path: file,
              problem: "couldn't be read",
              cause,
            }),
        ),
        Effect.flatMap((raw) =>
          Effect.try({
            try: () => readHooksDoc(file, raw),
            catch: (error) =>
              new HooksFileError({
                stage: "read",
                path: file,
                problem:
                  error instanceof MalformedHooksFile
                    ? error.problem
                    : "couldn't be read",
                cause: error,
              }),
          }),
        ),
      );

    const status = (harness: Harness) =>
      Effect.gen(function* () {
        const file = yield* hooksPath(harness);
        const missing: AgentHarnessStatus = {
          id: harness.id,
          label: harness.label,
          detected: yield* detected(harness),
          path: file,
          hooks: "missing",
        };
        const doc = yield* readDoc(file).pipe(Effect.option);
        if (Option.isNone(doc)) return missing;
        const { exact, total } = ourEntries(
          doc.value,
          harness,
          command(harness),
          ours(harness),
        );
        if (total === 0) return missing;
        if (
          total !== harness.hooks.length ||
          exact.size !== harness.hooks.length
        ) {
          return { ...missing, hooks: "outdated" } satisfies AgentHarnessStatus;
        }
        if (!harness.trust) {
          return {
            ...missing,
            hooks: "installed",
          } satisfies AgentHarnessStatus;
        }
        const toml = yield* fs
          .readFileString(path.join(yield* dirOf(harness), "config.toml"))
          .pipe(Effect.orElseSucceed(() => ""));
        const hashes = codexTrustedHashes(toml);
        // Codex keys trusted hashes by the resolved config dir plus the file's
        // own basename.
        const keyPath = yield* fs.realPath(path.dirname(file)).pipe(
          Effect.map((dir) => path.join(dir, path.basename(file))),
          Effect.orElseSucceed(() => file),
        );
        const trusted = harness.hooks.every(
          (spec) =>
            hashes.get(
              `${keyPath}:${snakeCase(spec.event)}:${exact.get(spec.event) ?? 0}:0`,
            ) === codexHookHash(spec, command(harness)),
        );
        return {
          ...missing,
          hooks: "installed",
          trusted,
        } satisfies AgentHarnessStatus;
      });

    const statuses = Effect.forEach(HARNESSES, status).pipe(
      Effect.withSpan("Agents.statuses"),
    );

    const writeFile = (file: string, text: string) =>
      Effect.gen(function* () {
        const mode = yield* fs.stat(file).pipe(
          Effect.map((info) => info.mode & 0o777),
          Effect.orElseSucceed(() => 0o644),
        );
        const temp = path.join(
          path.dirname(file),
          // Unique temp name so concurrent app and CLI writes do not collide.
          `.${path.basename(file)}.tmp-${yield* secureRandom.uuidV4()}`,
        );
        yield* fs.writeFileString(temp, text, { mode }).pipe(
          // Re-apply mode explicitly because umask masks writeFileString's
          // mode.
          Effect.andThen(fs.chmod(temp, mode)),
          Effect.andThen(fs.rename(temp, file)),
          Effect.tapError(() => fs.remove(temp).pipe(Effect.ignore)),
        );
      });

    const setOne = (harness: Harness, install: boolean) =>
      Effect.gen(function* () {
        const file = yield* hooksPath(harness);
        const doc = yield* readDoc(file);
        const upToDate =
          install && (yield* status(harness)).hooks === "installed";
        const removed = removeOurs(doc, ours(harness));
        if (upToDate || !(removed || install)) return;
        if (install) addOurs(doc, harness, command(harness));
        const { text, empty } = hooksDocText(doc);
        // Keep symlinked dotfiles in place when empty rather than deleting the
        // link.
        const symlink = Option.isSome(
          yield* fs.readLink(file).pipe(Effect.option),
        );
        if (!install && harness.ownsFile && empty && !symlink) {
          yield* fs
            .remove(file)
            .pipe(Effect.catchIf(isNotFound, () => Effect.void));
          return;
        }
        yield* writeFile(yield* linkTarget(file), text);
      }).pipe(
        Effect.catchTags({
          PlatformError: (cause) =>
            Effect.flatMap(hooksPath(harness), (file) =>
              Effect.fail(
                new HooksFileError({
                  stage: "write",
                  path: file,
                  problem: errnoText(cause),
                  cause,
                }),
              ),
            ),
        }),
      );

    const setHooks = Effect.fn("Agents.setHooks")(function* (
      ids: ReadonlyArray<string>,
      install: boolean,
    ) {
      const picked: Array<Harness> = [];
      if (ids.length === 0) {
        for (const harness of HARNESSES) {
          if (yield* detected(harness)) picked.push(harness);
        }
      } else {
        for (const id of ids) {
          const harness = harnessById(id);
          if (harness === undefined) {
            return yield* new UnknownHarness({ harness: id });
          }
          picked.push(harness);
        }
      }
      const done: Array<AgentHarnessStatus> = [];
      for (const harness of picked) {
        if (!(yield* detected(harness))) {
          if (install) {
            return yield* new HarnessMissing({
              label: harness.label,
              dir: yield* dirOf(harness),
            });
          }
          continue;
        }
        yield* setOne(harness, install);
        done.push(yield* status(harness));
      }
      return done;
    });

    const caller = Effect.gen(function* () {
      for (const harness of HARNESSES) {
        const session = yield* env(harness.sessionEnv);
        if (session !== "")
          return Option.some({ harness: harness.id, session });
      }
      return Option.none<SessionRef>();
    });

    // Start "working" only when hooks are installed so sessions without hooks
    // do not stay stuck working.
    const starting = Effect.fn("Agents.starting")(function* (ref: SessionRef) {
      const harness = harnessById(ref.harness);
      const hooked =
        harness !== undefined && (yield* status(harness)).hooks === "installed";
      return {
        ...ref,
        state: hooked ? ("working" as const) : ("idle" as const),
      };
    });

    const autoBind = Effect.fn("Agents.autoBind")(
      function* (at: Worktrees.Here) {
        const ref = yield* caller;
        const current = at.current?.worktree;
        if (
          Option.isNone(ref) ||
          current === undefined ||
          !Worktrees.isShelfable(current)
        ) {
          return;
        }
        if (
          Registry.findBound(yield* registry.agentSessions, ref.value)?.id ===
          current.id
        ) {
          return;
        }
        yield* registry.bindAgentSession(
          yield* starting(ref.value),
          current.id,
        );
      },
      Effect.ignoreCause({ log: "Debug", message: "agents: bind" }),
    );

    const bind = Effect.fn("Agents.bind")(function* (
      worktree: Worktrees.WorktreeIdentity,
      ref: SessionRef,
    ) {
      if (!Worktrees.isShelfable(worktree)) return yield* new BindRefused();
      yield* registry.bindAgentSession(yield* starting(ref), worktree.id);
    });

    const unbind = Effect.fn("Agents.unbind")(function* (ref: SessionRef) {
      let unbound = false;
      yield* registry.updateAgentSessions((bound) => {
        const found = Registry.findBound(bound, ref);
        if (found === undefined) return false;
        found.list.splice(found.index, 1);
        unbound = true;
        return true;
      });
      return unbound;
    });

    const idle = Effect.fn("Agents.idle")(function* (
      worktree: Worktrees.WorktreeIdentity,
    ) {
      const now = yield* Clock.currentTimeMillis;
      yield* registry.updateAgentSessions((bound) => {
        const list = bound.get(worktree.id) ?? [];
        let changed = false;
        list.forEach((session, index) => {
          if (session.state === "idle") return;
          const { waits: _waits, tool: _tool, need: _need, ...kept } = session;
          list[index] = { ...kept, state: "idle", at: now };
          changed = true;
        });
        return changed;
      });
    });

    const resume = Effect.fn("Agents.resume")(function* (
      located: Worktrees.Located,
      ref: SessionRef,
    ) {
      const harness = harnessById(ref.harness);
      if (harness === undefined || harness.resume === "") {
        return yield* new CantResume({ harness: ref.harness });
      }
      yield* open.inTerminal(located, {
        label: harness.label,
        what: "the session's id",
        program: harness.resume.split(" ")[0] ?? "",
        args: [ref.session],
        line: ({ quote }) =>
          Effect.succeed(`${harness.resume} ${quote(ref.session)}`),
      });
    });

    // Reuse one folder across guide launches so harnesses only ask to trust it
    // once.
    const guide = Effect.fn("Agents.guide")(function* (input: GuideLaunch) {
      const label = harnessById(input.harness)?.label ?? input.harness;
      if (
        (yield* launchers.installed(GUIDE_LAUNCHERS[input.harness])) ===
        undefined
      ) {
        return yield* new GuideHarnessMissing({
          label,
          command: input.harness,
        });
      }
      const { syntax } = yield* shells.interactive;
      const harnessLine = guideCommand(syntax, { ...input, sm, dataDir });
      const folder = path.join(dataDir, "guide");
      yield* open.inTerminal(
        folder,
        {
          label,
          what: "the app's paths",
          program: input.harness,
          args: harnessLine.args,
          line: () =>
            writeGuideFolder({
              folder,
              syntax,
              source: input.source,
              configFile: harnessLine.configFile,
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, path),
              Effect.mapError(
                (cause) => new GuideFolderFailed({ path: folder, cause }),
              ),
              Effect.map((before) => `${before}${harnessLine.line}`),
            ),
        },
        input.terminal,
      );
    });

    const onEvent = Effect.fn("Agents.event")(
      function* (harnessId: string, raw: string, cwd: string) {
        const event = parseAgentEvent(raw);
        if (event === undefined) {
          return yield* Effect.logDebug("agents event: unreadable payload");
        }
        const harness = harnessById(harnessId);
        let key = event.session;
        if (harness?.subagentIds === true && event.agentId !== "") {
          key = event.agentId;
        } else if (event.name === "SubagentStop") {
          // Ignore SubagentStop when keyed by the parent session id so a
          // subagent ending does not stop the parent.
          return;
        }
        const ref = { harness: harnessId, session: key };
        const now = yield* Clock.currentTimeMillis;
        const found = Registry.findBound(yield* registry.agentSessions, ref);
        if (found === undefined) {
          const next = applyAgentEvent(
            { ...ref, state: "", at: 0 },
            event,
            now,
          );
          if (next === undefined || next === "unbind") return;
          const at = yield* worktrees.here(
            event.cwd === "" ? cwd : canonicalPath(event.cwd),
          );
          const current = at.current?.worktree;
          if (current === undefined || !Worktrees.isShelfable(current)) return;
          const { at: _at, ...session } = next;
          return yield* registry.bindAgentSession(session, current.id);
        }
        const session = found.list[found.index];
        if (
          session === undefined ||
          applyAgentEvent(session, event, now) === undefined
        ) {
          return;
        }
        yield* registry.updateAgentSessions((bound) => {
          const again = Registry.findBound(bound, ref);
          const current = again?.list[again.index];
          if (again === undefined || current === undefined) return false;
          const next = applyAgentEvent(current, event, now);
          if (next === undefined) return false;
          if (next === "unbind") again.list.splice(again.index, 1);
          else again.list[again.index] = next;
          return true;
        });
      },
      Effect.ignoreCause({ log: "Debug", message: "agents event" }),
    );

    return Agents.of({
      caller,
      starting,
      autoBind,
      bind,
      unbind,
      idle,
      resume,
      guide,
      event: onEvent,
      statuses,
      setHooks,
    });
  });

export const layer = (binary: string) => Layer.effect(Agents, make(binary));
