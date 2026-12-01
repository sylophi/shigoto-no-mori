// Git Bash is found from the git on PATH, never as a `bash` on PATH, which
// may be WSL's.
import { shellQuote } from "@shigomori/contracts/lifecycleScripts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { cmdReadsIn, isBatchFile } from "../batchFiles.ts";
import { envVar } from "../environment.ts";
import {
  findExecutable,
  joinSearchPath,
  pathExtensions,
} from "../executables.ts";
import { NoScriptShell } from "./documents.ts";

export const makeWindows = Effect.fnUntraced(function* (nativefs: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  // <install>/usr/bin, not the launchers in <install>/bin, which run bash as
  // a child of their own. Read once, as PATH is.
  const gitBash = yield* Effect.cached(
    Effect.gen(function* () {
      const execPath = yield* spawner
        .string(ChildProcess.make("git", ["--exec-path"]))
        .pipe(Effect.mapError((cause) => new NoScriptShell({ cause })));
      const environment = path.resolve(execPath.trim(), "..", "..");
      const gitRoot = path.dirname(environment);
      const usrBin = path.join(gitRoot, "usr", "bin");
      const found = yield* fs
        .exists(path.join(usrBin, "bash.exe"))
        .pipe(Effect.orElseSucceed(() => false));
      if (!found) return yield* new NoScriptShell({ gitRoot });
      return { environment, usrBin };
    }),
  );

  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  const powerShell = yield* Effect.cached(
    Effect.gen(function* () {
      const pwsh = yield* findExecutable("pwsh").pipe(
        Effect.provideContext(platform),
      );
      const program = Option.isSome(pwsh)
        ? pwsh.value
        : path.join(
            yield* envVar("SYSTEMROOT"),
            "System32",
            "WindowsPowerShell",
            "v1.0",
            "powershell.exe",
          );
      return {
        program,
        args: ["-NoLogo"],
        env: {},
        syntax: "powershell" as const,
        login: false,
      };
    }),
  );

  const shShell = (program: string, env: Readonly<Record<string, string>>) => ({
    program,
    args: [],
    env,
    runArgs: (script: string, args: ReadonlyArray<string> = []) =>
      gitBashShArgs(script, args),
    runCommand: (script: string) => [program, "-c", script],
  });

  const sh = Effect.map(gitBash, ({ usrBin }) =>
    shShell(path.join(usrBin, "sh.exe"), {}),
  );

  return {
    // Not a login shell: on Windows a process already has the user's PATH.
    // This adds what Git Bash's launcher would, as git gives its hooks.
    script: Effect.gen(function* () {
      const { environment, usrBin } = yield* gitBash;
      return shShell(path.join(usrBin, "bash.exe"), {
        MSYSTEM: path.basename(environment).toUpperCase(),
        PATH: joinSearchPath([
          path.join(environment, "bin"),
          usrBin,
          yield* envVar("PATH"),
        ]),
      });
    }),
    findForScript: (name: string) =>
      findForGitBash(name).pipe(Effect.provideContext(platform)),
    interactive: powerShell,
    // PowerShell quotes a batch file's arguments only around a space, so one
    // with a character cmd reads can't go to one.
    untypable: Effect.fnUntraced(function* (
      program: string,
      args: ReadonlyArray<string>,
      what: string,
    ) {
      const read = args.map(cmdReadsIn).find((c) => c !== undefined);
      if (read === undefined) return Option.none<string>();
      const found = yield* findForPowerShell(program).pipe(
        Effect.provideContext(platform),
      );
      return Option.isSome(found) && isBatchFile(found.value)
        ? Option.some(
            `${program} is a batch file (${found.value}), and ${what} can't be passed to it, since cmd would read its ${JSON.stringify(read)}.`,
          )
        : Option.none<string>();
    }),
    sh,
    // Git Bash's sh rewrites an argument that reads as a POSIX path (a commit
    // message `/fix the docs`) for a non-MSYS program like git.
    // MSYS2_ARG_CONV_EXCL keeps them as they are.
    containedSh: (script: string, args: ReadonlyArray<string>) =>
      Effect.map(sh, ({ program }) => ({
        program: nativefs,
        args: ["job", program, ...gitBashShArgs(script, args)],
        env: {
          MSYS2_ARG_CONV_EXCL: args
            .filter((arg) => arg.includes("/"))
            .join(";"),
        },
      })),
  };
});

// The sh script beside a package manager's batch file ends on Ctrl+C without
// cmd's "Terminate batch job" prompt.
const findForGitBash = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* findExecutable(name);
  if (Option.isNone(found) || !isBatchFile(found.value)) return found;
  const script = found.value.slice(0, -path.extname(found.value).length);
  const info = yield* fs.stat(script).pipe(Effect.option);
  return Option.isSome(info) && info.value.type === "File"
    ? Option.some(script)
    : found;
});

// PowerShell's lookup: in each PATH directory, a script before PATHEXT's
// extensions.
const findForPowerShell = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exts = [".ps1", ...(yield* pathExtensions())];
  for (const dir of (yield* envVar("PATH")).split(";")) {
    if (dir === "") continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
        return Option.some(candidate);
      }
    }
  }
  return Option.none<string>();
});

// Git Bash's sh re-parses the Windows command line: it globs what is
// unquoted (`@{u}` becomes `@u`) and takes ' as a quote, while Node quotes
// only around a space or a quote. So the script goes as one line (always
// with a space) and each argument is quoted for sh. Inside quotes sh reads
// two backslashes as one where Node doesn't, so those runs go doubled.
const gitBashShArgs = (
  script: string,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const [zero, ...rest] = args;
  const line = [
    ...(zero === undefined ? [] : [`BASH_ARGV0=${shellQuote(zero)}`]),
    `set -- ${rest.map(shellQuote).join(" ")}`,
    script,
  ].join("; ");
  return ["-c", line.replace(/\\+(?=[^"\\])/g, "$&$&")];
};
