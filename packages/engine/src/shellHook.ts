import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import { canonicalPath } from "./canonicalPath.ts";
import { flavorNames } from "./flavor.ts";
import { byFamily, byPlatform } from "./platform.ts";
import type { Paths } from "./Paths.ts";
import { isNotFound } from "./platformErrors.ts";

// Covers both PowerShell 7 and Windows PowerShell 5.1.
export type ShellKind = "zsh" | "bash" | "fish" | "powershell";

const UNIX_SHELLS: ReadonlyArray<ShellKind> = ["zsh", "bash", "fish"];

export const SHELL_KINDS: ReadonlyArray<ShellKind> = byFamily({
  posix: UNIX_SHELLS,
  windows: [...UNIX_SHELLS, "powershell" as const],
});

export const isShellKind = (text: string): text is ShellKind =>
  SHELL_KINDS.some((kind) => kind === text);

export type HookNames = { readonly binary: string; readonly alias: string };

// Never inherited by child processes so nested sm commands cannot chdir the
// user's shell.
export const CD_FILE_ENV = "SHIGOMORI_CD_FILE";

export const cdDirective = (target: string) => `${target}\n`;

const wrapperHeader = (names: HookNames, kindNote: string) =>
  `# Shigoto no Mori shell integration (${names.binary} shell init${kindNote}). The wrapper
# hands the real binary a directive file via ${CD_FILE_ENV}. When a
# command wants this shell somewhere (cd, create), it writes the target
# path there and the wrapper cd's. The file carries a raw path, never
# shell code.
`;

// Keyed by alias so prod and dev wrappers coexist.
const wrapHelper = ({ alias }: HookNames) =>
  `__${alias.replaceAll("-", "_")}_wrap`;

const posixWrapper = (names: HookNames) => {
  const helper = wrapHelper(names);
  return `${wrapperHeader(names, "")}${helper}() {
  local bin="$1" tmp rc dir
  shift
  tmp="$(command mktemp)" || { command "$bin" "$@"; return; }
  ${CD_FILE_ENV}="$tmp" command "$bin" "$@"
  rc=$?
  if [ -s "$tmp" ]; then
    IFS= read -r dir <"$tmp"
    [ -d "$dir" ] && cd -- "$dir"
  fi
  command rm -f -- "$tmp"
  return "$rc"
}
${[names.binary, names.alias]
  .map((name) => `${name}() { ${helper} ${name} "$@"; }\n`)
  .join("")}`;
};

const fishWrapper = (names: HookNames) => {
  const helper = wrapHelper(names);
  return `${wrapperHeader(names, " fish")}function ${helper}
    set -l bin $argv[1]
    set -e argv[1]
    set -l tmp (command mktemp)
    or begin
        command $bin $argv
        return $status
    end
    ${CD_FILE_ENV}=$tmp command $bin $argv
    set -l rc $status
    if test -s $tmp
        set -l dir (command head -n 1 -- $tmp)
        if test -d "$dir"
            cd -- $dir
        end
    end
    command rm -f -- $tmp
    return $rc
end
${[names.binary, names.alias]
  .map(
    (name) =>
      `function ${name} --wraps ${name}\n    ${helper} ${name} $argv\nend\n`,
  )
  .join("")}`;
};

// PowerShell has no per-command env, so clear the var in finally. Forward
// $input only when piped so an empty pipe does not steal the TTY. Targets 5.1
// too.
const powerShellWrapper = (names: HookNames) => {
  const helper = wrapHelper(names);
  return `${wrapperHeader(names, " powershell")}function ${helper} {
    param([string]$Name, [object[]]$Arguments)
    $app = Get-Command $Name -CommandType Application -TotalCount 1 -ErrorAction Stop
    $tmp = [System.IO.Path]::GetTempFileName()
    $env:${CD_FILE_ENV} = $tmp
    try {
        if ($MyInvocation.ExpectingInput) { $input | & $app @Arguments } else { & $app @Arguments }
    } finally {
        Remove-Item Env:${CD_FILE_ENV} -ErrorAction Ignore
    }
    $dir = Get-Content -LiteralPath $tmp -Encoding UTF8 -TotalCount 1 -ErrorAction Ignore
    Remove-Item -LiteralPath $tmp -ErrorAction Ignore
    if ($dir -and (Test-Path -LiteralPath $dir -PathType Container)) {
        Set-Location -LiteralPath $dir
    }
}
${[names.binary, names.alias]
  .map(
    (name) =>
      `function ${name} { if ($MyInvocation.ExpectingInput) { $input | ${helper} ${name} $args } else { ${helper} ${name} $args } }\n`,
  )
  .join("")}`;
};

