import { scriptEnvOf } from "@shigomori/contracts/scriptEnv";
import type { ShellSyntax } from "@shigomori/contracts/schemas";
import type { TerminalId } from "@shigomori/contracts/schemas/launchers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Config from "./Config.ts";
import * as Launchers from "./Launchers.ts";
import * as Paths from "./Paths.ts";
import { errnoText, isAbsent } from "./platformErrors.ts";
import { isRunnable } from "./executables.ts";
import * as Shells from "./Shells.ts";
import { typedLines } from "@shigomori/contracts/typedLines";
import * as Usage from "./Usage.ts";
import * as Worktrees from "./Worktrees.ts";
import { makeCommands } from "./open/commands.ts";
import { type Desktop, thisDesktop } from "./open/desktop.ts";
import {
  type AppNotOpened,
  LaunchFailed,
  type NoAppWindow,
  type NoWindowsApp,
} from "./open/documents.ts";
export { LaunchFailed } from "./open/documents.ts";

export class UnknownLauncher extends Schema.TaggedError<UnknownLauncher>()(
  "UnknownLauncher",
  { tool: Schema.String, labels: Schema.Array(Schema.String) },
) {
  get documentCode(): string {
    return "unknown-launcher";
  }

  override get message(): string {
    return `Unknown tool ${JSON.stringify(this.tool)}. Available: ${this.labels.join(", ")}.`;
  }
}

export class MissingFile extends Schema.TaggedError<MissingFile>()(
  "MissingFile",
  { path: Schema.String },
) {
  get documentCode(): string {
    return "missing-file";
  }

  override get message(): string {
    return `No file at ${this.path}.`;
  }
}

export class NotAFile extends Schema.TaggedError<NotAFile>()("NotAFile", {
  path: Schema.String,
}) {
  override get message(): string {
    return `${this.path} is a folder.`;
  }
}

export class NoDevApp extends Schema.TaggedError<NoDevApp>()("NoDevApp", {}) {
  override get message(): string {
    return "This is the dev CLI, and the dev app isn't installed. Run `pnpm dev` in a checkout instead.";
  }
}

