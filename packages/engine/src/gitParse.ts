import type {
  BranchList,
  ChangeCounts,
  ChangedFile,
  ChangeKind,
  CommitSummary,
  StagedState,
} from "@shigomori/contracts/schemas";
import { isCommitHash } from "@shigomori/contracts/schemas";
import { canonicalPath } from "./canonicalPath.ts";

export const splitZ = (stdout: string): string[] =>
  stdout.split("\0").filter((entry) => entry.length > 0);

const subcommandIndex = (args: readonly string[]): number => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "-c" || arg === "-C") i++;
    else if (!arg.startsWith("-")) return i;
  }
  return -1;
};

export const subcommandOf = (args: readonly string[]): string =>
  args[subcommandIndex(args)] ?? "";

export const splitLines = (stdout: string): string[] =>
  stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

export type WorktreeEntry = {
  readonly path: string;
  readonly head: string;
  readonly branch: string;
  readonly bare: boolean;
  readonly detached: boolean;
  readonly locked: boolean;
};

const blankEntry = () => ({
  path: "",
  head: "",
  branch: "",
  bare: false,
  detached: false,
  locked: false,
});

export function parseWorktreeList(stdout: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current = blankEntry();
  const flush = () => {
    if (current.path !== "") entries.push(current);
    current = blankEntry();
  };
  for (const field of stdout.split("\0")) {
    if (field === "") {
      flush();
      continue;
    }
    const space = field.indexOf(" ");
    const key = space < 0 ? field : field.slice(0, space);
    const value = space < 0 ? "" : field.slice(space + 1);
    if (key === "worktree") current.path = canonicalPath(value);
    else if (key === "HEAD") current.head = value;
    else if (key === "branch") current.branch = value;
    else if (key === "bare") current.bare = true;
    else if (key === "detached") current.detached = true;
    else if (key === "locked") current.locked = true;
  }
  flush();
  return entries;
}

// With -z, paths are raw and may contain spaces, so slice after the Nth space.
function afterNthSpace(record: string, n: number): string {
  let index = -1;
  for (let i = 0; i < n; i++) {
    index = record.indexOf(" ", index + 1);
    if (index < 0) return "";
  }
  return record.slice(index + 1);
}

function stagedOf(x: string, y: string): StagedState {
  if (x === ".") return "none";
  return y === "." ? "all" : "partial";
}

// Addition or deletion on either index (x) or worktree (y) takes precedence
// over modification.
function kindOf(x: string, y: string): ChangeKind {
  if (x === "A" || y === "A") return "added";
  if (x === "D" || y === "D") return "deleted";
  return "modified";
}

