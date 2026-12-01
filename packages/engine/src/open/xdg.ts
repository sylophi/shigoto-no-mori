import * as Effect from "effect/Effect";
import type { CommandsArea } from "./commands.ts";
import type { Desktop, LauncherTable } from "./desktop.ts";
import { LaunchFailed, NoAppWindow } from "./documents.ts";

// Only by tools on PATH, never at a path.
export const linuxLaunchers: LauncherTable = {
  placesOf: () => [],
  lookIn: () => [],
  fileManager: false,
};

const noApp = (label: string) =>
  Effect.fail(
    new LaunchFailed({ label, said: "Linux has no app at a path to open" }),
  );

export const makeXdg = ({ onScreen }: CommandsArea) =>
  Effect.succeed({
    openApp: noApp,
    startApp: noApp,
    // xdg-open goes by the file's type, which hands a script to its editor.
    openFile: (label, file) => onScreen(label, [file]),
    inTerminalApp: (label, command) =>
      Effect.fail(
        new LaunchFailed({
          label,
          said: `Linux has no terminal app for sm to open, so run \`${command}\` in a terminal of your own`,
        }),
      ),
    terminal: Effect.succeed("app" as const),
    openOwnApp: Effect.fail(new NoAppWindow()),
  } satisfies Desktop);
