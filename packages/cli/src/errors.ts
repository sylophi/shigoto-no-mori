import { constants } from "node:os";
import {
  type ErrorDocument,
  errorDocument,
  isUsage,
  withHint,
} from "@shigomori/engine/errorDocument";
import { byHostKind } from "@shigomori/engine/platform";
import { storeErrorOf } from "@shigomori/engine/storeErrors";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as CliError from "effect/cli/CliError";
import * as Schema from "effect/Schema";
import { emit, note, Output, styles } from "./output.ts";

export class UsageError extends Schema.TaggedError<UsageError>()("UsageError", {
  problem: Schema.String,
}) {
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    return this.problem;
  }
}

export class ExitCode extends Schema.TaggedError<ExitCode>()("ExitCode", {
  code: Schema.Int,
}) {}

const CRASHES = new Set([
  "SIGSEGV",
  "SIGBUS",
  "SIGILL",
  "SIGFPE",
  "SIGABRT",
  "SIGTRAP",
  "SIGSYS",
]);

// sm dies of the same signal (main.ts), so the caller sees a shell's 128+n. A
// crash signal is only reported, since raising it on sm would read as sm
// crashing.
export class Killed extends Schema.TaggedError<Killed>()("Killed", {
  signal: Schema.String,
}) {
  get raised(): boolean {
    return !CRASHES.has(this.signal);
  }
}

// v2's files don't take a hook's or a command's side bookkeeping.
export const unlessUnmigrated = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.asVoid,
    Effect.catchCauseIf(
      (cause) => storeErrorOf(Cause.squash(cause))?.category === "unmigrated",
      () => Effect.void,
    ),
  );

export class Cancelled extends Schema.TaggedError<Cancelled>()(
  "Cancelled",
  {},
) {
  override get message(): string {
    return "Cancelled.";
  }
}

const NAMESPACE_USAGE: Readonly<Record<string, string>> = {
  projects:
    "projects <list|icon|add|clone|unregister|delete|relocate|config> [args]",
  "projects config":
    "projects config <list|get|set|unset|edit|read|launcher|carryover> [args]",
  config: "config <list|read|get|set|unset|launcher|edit> [args]",
  devices: byHostKind({
    app: "devices [-p <project>], or devices <share|control|reachable> [on|off]",
    headless:
      "devices [-p <project>], devices <share|control> [on|off], or devices <rename|icon|remove> [args]",
  }),
  shell: "shell <install|uninstall|status|init>",
  data: "data [move <folder> | reset]",
  agents:
    "agents <install|uninstall|status|bind|unbind|idle|resume|event> [args]",
};

export const unknownCommand = (
  path: ReadonlyArray<string>,
  word: string,
  binaryName: string,
) => {
  const usage = NAMESPACE_USAGE[path.join(" ")];
  return usage === undefined
    ? `Unknown command "${word}". Run \`${binaryName} --help\`.`
    : `Unknown subcommand "${word}". Usage: ${binaryName} ${usage}`;
};

export const report = (
  error: unknown,
  usageOf: (path: ReadonlyArray<string>) => string | undefined,
) =>
  Effect.gen(function* () {
    const problems = error instanceof CliError.ShowHelp ? error.errors : [];
    if (error instanceof ExitCode) return error.code;
    if (error instanceof Killed) {
      return 128 + (constants.signals[error.signal as NodeJS.Signals] ?? 0);
    }
    const { json, stderrColor, binaryName } = yield* Effect.service(Output);
    const path =
      error instanceof CliError.ShowHelp ? error.commandPath.slice(1) : [];
    const [problem] = problems;
    const document: ErrorDocument =
      problem !== undefined
        ? { error: usageOf(path) ?? problem.message }
        : errorDocument(error);
    if (json) {
      yield* emit({ ok: false, ...document });
    } else {
      yield* note(
        `${styles(stderrColor).red(`${binaryName}:`)} ${withHint(document.error, document.hint)}`,
      );
    }
    return problem !== undefined || isUsage(error) ? 2 : 1;
  });
