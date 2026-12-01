// The rc file a hook goes in depends on the shell's ZDOTDIR and
// XDG_CONFIG_HOME. The app passes its interactive shell's, which a Finder
// launch doesn't inherit.
import { tildify } from "@shigomori/contracts/projectPaths";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { envVar } from "./environment.ts";
import * as Paths from "./Paths.ts";
import {
  CD_FILE_ENV,
  type ConfigText,
  encodeConfig,
  fishHookContent,
  type Hook,
  hookPlace,
  inspectHook,
  isShellKind,
  SHELL_KINDS,
  type ShellKind,
  withHook,
  withoutHook,
} from "./shellHook.ts";

// `path` is home-collapsed.
export class HookFileError extends Schema.TaggedError<HookFileError>()(
  "HookFileError",
  {
    reason: Schema.Literals([
      "read",
      "create",
      "write",
      "remove",
      "foreign",
      "edited",
      "left",
    ]),
    path: Schema.String,
    binary: Schema.String,
    alias: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "read":
        return this.path === ""
          ? "PowerShell didn't say where its profile is."
          : `Couldn't read ${this.path}.`;
      case "create":
        return `Couldn't create ${this.path}.`;
      case "write":
        return `Couldn't write ${this.path}.`;
      case "remove":
        return `Couldn't remove ${this.path}.`;
      case "foreign":
        return `${this.path} exists but wasn't written by \`${this.binary} shell install\`. Remove it first.`;
      case "edited":
        return `The ${this.alias} block in ${this.path} was edited. Restore or remove it, then install again.`;
      case "left":
        return `Left ${this.path} alone: its ${this.alias} block was edited. Remove it by hand.`;
    }
  }
}

// Each one left out is the process's own.
export type HookShell = {
  readonly zdotdir?: string | undefined;
  readonly configHome?: string | undefined;
  // On Windows the PowerShell whose profile the hook goes in. "" for none.
  readonly interactiveShell: string;
};

export type StatusDocument = {
  readonly ok: true;
  readonly interactiveShell: ShellKind | "";
  readonly active: boolean;
  readonly shells: ReadonlyArray<{
    readonly shell: ShellKind;
    readonly path: string;
    readonly state: "installed" | "modified" | "missing";
  }>;
};

export class ShellIntegration extends Context.Service<
  ShellIntegration,
  {
    readonly shellKind: (shell: HookShell) => Effect.Effect<ShellKind | "">;
    // Each shell's config in the same order as the document's.
    readonly status: (shell: HookShell) => Effect.Effect<{
      readonly document: StatusDocument;
      readonly shown: ReadonlyArray<string>;
    }>;
    readonly install: (
      kind: ShellKind,
      shell: HookShell,
    ) => Effect.Effect<string, HookFileError>;
    // From every shell's config, which covers having switched shells since.
    // It only removes what is recognizably ours.
    readonly uninstall: (
      shell: HookShell,
    ) => Effect.Effect<
      ReadonlyArray<Result.Result<Option.Option<string>, HookFileError>>
    >;
  }
>()("sm/engine/ShellIntegration") {}

