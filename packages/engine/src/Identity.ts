import { normalizeRemoteUrl } from "@shigomori/contracts/predicates/remoteUrl";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Git from "./Git.ts";
import { orderRemotesByPrecedence, pickDefaultRef } from "./gitParse.ts";
import { keptAnswers } from "./keptAnswers.ts";

// Derived, never stored.
export type RepoIdentity = {
  // `root:<sha>` of the default ref's root commit, else
  // `remote:<host/owner/repo>` of the primary remote, else none. Null
  // also when git couldn't be asked, so it never matches across devices.
  readonly identity: string | null;
  // Null without a network remote.
  readonly remote: string | null;
};

export class Identity extends Context.Service<
  Identity,
  {
    readonly of: (projectPath: string) => Effect.Effect<RepoIdentity>;
  }
>()("sm/engine/Identity") {}

const parseRemotes = (stdout: string) => {
  const names = new Set<string>();
  const usable = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const match = /^(\S+)\s+(\S+)\s+\(fetch\)/.exec(line);
    const [, name, url] = match ?? [];
    if (name === undefined || url === undefined) continue;
    names.add(name);
    if (usable.has(name)) continue;
    const normalized = normalizeRemoteUrl(url);
    if (normalized !== null) usable.set(name, normalized);
  }
  const [first] = orderRemotesByPrecedence([...usable.keys()]);
  return {
    names: [...names],
    primary: first === undefined ? null : (usable.get(first) ?? null),
  };
};

const make = Effect.gen(function* () {
  const git = yield* Git.Git;

  // Never HEAD, which would name the checkout, not the repo. None for a
  // shallow clone, whose root is fake.
  const compute = Effect.fnUntraced(function* (projectPath: string) {
    const [remotes, shallow, refs] = yield* Effect.all(
      [
        git.run(projectPath, ["remote", "-v"]).pipe(
          Effect.map(parseRemotes),
          Effect.orElseSucceed(() => ({
            names: [] as string[],
            primary: null as string | null,
          })),
        ),
        git
          .run(projectPath, ["rev-parse", "--is-shallow-repository"])
          .pipe(Effect.option),
        git.branchRefs(projectPath).pipe(Effect.option),
      ],
      { concurrency: "unbounded" },
    );
    const remote = remotes.primary;
    if (Option.isNone(shallow) || Option.isNone(refs)) {
      return { identity: null, remote };
    }
    let root: Option.Option<Option.Option<string>> = Option.some(Option.none());
    if (shallow.value.trim() === "false") {
      const ref = pickDefaultRef(refs.value, undefined, remotes.names);
      if (ref !== undefined) {
        root = yield* git
          .run(projectPath, ["rev-list", "--max-parents=0", ref, "--"])
          .pipe(
            Effect.map((out) => {
              const roots = out
                .split("\n")
                .map((line) => line.trim())
                .filter((line) => line !== "")
                .toSorted();
              return Option.map(
                Option.fromNullishOr(roots[0]),
                (sha) => `root:${sha}`,
              );
            }),
            Effect.option,
          );
      }
    }
    // A failed git run is no identity. A repo the root can't decide
    // falls back to its remote.
    const identity = Option.match(root, {
      onNone: () => null,
      onSome: Option.getOrElse(() =>
        remote === null ? null : `remote:${remote}`,
      ),
    });
    return { identity, remote };
  });

  // Only reads in flight are shared: a remote just added must show at once.
  const kept = yield* keptAnswers(compute, 0);

  const of = Effect.fn("Identity.of")(function* (projectPath: string) {
    return yield* kept.get(projectPath);
  });

  return Identity.of({ of });
});

export const layer = Layer.effect(Identity, make);
