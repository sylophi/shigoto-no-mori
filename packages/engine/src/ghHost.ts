// `gh api` asks github.com unless told otherwise, even in a repo on an
// Enterprise host, so a repo's gh runs are pinned to its host.
import { parseRemoteUrl } from "@shigomori/contracts/predicates/remoteUrl";

// gh's own order for the repo a checkout means (its remote resolver):
// upstream, then github, then origin, then the rest as git lists them.
const GH_REMOTE_ORDER = ["origin", "github", "upstream"];

// github.com even without a hosts.yml. Lowercased, as parseRemoteUrl leaves
// a remote's host.
export function ghKnownHosts(content: string): Set<string> {
  const hosts = new Set<string>(["github.com"]);
  for (const line of content.split("\n")) {
    const m = line.match(/^([^\s:#]+):\s*$/);
    if (m?.[1]) hosts.add(m[1].toLowerCase());
  }
  return hosts;
}

// Pinning gh to the host keeps it on the repo it would pick anyway when a
// checkout has remotes on two hosts.
export function ghHostFor(
  remotes: ReadonlyArray<{ readonly name: string; readonly url: string }>,
  known: ReadonlySet<string>,
): string | null {
  const seen = new Set<string>();
  let best: { host: string; rank: number } | null = null;
  for (const { name, url } of remotes) {
    if (seen.has(name)) continue;
    seen.add(name);
    const host = parseRemoteUrl(url)?.host;
    if (host === undefined || !known.has(host)) continue;
    const rank = GH_REMOTE_ORDER.indexOf(name);
    if (best === null || rank > best.rank) best = { host, rank };
  }
  return best?.host ?? null;
}
