// Windows runs a batch file only through cmd.exe, which Node starts as `cmd /d
// /s /c "<line>"` with the line as given, so this is the one place that quotes
// for cmd.
import { basename } from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const BATCH_FILE = /\.(?:bat|cmd)$/i;

export const isBatchFile = (file: string) => BATCH_FILE.test(file);

// PowerShell quotes an argument only around a space, and a file that reads
// one itself (`%~1`) drops those quotes, so a space keeps none of these out.
export const cmdReadsIn = (arg: string) => /[&|<>^"%!\r\n]/.exec(arg)?.[0];

// Each is read as itself after a ^.
const CMD_META = /[()[\]%!^"`<>&|;, *?]/g;

const escaped = (text: string) => text.replace(CMD_META, "^$&");

// As the C runtime reads it back.
const quoted = (arg: string) =>
  arg !== "" && !/[\s"]/.test(arg)
    ? arg
    : `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;

// Arguments are escaped twice, since the file hands them on (`%*`) to a line
// cmd reads again. A file that reads one itself (`%1`) gets it as it is only
// when nothing in it needed escaping.
export const startable = (
  program: string,
  args: ReadonlyArray<string>,
): {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly shell: boolean;
} =>
  isBatchFile(program)
    ? {
        command: [
          escaped(program),
          ...args.map((arg) => escaped(escaped(quoted(arg)))),
        ].join(" "),
        args: [],
        shell: true,
      }
    : { command: program, args, shell: false };

// A bare name is found with cmd's `find`, since Node's spawn finds no batch
// file.
export const startOnWindows = <E, R>(
  find: (name: string) => Effect.Effect<Option.Option<string>, E, R>,
  program: string,
  args: ReadonlyArray<string>,
) =>
  Effect.map(
    basename(program) === program
      ? find(program)
      : Effect.succeed(Option.none<string>()),
    (found) =>
      startable(
        Option.getOrElse(found, () => program),
        args,
      ),
  );