export function parseStatus(stdout: string): ChangedFile[] {
  const fields = splitZ(stdout);
  const files: ChangedFile[] = [];
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i] ?? "";
    const x = record[2] ?? ".";
    const y = record[3] ?? ".";
    switch (record[0]) {
      case "?":
        files.push({ path: record.slice(2), kind: "added", staged: "none" });
        break;
      case "1":
        files.push({
          path: afterNthSpace(record, 8),
          kind: kindOf(x, y),
          staged: stagedOf(x, y),
        });
        break;
      case "2":
        files.push({
          path: afterNthSpace(record, 9),
          kind: "renamed",
          prevPath: fields[++i],
          staged: stagedOf(x, y),
        });
        break;
      case "u":
        files.push({
          path: afterNthSpace(record, 10),
          kind: "modified",
          staged: "none",
          conflicted: true,
        });
        break;
    }
  }
  return files.toSorted((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}

// Renames leave path empty and use the next two NUL fields. Binary "-" maps to
// undefined.
export function parseNumstat(
  stdout: string,
): Map<string, ChangeCounts | undefined> {
  const fields = splitZ(stdout);
  const counts = new Map<string, ChangeCounts | undefined>();
  for (let i = 0; i < fields.length; i++) {
    const [adds = "", dels = "", path = ""] = (fields[i] ?? "").split("\t");
    const name = path === "" ? (fields[i + 2] ?? "") : path;
    if (path === "") i += 2;
    if (name === "") continue;
    const additions = Number.parseInt(adds, 10);
    const deletions = Number.parseInt(dels, 10);
    counts.set(
      name,
      Number.isFinite(additions) && Number.isFinite(deletions)
        ? { additions, deletions }
        : undefined,
    );
  }
  return counts;
}

export function parseLeftRight(
  stdout: string,
): { ahead: number; behind: number } | undefined {
  const [ahead, behind] = stdout.trim().split(/\s+/);
  if (ahead === undefined || behind === undefined) return undefined;
  return { ahead: Number(ahead) || 0, behind: Number(behind) || 0 };
}

// SOH opens each record and NUL separates fields because author names can
// contain tabs.
const LOG_SENTINEL = "\x01";
export const LOG_FORMAT = `${LOG_SENTINEL}%h%x00%an%x00%aI%x00%s`;
export const LOG_PARENTS_FORMAT = `${LOG_SENTINEL}%h%x00%p%x00%an%x00%aI%x00%s`;

function parseLogRecords(stdout: string) {
  // Git folds subject newlines into spaces, so a raw SOH in %s never starts a
  // line.
  const records: { header: string; stats: string }[] = [];
  for (const line of stdout.split("\n")) {
    if (line.startsWith(LOG_SENTINEL)) {
      records.push({ header: line.slice(LOG_SENTINEL.length), stats: "" });
      continue;
    }
    const open = records.at(-1);
    if (open) open.stats += line;
  }
  return records;
}

function statCounts(stats: string) {
  const insertions = /(\d+) insertions?\(\+\)/.exec(stats);
  const deletions = /(\d+) deletions?\(-\)/.exec(stats);
  return {
    additions: insertions ? Number(insertions[1]) : 0,
    deletions: deletions ? Number(deletions[1]) : 0,
  };
}

export function parseLog(stdout: string): CommitSummary[] {
  const commits: CommitSummary[] = [];
  for (const { header, stats } of parseLogRecords(stdout)) {
    const [hash, author, date, ...subject] = header.split("\0");
    // Reject non-hash first fields so crafted commit text cannot reach git
    // argv.
    if (!hash || !isCommitHash(hash)) continue;
    commits.push({
      hash,
      author: author ?? "",
      date: date ?? "",
      subject: subject.join("\0"),
      ...statCounts(stats),
    });
  }
  return commits;
}

export function parseLogWithParents(stdout: string): {
  readonly commits: CommitSummary[];
  readonly merges: Array<{
    readonly hash: string;
    readonly firstParent: string;
  }>;
} {
  const commits: CommitSummary[] = [];
  const merges: Array<{ readonly hash: string; readonly firstParent: string }> =
    [];
  for (const { header, stats } of parseLogRecords(stdout)) {
    const [hash, parents = "", author, date, ...subject] = header.split("\0");
    if (!hash || !isCommitHash(hash)) continue;
    commits.push({
      hash,
      author: author ?? "",
      date: date ?? "",
      subject: subject.join("\0"),
      ...statCounts(stats),
    });
    const [firstParent = "", second] = parents.split(" ");
    if (second !== undefined && isCommitHash(firstParent)) {
      merges.push({ hash, firstParent });
    }
  }
  return { commits, merges };
}

export type BranchRefs = {
  readonly locals: readonly string[];
  readonly remotes: readonly string[];
  readonly remoteHeads: ReadonlyMap<string, string>;
};

export function parseBranchRefs(stdout: string): BranchRefs {
  const locals: string[] = [];
  const remotes: string[] = [];
  const remoteHeads = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const [ref, symref] = line.trim().split(/\s+/);
    if (!ref) continue;
    if (ref.startsWith("refs/heads/")) {
      locals.push(ref.slice("refs/heads/".length));
    } else if (ref.startsWith("refs/remotes/")) {
      const short = ref.slice("refs/remotes/".length);
      if (short.endsWith("/HEAD") && symref) {
        remoteHeads.set(short.slice(0, -"/HEAD".length), symref);
        continue;
      }
      remotes.push(short);
    }
  }
  return { locals, remotes, remoteHeads };
}

export function branchRefsFromTips(
  tips: ReadonlyMap<
    string,
    { readonly tip: string; readonly upstream: string; readonly symref: string }
  >,
): BranchRefs {
  const locals: string[] = [];
  const remotes: string[] = [];
  const remoteHeads = new Map<string, string>();
  for (const [ref, { symref }] of tips) {
    if (ref.startsWith("refs/heads/")) {
      locals.push(ref.slice("refs/heads/".length));
    } else if (ref.startsWith("refs/remotes/")) {
      const short = ref.slice("refs/remotes/".length);
      if (short.endsWith("/HEAD") && symref) {
        remoteHeads.set(short.slice(0, -"/HEAD".length), symref);
        continue;
      }
      remotes.push(short);
    }
  }
  return { locals, remotes, remoteHeads };
}

export function parseBranchList(stdout: string): BranchList {
  const local: string[] = [];
  const remote: string[] = [];
  for (const line of stdout.split("\n")) {
    const [full, short, symref] = line.split("\t");
    if (!full || !short || symref) continue;
    if (full.startsWith("refs/heads/")) local.push(short);
    else if (full.startsWith("refs/remotes/")) remote.push(short);
  }
  return { local, remote };
}

// Matches repo identity remote precedence so default ref and identity pick the
// same remote.
export function orderRemotesByPrecedence(remotes: readonly string[]): string[] {
  const preferred = ["upstream", "origin"].filter((name) =>
    remotes.includes(name),
  );
  const rest = remotes
    .filter((name) => name !== "upstream" && name !== "origin")
    .toSorted();
  return [...preferred, ...rest];
}

// Named in user-facing no-identity messages, so update those if changed.
const DEFAULT_BRANCH_CANDIDATES = ["main", "master", "dev"] as const;

