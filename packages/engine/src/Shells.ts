import type { ShellSyntax } from "@shigomori/contracts/schemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import { byFamily } from "./platform.ts";
import type { NoScriptShell } from "./shells/documents.ts";
import { makeLogin } from "./shells/login.ts";
import { makeWindows } from "./shells/windows.ts";

export { NoScriptShell } from "./shells/documents.ts";

export type Shell = {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
};

// Started by Node it takes `runArgs`, started by another of these with "$@"
// it is `runCommand`. The two differ on Windows, where Node hands a program
// one command line that Git Bash's programs read again.
export type ShShell = Shell & {
  readonly runArgs: (
    script: string,
    args?: ReadonlyArray<string>,
  ) => ReadonlyArray<string>;
  readonly runCommand: (script: string) => ReadonlyArray<string>;
};

export class Shells extends Context.Service<
  Shells,
  {
    readonly script: Effect.Effect<ShShell, NoScriptShell>;
    readonly findForScript: (
      name: string,
    ) => Effect.Effect<Option.Option<string>>;
    readonly interactive: Effect.Effect<
      Shell & { readonly syntax: ShellSyntax; readonly login: boolean }
    >;
    // None when the shell can be handed `program` with `args` typed.
    readonly untypable: (
      program: string,
      args: ReadonlyArray<string>,
      what: string,
    ) => Effect.Effect<Option.Option<string>>;
    // For the engine's own plumbing written in sh.
    readonly sh: Effect.Effect<ShShell, NoScriptShell>;
    // Windows starts it in a job (nativefs job), so ending the process ends
    // all it started, Git Bash's orphans too.
    readonly containedSh: (
      script: string,
      args: ReadonlyArray<string>,
    ) => Effect.Effect<Shell, NoScriptShell>;
  }
>()("sm/engine/Shells") {}

// `nativefs` is the helper that holds a contained sh on Windows.
const make = (nativefs: string) =>
  Effect.gen(function* () {
    return Shells.of(
      yield* byFamily({
        posix: makeLogin,
        windows: makeWindows(nativefs),
      }),
    );
  });

export const layer = (nativefs: string) => Layer.effect(Shells, make(nativefs));
