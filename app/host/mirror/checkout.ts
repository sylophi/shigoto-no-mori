import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { SyncCheckout } from "@shigomori/contracts/modules/sync";
import type { Project } from "@shigomori/contracts/schemas";
import { symlinksRefusal } from "@shared/pullCollision";
import * as Git from "@shigomori/engine/Git";
import { splitZ } from "@shigomori/engine/gitParse";
import * as Layout from "@shigomori/engine/Layout";
import { byFamily } from "@shigomori/engine/platform";

const crlfShebang = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const head = yield* (yield* fs.open(file, { flag: "r" })).readAlloc(256);
    return Option.exists(head, (bytes) =>
      /^#![^\n]*\r\n/.test(Buffer.from(bytes).toString("latin1")),
    );
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => false),
  );

export const readOriginal = Effect.fnUntraced(function* (worktreePath: string) {
  const git = yield* Git.Git;
  const path = yield* Path.Path;
  const [config, index] = yield* Effect.all(
    [
      git.checkoutConfig(worktreePath),
      git.run(worktreePath, [
        "ls-files",
        "-z",
        "--format=%(objectmode) %(path)",
      ]),
    ],
    { concurrency: 2 },
  );
  const entries = splitZ(index);
  return {
    checkout: {
      ...config,
      tracksSymlinks: entries.some((entry) => entry.startsWith("120000 ")),
    } satisfies SyncCheckout,
    crlfScripts: yield* byFamily({
      posix: Effect.succeed(false),
      windows: Effect.map(
        Effect.findFirst(entries, (entry) =>
          entry.startsWith("100755 ")
            ? crlfShebang(path.join(worktreePath, entry.slice(7)))
            : Effect.succeed(false),
        ),
        Option.isSome,
      ),
    }),
  };
});

class SymlinksRefusedError extends Schema.TaggedError<SymlinksRefusedError>()(
  "SymlinksRefusedError",
  { dir: Schema.String },
) {
  override get message(): string {
    return symlinksRefusal(this.dir, byFamily({ posix: false, windows: true }));
  }
}

const symlinksHold = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(dir, { recursive: true });
    const probe = yield* fs.makeTempDirectoryScoped({ directory: dir });
    return yield* fs.symlink("target", path.join(probe, "link")).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  }).pipe(Effect.scoped);

export const refuseUnmakeableSymlinks = Effect.fnUntraced(function* (
  project: Project,
  checkout: SyncCheckout | undefined,
) {
  if (checkout?.symlinks !== true || !checkout.tracksSymlinks) return;
  const dir = yield* (yield* Layout.Layout).worktreeBase(project);
  if (!(yield* symlinksHold(dir))) {
    return yield* new SymlinksRefusedError({ dir });
  }
});

export const copyCheckoutConfig = Effect.fnUntraced(function* (
  project: Project,
  checkout: SyncCheckout | undefined,
) {
  if (checkout === undefined) return undefined;
  const own = yield* (yield* Git.Git).checkoutConfig(project.path);
  return own.autocrlf === checkout.autocrlf &&
    own.eol === checkout.eol &&
    own.symlinks === checkout.symlinks
    ? undefined
    : checkout;
});

// Cross-platform sync can rewrite files with different byte sizes (CRLF vs LF)
// for the same content, causing git to mark them modified by stat alone.
// Re-register unchanged blobs and refresh under the index lock.
export const resetStaleSizes = Effect.fnUntraced(function* (
  worktreePath: string,
) {
  const git = yield* Git.Git;
  yield* git.withIndexLock(
    worktreePath,
    Effect.gen(function* () {
      const changed = new Set(
        splitZ(yield* git.run(worktreePath, ["diff", "--name-only", "-z"])),
      );
      const parts = splitZ(
        yield* git.run(worktreePath, [
          "diff-files",
          "--ignore-submodules",
          "-z",
        ]),
      );
      let entries = "";
      // diff-files -z format: ":<indexMode> <fileMode> <indexBlob> <fileBlob>
      // <status>", then path.
      for (let i = 0; i < parts.length; i += 2) {
        const [mode, , blob, , status] = (parts[i] ?? "").slice(1).split(" ");
        const file = parts[i + 1] ?? "";
        // A path git printed in bytes that aren't UTF-8 would come back as
        // another path.
        if (status === "M" && !changed.has(file) && !file.includes("\uFFFD")) {
          entries += `${mode} ${blob}\t${file}\0`;
        }
      }
      if (entries === "") return;
      yield* git.run(worktreePath, ["update-index", "-z", "--index-info"], {
        stdin: entries,
      });
      yield* git.refreshIndex(worktreePath);
    }),
  );
});