export const wrapperSnippet = (names: HookNames, kind: ShellKind) => {
  if (kind === "fish") return fishWrapper(names);
  if (kind === "powershell") return powerShellWrapper(names);
  return posixWrapper(names);
};

const hookBeginMarker = ({ alias }: HookNames) =>
  `# >>> ${alias} shell integration >>>`;

const hookEndMarker = ({ alias }: HookNames) =>
  `# <<< ${alias} shell integration <<<`;

// Guard keeps shell startup silent if the binary is removed.
const hookLines = (names: HookNames, kind: ShellKind) => [
  hookBeginMarker(names),
  kind === "powershell"
    ? `if (Get-Command ${names.binary} -CommandType Application -ErrorAction Ignore) { ${names.binary} shell init powershell | Out-String | Invoke-Expression }`
    : `command -v ${names.binary} >/dev/null 2>&1 && eval "$(command ${names.binary} shell init ${kind})"`,
  hookEndMarker(names),
];

export const fishHookContent = (names: HookNames) =>
  `${hookBeginMarker(names)}
# Managed by \`${names.binary} shell install\`. Edits here are overwritten.
if command -q ${names.binary}
    command ${names.binary} shell init fish | source
end
${hookEndMarker(names)}
`;

const hookLineOurs = (names: HookNames, line: string) => {
  const trimmed = line.trim();
  return (
    trimmed === "" ||
    trimmed.startsWith("#") ||
    trimmed.includes(`${names.binary} shell init`)
  );
};

// "broken" means a begin marker without an end marker, so we refuse to guess
// where user config resumes.
type HookSpan =
  | { readonly kind: "none" }
  | { readonly kind: "broken" }
  | {
      readonly kind: "found";
      readonly begin: number;
      readonly end: number;
      readonly ours: boolean;
    };

const findHookSpan = (
  names: HookNames,
  lines: ReadonlyArray<string>,
): HookSpan => {
  const begin = lines.findIndex(
    (line) => line.trim() === hookBeginMarker(names),
  );
  if (begin < 0) return { kind: "none" };
  for (let end = begin + 1; end < lines.length; end++) {
    if ((lines[end] ?? "").trim() === hookEndMarker(names)) {
      const ours = lines
        .slice(begin + 1, end)
        .every((inner) => hookLineOurs(names, inner));
      return { kind: "found", begin, end, ours };
    }
  }
  return { kind: "broken" };
};

export type HookPlace = {
  readonly names: HookNames;
  readonly home: string;
  readonly zdotdir: string;
  readonly configHome: string;
  readonly profile: string;
};

export const hookNames = (paths: Paths["Service"]): HookNames => ({
  binary: paths.binaryName,
  alias: flavorNames(paths.flavor).alias,
});

export const hookPlace = (
  paths: Paths["Service"],
  shell: {
    readonly zdotdir: string;
    readonly configHome: string;
    readonly program: string;
  },
) =>
  Effect.map(
    askPowerShell(shell.program),
    ({ profile, policy }): { place: HookPlace; policy: string } => ({
      place: {
        names: hookNames(paths),
        home: paths.home,
        configHome: shell.configHome || paths.configHome,
        zdotdir: shell.zdotdir,
        profile,
      },
      policy,
    }),
  );

export const reloadCommand = (kind: ShellKind) =>
  kind === "powershell" ? ". $PROFILE.CurrentUserAllHosts" : `exec ${kind}`;

const noPowerShell = { profile: "", policy: "" };

// Ask PowerShell directly because Documents may be redirected (e.g. OneDrive).
const askPowerShell = (program: string) =>
  byFamily({
    posix: Effect.succeed(noPowerShell),
    windows: Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const output = yield* spawner.string(
        ChildProcess.make(program, [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$PROFILE.CurrentUserAllHosts;Get-ExecutionPolicy",
        ]),
      );
      const [profile = "", policy = ""] = output.trim().split(/\r?\n/);
      return { profile: canonicalPath(profile.trim()), policy: policy.trim() };
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed(() => noPowerShell),
    ),
  });

// Preserve UTF-16LE (common for PowerShell profiles) and keep all other files
// as raw bytes to preserve unknown encodings.
type Encoding = "utf-16le" | "bytes";

export type ConfigText = {
  readonly text: string;
  readonly encoding: Encoding;
};

export const decodeConfig = (bytes: Uint8Array): ConfigText =>
  bytes[0] === 0xff && bytes[1] === 0xfe
    ? {
        text: Buffer.from(bytes.subarray(2)).toString("utf16le"),
        encoding: "utf-16le",
      }
    : { text: Buffer.from(bytes).toString("latin1"), encoding: "bytes" };

export const encodeConfig = ({ text, encoding }: ConfigText): Uint8Array =>
  encoding === "utf-16le"
    ? new Uint8Array([0xff, 0xfe, ...Buffer.from(text, "utf16le")])
    : new Uint8Array(Buffer.from(text, "latin1"));