// No first-local fallback because repo identity keys off this. Remote HEAD
// comes after candidates so merge targets stay stable on repos with a stale
// local main.
export function pickDefaultRef(
  refs: BranchRefs,
  override: string | undefined,
  remotes: readonly string[],
): string | undefined {
  const trimmed = override?.trim();
  if (trimmed) {
    if (refs.locals.includes(trimmed)) return `refs/heads/${trimmed}`;
    if (refs.remotes.includes(trimmed)) return `refs/remotes/${trimmed}`;
  }
  const ordered = orderRemotesByPrecedence(remotes);
  for (const candidate of DEFAULT_BRANCH_CANDIDATES) {
    for (const remote of ordered) {
      const ref = `${remote}/${candidate}`;
      if (refs.remotes.includes(ref)) return `refs/remotes/${ref}`;
    }
    if (refs.locals.includes(candidate)) return `refs/heads/${candidate}`;
  }
  for (const remote of ordered) {
    // Guard against dangling remote HEAD symrefs after a server-side default
    // branch rename.
    const target = refs.remoteHeads.get(remote);
    if (
      target?.startsWith("refs/remotes/") &&
      refs.remotes.includes(target.slice("refs/remotes/".length))
    ) {
      return target;
    }
  }
  return undefined;
}

// Prefer local over remote because a stacked base is usually worked on locally.
export function pickBaseRef(
  refs: BranchRefs,
  branch: string,
  remotes: readonly string[],
): string | undefined {
  if (refs.locals.includes(branch)) return `refs/heads/${branch}`;
  for (const remote of orderRemotesByPrecedence(remotes)) {
    const ref = `${remote}/${branch}`;
    if (refs.remotes.includes(ref)) return `refs/remotes/${ref}`;
  }
  return undefined;
}

export function branchNamedBy(
  refs: BranchRefs,
  ref: string,
  remotes: readonly string[],
): string | undefined {
  if (refs.locals.includes(ref)) return ref;
  if (refs.remotes.includes(ref)) return splitRemoteRef(ref, remotes)?.branch;
  return pickBaseRef(refs, ref, remotes) === undefined ? undefined : ref;
}

const BRANCH_BASE_LINE = /^branch\.(.+)\.gh-merge-base (.+)$/;
export const parseBranchBases = (stdout: string): ReadonlyMap<string, string> =>
  new Map(
    splitLines(stdout).flatMap((line) => {
      const match = BRANCH_BASE_LINE.exec(line);
      return match?.[1] && match[2] ? [[match[1], match[2]] as const] : [];
    }),
  );

export const shortRefName = (fullRef: string): string =>
  fullRef.startsWith("refs/heads/")
    ? fullRef.slice("refs/heads/".length)
    : fullRef.replace(/^refs\/remotes\//, "");

// Match longest remote prefix so "origin/foo" beats "origin" for
// "origin/foo/bar".
export function splitRemoteRef(
  ref: string,
  remotes: readonly string[],
): { readonly remote: string; readonly branch: string } | undefined {
  let best: { remote: string; branch: string } | undefined;
  for (const remote of remotes) {
    if (
      ref.startsWith(`${remote}/`) &&
      (!best || remote.length > best.remote.length)
    ) {
      best = { remote, branch: ref.slice(remote.length + 1) };
    }
  }
  return best;
}

const remoteEntriesBy = (pattern: RegExp, stdout: string) => {
  const entries: { name: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const line of stdout.split("\n")) {
    const match = pattern.exec(line);
    const name = match?.[1];
    const url = match?.[2];
    if (!name || !url || seen.has(`${name}\t${url}`)) continue;
    seen.add(`${name}\t${url}`);
    entries.push({ name, url });
  }
  return entries;
};

export const parseRemoteEntries = (stdout: string) =>
  remoteEntriesBy(/^(\S+)\s+(\S+)\s+\(/, stdout);

// Reads raw config before url.insteadOf so URLs remain portable across
// machines.
export const parseConfiguredRemoteEntries = (stdout: string) =>
  remoteEntriesBy(/^remote\.(.+)\.(?:url|pushurl) (\S+)$/, stdout);

export const ignoreRulesOf = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line !== "" && !line.startsWith("#"));

export function anchorRule(rule: string, folder: string): string {
  if (folder === "") return rule;
  const negated = rule.startsWith("!");
  const body = negated ? rule.slice(1) : rule;
  const pinned = body.startsWith("/") || body.slice(0, -1).includes("/");
  const anchored = pinned
    ? `/${folder}/${body.replace(/^\//, "")}`
    : `/${folder}/**/${body}`;
  return negated ? `!${anchored}` : anchored;
}

// Escape trailing spaces so git does not strip them.
export function escapeGitignorePattern(path: string): string {
  const escaped = path.replaceAll("\\", "\\\\").replace(/([*?[\]#!])/g, "\\$1");
  const trimmed = escaped.replace(/ +$/, "");
  return trimmed + "\\ ".repeat(escaped.length - trimmed.length);
}
