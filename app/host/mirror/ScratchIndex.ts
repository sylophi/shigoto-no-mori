// Private 0700 temp dir for scratch index copies, preventing predictable /tmp
// symlink attacks.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { PlatformError } from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

export class ScratchIndex extends Context.Service<
  ScratchIndex,
  {
    readonly dir: Effect.Effect<string, PlatformError>;
    // Re-creates the dir if the OS temp cleaner reaped it during a long run.
    readonly remint: Effect.Effect<string, PlatformError>;
  }
>()("sm/host/ScratchIndex") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const scope = yield* Effect.scope;
  const current = yield* Ref.make(Option.none<string>());
  const minting = yield* Semaphore.make(1);
  const mint = Effect.acquireRelease(
    fs.makeTempDirectory({ prefix: "sm-index-" }),
    (dir) => Effect.ignore(fs.remove(dir, { recursive: true, force: true })),
  ).pipe(
    Scope.provide(scope),
    Effect.tap((dir) => Ref.set(current, Option.some(dir))),
  );
  return ScratchIndex.of({
    dir: minting.withPermit(
      Effect.flatMap(
        Ref.get(current),
        Option.match({ onNone: () => mint, onSome: Effect.succeed }),
      ),
    ),
    remint: minting.withPermit(mint),
  });
});

export const layer = Layer.effect(ScratchIndex, make);