const hookPath = (place: HookPlace, kind: ShellKind) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    if (kind === "zsh") {
      return path.join(
        place.zdotdir === "" ? place.home : place.zdotdir,
        ".zshrc",
      );
    }
    if (kind === "bash") {
      // macOS terminals and Git Bash run bash as a login shell, which skips
      // .bashrc. Reuse the first existing login file so we do not shadow
      // another.
      const loginFile = (none: string) =>
        Effect.gen(function* () {
          for (const name of [".bash_profile", ".bash_login", ".profile"]) {
            const candidate = path.join(place.home, name);
            const isFile = yield* fs.stat(candidate).pipe(
              Effect.map((info) => info.type === "File"),
              Effect.orElseSucceed(() => false),
            );
            if (isFile) return candidate;
          }
          return path.join(place.home, none);
        });
      return yield* byPlatform({
        darwin: loginFile(".bash_profile"),
        linux: Effect.succeed(path.join(place.home, ".bashrc")),
        // Without a login file, Git Bash creates .bash_profile to source
        // .bashrc.
        win32: loginFile(".bashrc"),
      });
    }
    if (kind === "powershell") return place.profile;
    return path.join(
      place.configHome,
      "fish",
      "conf.d",
      `${place.names.alias}.fish`,
    );
  });

export type Hook = { readonly shell: ShellKind; readonly path: string } & (
  | { readonly state: "missing"; readonly file: ConfigText | undefined }
  | { readonly state: "modified" }
  | {
      readonly state: "unreadable";
      readonly error: PlatformError.PlatformError | undefined;
    }
  | {
      readonly state: "installed";
      readonly file: ConfigText;
      readonly current: boolean;
    }
);

export const inspectHook = (place: HookPlace, kind: ShellKind) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const at = { shell: kind, path: yield* hookPath(place, kind) };
    if (at.path === "") {
      return { ...at, state: "unreadable", error: undefined } satisfies Hook;
    }
    const read = yield* fs.readFile(at.path).pipe(Effect.result);
    if (Result.isFailure(read)) {
      return isNotFound(read.failure)
        ? ({ ...at, state: "missing", file: undefined } satisfies Hook)
        : ({ ...at, state: "unreadable", error: read.failure } satisfies Hook);
    }
    const file = decodeConfig(read.success);
    const { text } = file;
    if (kind === "fish") {
      // The drop-in file is wholly ours, so the begin marker alone marks it
      // installed.
      return text.includes(hookBeginMarker(place.names))
        ? ({
            ...at,
            state: "installed",
            file,
            current: text === fishHookContent(place.names),
          } satisfies Hook)
        : ({ ...at, state: "modified" } satisfies Hook);
    }
    const lines = text.split("\n");
    const span = findHookSpan(place.names, lines);
    if (span.kind === "none") {
      return { ...at, state: "missing", file } satisfies Hook;
    }
    if (span.kind === "broken" || !span.ours) {
      return { ...at, state: "modified" } satisfies Hook;
    }
    return {
      ...at,
      state: "installed",
      file,
      current:
        lines
          .slice(span.begin, span.end + 1)
          .map((line) => line.replace(/\r$/, ""))
          .join("\n") === hookLines(place.names, kind).join("\n"),
    } satisfies Hook;
  });

// POSIX shells treat \r as part of commands, so only PowerShell preserves CRLF.
export const withHook = (
  names: HookNames,
  kind: ShellKind,
  text: string | undefined,
) => {
  const crlf = kind === "powershell" && (text?.includes("\r\n") ?? false);
  const block = hookLines(names, kind);
  const lines = (text ?? "").split("\n");
  const span = findHookSpan(names, lines);
  if (span.kind !== "found") {
    const eol = crlf ? "\r\n" : "\n";
    const kept = (text ?? "").replace(crlf ? /(\r?\n)+$/ : /\n+$/, "");
    return `${kept === "" ? "" : `${kept}${eol}${eol}`}${block.join(eol)}${eol}`;
  }
  return [
    ...lines.slice(0, span.begin),
    ...block.map((line) => (crlf ? `${line}\r` : line)),
    ...lines.slice(span.end + 1),
  ].join("\n");
};

export const withoutHook = (names: HookNames, text: string) => {
  const lines = text.split("\n");
  const span = findHookSpan(names, lines);
  if (span.kind !== "found") return text;
  const begin =
    span.begin > 0 && (lines[span.begin - 1] ?? "").trim() === ""
      ? span.begin - 1
      : span.begin;
  return [...lines.slice(0, begin), ...lines.slice(span.end + 1)].join("\n");
};