const make = Effect.gen(function* () {
  const paths = yield* Paths.Paths;
  const fs = yield* FileSystem.FileSystem;
  const { basename, dirname, join } = yield* Path.Path;
  const platform = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();

  const place = (shell: HookShell) =>
    Effect.gen(function* () {
      const { place: at } = yield* hookPlace(paths, {
        zdotdir: shell.zdotdir ?? (yield* envVar("ZDOTDIR")),
        configHome: shell.configHome ?? "",
        program: shell.interactiveShell,
      });
      return {
        ...at,
        collapse: (target: string) => tildify(target, paths.home),
      };
    });

  type Place = Effect.Success<ReturnType<typeof place>>;

  const hookError = (
    at: Place,
    reason: HookFileError["reason"],
    target: string,
    cause?: unknown,
  ) =>
    new HookFileError({
      reason,
      path: at.collapse(target),
      binary: at.names.binary,
      alias: at.names.alias,
      cause,
    });

  const shellKind = (shell: HookShell) =>
    Effect.sync((): ShellKind | "" => {
      const name = basename(shell.interactiveShell).replace(/\.exe$/i, "");
      const kind = name === "pwsh" ? "powershell" : name;
      return isShellKind(kind) ? kind : "";
    });

  const status = (shell: HookShell) =>
    Effect.gen(function* () {
      const at = yield* place(shell);
      const hooks: Hook[] = [];
      for (const kind of SHELL_KINDS) hooks.push(yield* inspectHook(at, kind));
      const document: StatusDocument = {
        ok: true,
        interactiveShell: yield* shellKind(shell),
        active: (yield* envVar(CD_FILE_ENV)) !== "",
        shells: hooks.map(({ shell: kind, path, state }) => ({
          shell: kind,
          path,
          state: state === "unreadable" ? "modified" : state,
        })),
      };
      return { document, shown: hooks.map(({ path }) => at.collapse(path)) };
    });

  // Through a temp sibling, so a failed write never leaves the user's config
  // cut short. A symlinked one (a dotfiles manager's) stays a link.
  const writeHookFile = (at: Place, file: string, content: ConfigText) =>
    Effect.gen(function* () {
      const target = yield* fs
        .realPath(file)
        .pipe(Effect.orElseSucceed(() => file));
      const mode = yield* fs.stat(target).pipe(
        Effect.map((info) => info.mode & 0o777),
        Effect.orElseSucceed(() => 0o644),
      );
      const temp = join(
        dirname(target),
        `.${basename(target)}.tmp-${process.pid}`,
      );
      yield* fs.writeFile(temp, encodeConfig(content), { mode }).pipe(
        // The mode given is masked by the umask on creation.
        Effect.andThen(fs.chmod(temp, mode)),
        Effect.andThen(fs.rename(temp, target)),
        Effect.tapError(() => fs.remove(temp).pipe(Effect.ignore)),
        Effect.mapError((cause) => hookError(at, "write", target, cause)),
      );
    });

  const install = Effect.fn("ShellIntegration.install")(function* (
    kind: ShellKind,
    shell: HookShell,
  ) {
    const at = yield* place(shell);
    const hook = yield* inspectHook(at, kind);
    if (hook.state === "unreadable") {
      return yield* hookError(at, "read", hook.path, hook.error);
    }
    if (hook.state === "modified") {
      return yield* hookError(
        at,
        kind === "fish" ? "foreign" : "edited",
        hook.path,
      );
    }
    const dir = dirname(hook.path);
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(Effect.mapError((cause) => hookError(at, "create", dir, cause)));
    yield* writeHookFile(
      at,
      hook.path,
      kind === "fish"
        ? { text: fishHookContent(at.names), encoding: "bytes" }
        : {
            encoding: "bytes",
            ...hook.file,
            text: withHook(at.names, kind, hook.file?.text),
          },
    );
    return at.collapse(hook.path);
  }, Effect.provideContext(platform));

  const uninstallOne = (at: Place, kind: ShellKind) =>
    Effect.gen(function* () {
      const hook = yield* inspectHook(at, kind);
      switch (hook.state) {
        case "missing":
          return Option.none<string>();
        case "unreadable":
          return yield* hookError(at, "read", hook.path, hook.error);
        case "modified":
          return yield* hookError(at, "left", hook.path);
        case "installed":
          yield* kind === "fish"
            ? fs
                .remove(hook.path)
                .pipe(
                  Effect.mapError((cause) =>
                    hookError(at, "remove", hook.path, cause),
                  ),
                )
            : writeHookFile(at, hook.path, {
                ...hook.file,
                text: withoutHook(at.names, hook.file.text),
              });
          return Option.some(at.collapse(hook.path));
      }
    });

  return ShellIntegration.of({
    shellKind: Effect.fn("ShellIntegration.shellKind")(shellKind),
    status: Effect.fn("ShellIntegration.status")((shell: HookShell) =>
      status(shell).pipe(Effect.provideContext(platform)),
    ),
    install,
    uninstall: Effect.fn("ShellIntegration.uninstall")(function* (
      shell: HookShell,
    ) {
      const at = yield* place(shell);
      const results: Array<
        Result.Result<Option.Option<string>, HookFileError>
      > = [];
      for (const kind of SHELL_KINDS) {
        results.push(yield* uninstallOne(at, kind).pipe(Effect.result));
      }
      return results;
    }, Effect.provideContext(platform)),
  });
});

export const layer = Layer.effect(ShellIntegration, make);
