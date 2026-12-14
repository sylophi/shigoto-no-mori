import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { orderSources, type Source } from "../CarryOver.ts";
import * as NativeFs from "../NativeFs.ts";
import { envVar } from "../environment.ts";
import * as Git from "../Git.ts";
import type { ReadsArea } from "./reads.ts";

export const makeSources = ({
  reads: { configValue, configBool },
}: {
  readonly reads: ReadsArea;
}) =>
  Effect.gen(function* () {
    const git = yield* Git.Git;
    const nativeFs = yield* NativeFs.NativeFs;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    // A sparse checkout's new worktree is sparse too, which only git lays out,
    // and a split index keeps entries whose raciness cutoff isn't the index's
    // own.
    const sparseOrSplit = Effect.fnUntraced(function* (checkout: string) {
      const [sparse, split] = yield* Effect.all(
        [
          configBool(checkout, "core.sparseCheckout"),
          configBool(checkout, "core.splitIndex"),
        ],
        { concurrency: 2 },
      );
      return sparse || split;
    });

    const projectBlocked = Effect.fnUntraced(function* (repo: string) {
      if (yield* sparseOrSplit(repo)) return true;
      // Replacement objects change what a blob reads as, so the source's files
      // needn't hold what a checkout writes now.
      if ((yield* envVar("GIT_NO_REPLACE_OBJECTS")) !== "") return false;
      const base = yield* envVar("GIT_REPLACE_REF_BASE");
      const [useReplace, refs] = yield* Effect.all(
        [
          configValue(repo, ["--bool", "core.useReplaceRefs"]),
          git
            .run(repo, [
              "for-each-ref",
              "--count=1",
              "--format=x",
              base === "" ? "refs/replace/" : base,
            ])
            .pipe(Effect.orElseSucceed(() => "")),
        ],
        { concurrency: 2 },
      );
      return !Option.contains(useReplace, "false") && refs.trim() !== "";
    });

    const sourceUsable = Effect.fnUntraced(function* (
      repo: string,
      source: string,
      destination: string,
    ) {
      const [from, parent] = yield* Effect.all(
        [
          fs.stat(source).pipe(Effect.option),
          fs.stat(path.dirname(destination)).pipe(Effect.option),
        ],
        { concurrency: 2 },
      );
      if (Option.isNone(from) || Option.isNone(parent)) return false;
      if (from.value.dev !== parent.value.dev) return false;
      const answers = yield* nativeFs.cloneable({ root: source }).pipe(
        Stream.runCollect,
        Effect.orElseSucceed(() => []),
      );
      const answer = answers[0];
      if (
        answer === undefined ||
        NativeFs.isFailed(answer) ||
        !answer.cloneable
      ) {
        return false;
      }
      // projectBlocked already verified repo is neither sparse nor split.
      return source === repo || !(yield* sparseOrSplit(source));
    });

    const pickSource = Effect.fn("CloneCheckout.pickSource")(function* (input: {
      readonly repo: string;
      readonly checkouts: ReadonlyArray<Source>;
      readonly destination: string;
      readonly baseBranch: string;
    }) {
      if (yield* projectBlocked(input.repo)) return Option.none<Source>();
      // In carry-over's order.
      const ordered = orderSources(
        input.checkouts,
        input.destination,
        input.baseBranch,
      );
      for (const source of ordered) {
        if (yield* sourceUsable(input.repo, source.path, input.destination)) {
          return Option.some(source);
        }
      }
      return Option.none<Source>();
    });

    return { pickSource };
  });