// As Go's url.QueryEscape writes it into a deep link.
const queryEscape = (text: string) =>
  encodeURIComponent(text)
    .replaceAll(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    .replaceAll("%20", "+");

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Its id first, then its label or the part of its id after the colon, letter
// case aside.
const matching = (entries: ReadonlyArray<Launchers.Launchable>, tool: string) =>
  entries.find(({ id }) => same(id, tool)) ??
  entries.find(
    ({ id, label }) =>
      same(label, tool) ||
      (id.includes(":") && same(id.slice(id.indexOf(":") + 1), tool)),
  );

// Provided by the app's host around its own opens. Without it (the CLI),
// Terminal opens instead.
export class AppTerminal extends Context.Service<
  AppTerminal,
  {
    readonly run: (
      located: Worktrees.Located,
      command: string,
    ) => Effect.Effect<void, Error>;
  }
>()("sm/engine/AppTerminal") {}

// `line` is typed only once the terminal's shell is known to hand the args over
// as they are (Shells' untypable). `what` names them in the message when it
// doesn't.
export type TypedCommand<E> = {
  readonly label: string;
  readonly what: string;
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly line: (
    lines: (typeof typedLines)[ShellSyntax],
  ) => Effect.Effect<string, E>;
};

export class Open extends Context.Service<
  Open,
  {
    readonly open: (
      located: Worktrees.Located,
      tool: string,
    ) => Effect.Effect<Launchers.Launchable, UnknownLauncher | LaunchFailed>;
    readonly inTerminal: <E>(
      where: string | Worktrees.Located,
      command: TypedCommand<E>,
      terminal?: TerminalId,
    ) => Effect.Effect<void, LaunchFailed | E>;
    // With the file's default app while the setting is unset or no longer
    // installed.
    readonly edit: (
      located: Worktrees.Located,
      file: string,
    ) => Effect.Effect<string, MissingFile | NotAFile | LaunchFailed>;
    readonly app: Effect.Effect<
      void,
      AppNotOpened | NoDevApp | NoAppWindow | NoWindowsApp
    >;
  }
>()("sm/engine/Open") {}

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { flavor } = yield* Paths.Paths;
  const launchers = yield* Launchers.Launchers;
  const shells = yield* Shells.Shells;
  const worktrees = yield* Worktrees.Worktrees;
  const usage = yield* Usage.Usage;
  const config = yield* Config.Config;
  const commands = yield* makeCommands;
  const { launched, onScreen } = commands;
  const desktop: Desktop = yield* thisDesktop().make(commands);

  // Terminal when the chosen one isn't installed, or the app's own can't take
  // it. Without `entries` the chosen terminal is looked up.
  const inTerminal = (
    label: string,
    command: string,
    where: string | Worktrees.Located,
    entries?: ReadonlyArray<Launchers.Launchable>,
    picked?: TerminalId,
  ) =>
    Effect.gen(function* () {
      const chosen = picked ?? (yield* desktop.terminal);
      const appTerminal = yield* Effect.serviceOption(AppTerminal);
      if (
        chosen === "app" &&
        typeof where !== "string" &&
        Option.isSome(appTerminal)
      ) {
        return yield* appTerminal.value
          .run(where, command)
          .pipe(
            Effect.mapError(
              (error) => new LaunchFailed({ label, said: error.message }),
            ),
          );
      }
      const folder = typeof where === "string" ? where : where.worktree.path;
      return yield* desktop.inTerminalApp(
        label,
        command,
        folder,
        chosen,
        (id) =>
          entries === undefined
            ? launchers.installed(id)
            : Effect.succeed(
                entries.find(
                  (entry) => entry.kind === "detected" && entry.app.id === id,
                ),
              ),
      );
    });

  const launch = (
    entry: Launchers.Launchable,
    located: Worktrees.Located,
    entries: ReadonlyArray<Launchers.Launchable>,
  ) =>
    Effect.gen(function* () {
      const where = located.worktree.path;
      switch (entry.kind) {
        case "custom": {
          const context = yield* worktrees.scriptContext(located);
          return yield* Effect.scoped(
            Effect.gen(function* () {
              const script = yield* shells.script;
              const sh = yield* shells.sh;
              const handle = yield* spawner.spawn(
                ChildProcess.make(
                  sh.program,
                  sh.runArgs(
                    `"$0" "$@" </dev/null >/dev/null 2>&1 &`,
                    script.runCommand(entry.command),
                  ),
                  {
                    cwd: where,
                    detached: true,
                    extendEnv: true,
                    env: {
                      ...script.env,
                      ...scriptEnvOf(context, entry.label),
                      SHIGOMORI_WORKSPACE_PATH: where,
                    },
                    stdin: "ignore",
                  },
                ),
              );
              // Unreferenced, so the scope's close leaves the group the
              // launched command shares with its sh alone.
              yield* Effect.asVoid(handle.unref);
              yield* handle.exitCode;
            }),
          ).pipe(
            Effect.mapError(
              (error) =>
                new LaunchFailed({ label: entry.label, said: error.message }),
            ),
          );
        }
        case "detected": {
          const { app } = entry;
          if (app.inTerminal !== undefined) {
            return yield* inTerminal(
              entry.label,
              app.inTerminal,
              located,
              entries,
            );
          }
          if (app.deepLink !== undefined) {
            return yield* onScreen(entry.label, [
              app.deepLink.replaceAll("{path}", queryEscape(where)),
            ]);
          }
          if (app.cli !== undefined && entry.cliOnPath) {
            if ((yield* launched(app.cli, [where])) === 0) return;
          }
          const { target } = entry;
          if (target === Launchers.FILE_MANAGER) {
            return yield* onScreen(entry.label, [where]);
          }
          if (target === undefined) {
            return yield* new LaunchFailed({
              label: entry.label,
              said: `No installed app found for ${app.label}.`,
            });
          }
          if (app.openArgs !== undefined && app.openArgs.length > 0) {
            return yield* desktop.startApp(
              entry.label,
              target,
              app.openArgs.map((arg) => arg.replaceAll("{path}", where)),
            );
          }
          return yield* desktop.openApp(entry.label, target, where);
        }
      }
    });

  const open = Effect.fn("Open.open")(function* (
    located: Worktrees.Located,
    tool: string,
  ) {
    const entries = yield* launchers.launchable(located.project);
    const entry = matching(entries, tool);
    if (entry === undefined) {
      return yield* new UnknownLauncher({
        tool,
        labels: entries.map(({ label }) => label),
      });
    }
    yield* launch(entry, located, entries);
    // Best effort: the launch went through.
    yield* usage.record("launcher", "", entry.id).pipe(Effect.ignoreCause);
    return entry;
  });

  const typedInTerminal = <E>(
    terminalLabel: string,
    where: string | Worktrees.Located,
    { label, what, program, args, line }: TypedCommand<E>,
    terminal?: TerminalId,
  ) =>
    Effect.gen(function* () {
      const refused = yield* shells.untypable(program, args, what);
      if (Option.isSome(refused)) {
        return yield* new LaunchFailed({ label, said: refused.value });
      }
      const { syntax } = yield* shells.interactive;
      yield* inTerminal(
        terminalLabel,
        yield* line(typedLines[syntax]),
        where,
        undefined,
        terminal,
      );
    });

  const edit = Effect.fn("Open.edit")(function* (
    located: Worktrees.Located,
    file: string,
  ) {
    const where = located.worktree.path;
    const absolute = path.resolve(where, file);
    const label = path.basename(absolute);
    const info = yield* fs.stat(absolute).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          isAbsent(error)
            ? Effect.fail(new MissingFile({ path: absolute }))
            : Effect.fail(new LaunchFailed({ label, said: errnoText(error) })),
      }),
    );
    if (info.type === "Directory") {
      return yield* new NotAFile({ path: absolute });
    }
    const chosen = (yield* config.device("editor")) ?? "";
    const entry = (yield* launchers.launchable(located.project)).find(
      (candidate) =>
        candidate.kind === "detected" &&
        candidate.app.id === chosen &&
        candidate.app.editor === true,
    );
    if (entry?.kind !== "detected") {
      yield* desktop.openFile(
        label,
        absolute,
        yield* isRunnable(absolute, info.mode),
      );
      return absolute;
    }
    const { app } = entry;
    if (app.inTerminal !== undefined) {
      const program = app.inTerminal.trim().split(/\s+/)[0] ?? "";
      yield* typedInTerminal(label, located, {
        label,
        what: "the file's name",
        program,
        args: [absolute],
        line: (lines) => Effect.succeed(`${program} ${lines.path(absolute)}`),
      });
      return absolute;
    }
    // So the file opens in the window that has the worktree rather than the
    // last one used.
    if (app.cli !== undefined && entry.cliOnPath) {
      if ((yield* launched(app.cli, [where, absolute])) === 0) return absolute;
    }
    const { target } = entry;
    if (target === undefined || target === Launchers.FILE_MANAGER) {
      return yield* new LaunchFailed({
        label,
        said: `No installed app found for ${app.label}.`,
      });
    }
    yield* desktop.openApp(label, target, absolute);
    return absolute;
  });

  const app = Effect.gen(function* () {
    if (flavor === "dev") return yield* new NoDevApp();
    return yield* desktop.openOwnApp;
  }).pipe(Effect.withSpan("Open.app"));

  return Open.of({
    open,
    inTerminal: Effect.fn("Open.inTerminal")(function* <E>(
      where: string | Worktrees.Located,
      command: TypedCommand<E>,
      terminal?: TerminalId,
    ) {
      yield* typedInTerminal("the terminal", where, command, terminal);
    }),
    edit,
    app,
  });
});

export const layer = Layer.effect(Open, make);
