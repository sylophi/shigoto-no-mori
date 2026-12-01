import {
  cloneUrlOf,
  isCloneableRemote,
  normalizeRemoteUrl,
} from "@shigomori/contracts/predicates/remoteUrl";

// The repo's own name, `.git` dropped, as `git clone` makes it.
export function repoNameFromUrl(url: string): string | null {
  if (!isCloneableRemote(url)) return null;
  return normalizeRemoteUrl(url)?.split("/").at(-1) ?? null;
}

export function cloneFolderName(source: string): string | null {
  return repoNameFromUrl(cloneUrlOf(source));
}

// `origin` first, unlike identity's `upstream`: it is what this checkout
// was cloned from. The value leaves the machine, so credentials never do.
export function pickCloneUrl(
  remotes: readonly { name: string; url: string }[],
): string | null {
  const usable = remotes.filter((remote) => isCloneableRemote(remote.url));
  const picked =
    usable.find((remote) => remote.name === "origin") ??
    usable.find((remote) => remote.name === "upstream") ??
    usable.toSorted((a, b) => a.name.localeCompare(b.name))[0];
  return picked === undefined ? null : stripUrlCredentials(picked.url);
}

// Each as configured, which the other device rewrites by its own
// url.insteadOf, unless it names no real host (an alias like
// `gh:owner/repo`): then as this machine rewrites it.
export function handedRemotes(
  configured: readonly { name: string; url: string }[],
  effective: readonly { name: string; url: string }[],
): { name: string; url: string }[] {
  return configured.flatMap((remote) =>
    namesAHost(remote.url)
      ? [remote]
      : effective.filter((each) => each.name === remote.name),
  );
}

const namesAHost = (url: string) =>
  /^[a-z][a-z0-9+.-]*:\/\//i.test(url.trim()) ||
  (normalizeRemoteUrl(url)?.split("/")[0]?.includes(".") ?? false);

// An ssh URL's `git@` is the shared login, not a secret, and the clone
// needs it.
export function stripUrlCredentials(url: string): string {
  // Greedy to the LAST @ before the path: a password may hold a raw one.
  return url.trim().replace(/^(https?:\/\/)[^/]*@/i, "$1");
}
