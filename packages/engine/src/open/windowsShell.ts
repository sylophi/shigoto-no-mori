import { typedLines } from "@shigomori/contracts/typedLines";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Config from "../Config.ts";
import * as Shells from "../Shells.ts";
import type { CommandsArea } from "./commands.ts";
import type { Desktop, LauncherTable } from "./desktop.ts";
import { LaunchFailed, NoWindowsApp } from "./documents.ts";

export const windowsLaunchers: LauncherTable = {
  placesOf: (app) => app.programs ?? [],
  lookIn: "PATH",
  fileManager: true,
};

const WINDOWS_TERMINAL = "windows-terminal";

// A program can read a `/` path as a switch.
const native = (path: string) => path.replaceAll("/", "\\");

// Windows Terminal splits commands at every unescaped `;`, even inside a
// folder's name, and reads `\` as an escape.
const forTerminal = (arg: string) =>
  arg.replaceAll("\\", "/").replaceAll(";", "\\;");

const { quote, cd } = typedLines.powershell;

// No command line parser reads into -EncodedCommand.
const encoded = (script: string) =>
  Buffer.from(script, "utf16le").toString("base64");

// Set as a location, since Windows PowerShell can't start in a folder whose
// name has brackets.
const inFolder = (folder: string, command: string) =>
  `${cd(folder)}\n${command}`;

export const makeWindowsShell = ({ run, onScreen }: CommandsArea) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const path = yield* Path.Path;
    const shells = yield* Shells.Shells;
    const config = yield* Config.Config;

    // Detached, so it has no console of ours and outlives the engine.
    const start = (
      label: string,
      program: string,
      args: ReadonlyArray<string>,
    ) =>
      Effect.scoped(
        Effect.flatMap(
          spawner.spawn(
            ChildProcess.make(program, args, {
              detached: true,
              stdin: "ignore",
              stdout: "ignore",
              stderr: "ignore",
            }),
          ),
          (handle) => Effect.asVoid(handle.unref),
        ),
      ).pipe(
        Effect.mapError(
          (error) => new LaunchFailed({ label, said: error.message }),
        ),
      );

    const shellIn = (folder: string, command: string) =>
      Effect.map(shells.interactive, ({ program, args }) => ({
        program,
        args: [
          ...args,
          "-NoExit",
          "-EncodedCommand",
          encoded(inFolder(folder, command)),
        ],
      }));

    // A console of its own comes only with Start-Process, asked of a
    // PowerShell no one sees.
    const powerShellWindow = Effect.fnUntraced(function* (
      label: string,
      folder: string,
      command: string,
    ) {
      const { program, args } = yield* shellIn(folder, command);
      yield* run(label, program, [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        encoded(
          `Start-Process -FilePath ${quote(program)} -ArgumentList ${args.map(quote).join(",")}`,
        ),
      ]);
    });

    return {
      openApp: (label, found, target) => {
        switch (path.parse(found).name.toLowerCase()) {
          case "wt":
            return start(label, found, ["-d", forTerminal(target)]);
          case "pwsh":
          case "powershell":
            return powerShellWindow(label, target, "");
          default:
            return start(label, found, [native(target)]);
        }
      },
      startApp: start,
      openFile: (label, file, runnable) =>
        runnable
          ? start(label, "notepad.exe", [native(file)])
          : onScreen(label, [native(file)]),
      inTerminalApp: Effect.fnUntraced(
        function* (label, command, folder, chosen, installed) {
          const terminal =
            chosen === "powershell"
              ? undefined
              : yield* installed(WINDOWS_TERMINAL);
          if (terminal === undefined) {
            return yield* powerShellWindow(label, folder, command);
          }
          const { program, args } = yield* shellIn(folder, command);
          return yield* start(
            label,
            "wt.exe",
            [program, ...args].map(forTerminal),
          );
        },
      ),
      terminal: config.device("terminal"),
      openOwnApp: Effect.fail(new NoWindowsApp()),
    } satisfies Desktop;
  });
