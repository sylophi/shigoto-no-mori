// The new worktree's index is written with each clone's own stat, so git
// trusts the files without hashing every clone. A file is only cloned when
// the source's index vouches for its bytes and its stat still matches to the
// nanosecond once cloned, so an edit during the clone shows. Any failure
// resets the worktree to a plain checkout.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import type { Source } from "./CarryOver.ts";
import { makeCloning } from "./cloneCheckout/cloning.ts";
import {
  CheckoutUnfinished,
  type CloneFailed,
  type CloneReport,
  type HookFailed,
} from "./cloneCheckout/documents.ts";
import { makeHook } from "./cloneCheckout/hook.ts";
import { makeReads } from "./cloneCheckout/reads.ts";
import { makeSources } from "./cloneCheckout/sources.ts";
import { makeVerified } from "./cloneCheckout/verified.ts";
import * as Git from "./Git.ts";
export {
  CheckoutUnfinished,
  CloneFailed,
  HookFailed,
} from "./cloneCheckout/documents.ts";
export type { CloneReport } from "./cloneCheckout/documents.ts";

export class CloneCheckout extends Context.Service<
  CloneCheckout,
  {
    // None when the project or every checkout rules a clone out.
    readonly pickSource: (input: {
      readonly repo: string;
      readonly checkouts: ReadonlyArray<Source>;
      readonly destination: string;
      readonly baseBranch: string;
    }) => Effect.Effect<Option.Option<Source>>;
    // Also runs the post-checkout hook git skipped for --no-checkout.
    readonly finish: (input: {
      readonly source: string;
      readonly worktree: string;
    }) => Effect.Effect<
      Result.Result<CloneReport, CloneFailed>,
      CheckoutUnfinished | HookFailed | Git.GitError
    >;
    readonly forget: (worktreeId: string) => Effect.Effect<void>;
  }
>()("sm/engine/CloneCheckout") {}

const make = Effect.gen(function* () {
  const git = yield* Git.Git;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const reads = yield* makeReads;
  const verified = yield* makeVerified;
  const { forceRemove, clone } = yield* makeCloning({ reads, verified });
  const { runPostCheckoutHook } = yield* makeHook;
  const { pickSource } = yield* makeSources({ reads });

  const resetToPlainCheckout = Effect.fn("CloneCheckout.resetToPlainCheckout")(
    function* (worktree: string) {
      const entries = yield* fs
        .readDirectory(worktree)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of entries) {
        if (name !== ".git") {
          yield* forceRemove(path.join(worktree, name)).pipe(Effect.ignore);
        }
      }
      yield* git.run(worktree, ["read-tree", "--reset", "-u", "HEAD"]);
    },
  );

  const finish = Effect.fn("CloneCheckout.finish")(function* (input: {
    readonly source: string;
    readonly worktree: string;
  }) {
    const outcome = yield* clone(input.source, input.worktree).pipe(
      Effect.result,
    );
    if (Result.isFailure(outcome)) {
      yield* resetToPlainCheckout(input.worktree).pipe(
        Effect.mapError(
          (cause) => new CheckoutUnfinished({ path: input.worktree, cause }),
        ),
      );
    }
    const head = (yield* git.run(input.worktree, ["rev-parse", "HEAD"])).trim();
    yield* runPostCheckoutHook(input.worktree, head);
    return outcome;
  });

  return CloneCheckout.of({
    pickSource,
    finish,
    forget: verified.forget,
  });
});

export const layer = Layer.effect(CloneCheckout, make);
