import { githubRepoOf } from "@shigomori/contracts/predicates/remoteUrl";
import * as Effect from "effect/Effect";
import * as Git from "@shigomori/engine/Git";

// Not "origin" or the first GitHub remote: a fork checkout has both, gh
// resolves PRs against the parent, and the wrong one lands different code under
// the right branch name. Pass the PR's own URL.
export const remoteNameForUrl = Effect.fnUntraced(function* (
  cwd: string,
  url: string,
) {
  const target = githubRepoOf(url);
  if (!target) return null;
  for (const entry of yield* (yield* Git.Git).listRemoteEntries(cwd)) {
    const parsed = githubRepoOf(entry.url);
    // GitHub treats owner and repo case-insensitively, and a remote
    // typed by hand often disagrees with the API's casing.
    if (
      parsed &&
      parsed.host === target.host &&
      sameName(parsed.owner, target.owner) &&
      sameName(parsed.repo, target.repo)
    ) {
      return entry.name;
    }
  }
  return null;
});

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
