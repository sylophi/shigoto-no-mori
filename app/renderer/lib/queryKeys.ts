import { refreshQueries } from "@/lib/askAgain";
import type { QueryClient } from "@tanstack/react-query";

const PR_BRANCH_SCOPE = "branch";
const HOST_SCOPE = "host";

function hostKeysFor(
  deviceId: string,
): <const T extends readonly unknown[]>(
  ...segments: T
) => readonly ["host", string, ...T] {
  return (...segments) => [HOST_SCOPE, deviceId, ...segments];
}

function queryKeyDomain(queryKey: readonly unknown[]): unknown {
  return queryKey[0] === HOST_SCOPE ? queryKey[2] : queryKey[0];
}

export function hostKeyDeviceId(queryKey: readonly unknown[]): unknown {
  return queryKey[0] === HOST_SCOPE ? queryKey[1] : undefined;
}

export const queryKeys = {
  codeHighlighter: (lang: string) => ["codeHighlighter", lang] as const,

  account: () => ["account"] as const,
  accountStatus: () => ["account", "status"] as const,
  accountDevices: () => ["account", "devices"] as const,

  portForwards: () => ["portForwards"] as const,

  releases: () => ["releases"] as const,
} as const;

function buildQueryKeys(deviceId: string) {
  const host = hostKeysFor(deviceId);
  return {
    projectIcon: (projectId: string) => host("projectIcon", projectId),

    shigomoriConfig: (projectId: string | null) => host("shigomori", projectId),

    worktreeData: (projectId: string | null, worktreeId: string | null) =>
      host("worktreeData", projectId, worktreeId),
    worktreeIgnored: (projectId: string, worktreeId: string) =>
      host("worktreeIgnored", projectId, worktreeId),
    worktreeFolder: (
      projectId: string,
      worktreeId: string,
      relative: string,
      ruleIgnored: boolean,
    ) => host("worktreeFolder", projectId, worktreeId, relative, ruleIgnored),
    worktreeFolders: (projectId: string, worktreeId: string) =>
      host("worktreeFolder", projectId, worktreeId),
    worktreeFile: (projectId: string, worktreeId: string, path: string) =>
      host("worktreeFile", projectId, worktreeId, path),
    worktreeFiles: (projectId: string, worktreeId: string) =>
      host("worktreeFile", projectId, worktreeId),
    gitBlob: (
      projectId: string,
      worktreeId: string,
      oid: string,
      path: string,
    ) => host("gitBlob", projectId, worktreeId, oid, path),
    commitDiff: (
      projectId: string,
      worktreeId: string | undefined,
      hash: string,
    ) => host("commitDiff", projectId, worktreeId, hash),
    commitMessage: (
      projectId: string,
      worktreeId: string | undefined,
      hash: string | undefined,
    ) => host("commitMessage", projectId, worktreeId, hash),
    commitAuthorEmail: (
      projectId: string,
      worktreeId: string | undefined,
      hash: string,
    ) => host("commitAuthorEmail", projectId, worktreeId, hash),
    commitSummary: (
      projectId: string,
      worktreeId: string | undefined,
      hash: string,
    ) => host("commitSummary", projectId, worktreeId, hash),
    pickedWorktreeName: (projectId: string) =>
      host("pickedWorktreeName", projectId),

    // Split from worktreeDiskUsage: the git facts are cheap and the disk walk
    // is not, so each worktree's size lands on its own.
    worktreeHygiene: (projectId: string | null) =>
      host("worktreeHygiene", projectId),
    worktreeDiskUsage: (projectId: string, worktreeId: string) =>
      host("worktreeDiskUsage", projectId, worktreeId),

    branches: (projectId: string | null) => host("branches", projectId),
    defaultBranch: (projectId: string) => host("defaultBranch", projectId),
    branchCommits: (
      projectId: string,
      worktreeId: string,
      headHash: string | undefined,
      opts: { query?: string; from?: string; after?: number },
    ) =>
      host(
        "branchCommits",
        projectId,
        worktreeId,
        headHash,
        opts.query ?? "",
        opts.from ?? "",
        opts.after ?? 0,
      ),
    stashDiff: (projectId: string, worktreeId: string, hash: string) =>
      host("stashDiff", projectId, worktreeId, hash),
    branchDiff: (projectId: string, worktreeId: string, base = "") =>
      host("branchDiff", projectId, worktreeId, base),
    mergePreview: (
      projectId: string,
      worktreeId: string,
      ref: string,
      headHash: string | undefined,
      countsOnly: boolean,
    ) => host("mergePreview", projectId, worktreeId, ref, headHash, countsOnly),

    packageScripts: (projectId: string, worktreeId: string) =>
      host("packageScripts", projectId, worktreeId),
    packageScriptsAll: (projectId: string) => host("packageScripts", projectId),
    packageScriptSort: (projectId: string) =>
      host("packageScriptSort", projectId),
    packageScriptOrder: (projectId: string) =>
      host("packageScriptOrder", projectId),

    portPoolInstalled: () => host("portPoolInstalled"),
    terrierReadiness: () => host("terrierReadiness"),
    villagerData: () => host("villagers", "status"),
    villagerProfiles: () => host("villagers", "profiles"),
    villagerFace: (slug: string) => host("villagers", "face", slug),
    cli: () => host("cli"),
    agents: () => host("agents"),
    cliShell: () => host("cliShell"),
    doctor: () => host("doctor"),
    portPoolActive: (projectId: string, worktreeId: string) =>
      host("portPoolActive", projectId, worktreeId),

    detectedLaunchers: () => host("launchers", "detected"),
    projectLaunchers: (projectId: string | null) =>
      host("launchers", projectId),

    githubCliAll: () => host("githubCli"),
    githubCliReadiness: () => host("githubCli", "readiness"),
    githubOwners: () => host("githubCli", "owners"),
    githubRepos: () => host("githubCli", "repos"),
    repoMergeConfig: (projectId: string) =>
      host("githubCli", "repoMergeConfig", projectId),
    commitLogin: (projectId: string, hash: string) =>
      host("githubCli", "commitLogin", projectId, hash),
    repoDescription: (projectId: string) =>
      host("githubCli", "repoDescription", projectId),
    remoteImage: (projectId: string, url: string) =>
      host("projects", "remoteImage", projectId, url),
    pullRequestDiff: (projectId: string, number: number | undefined) =>
      host("githubCli", "pullRequestDiff", projectId, number),
    pullRequestDraft: (
      projectId: string,
      worktreeId: string,
      branch: string,
      base: string | undefined,
    ) =>
      host(
        "githubCli",
        "pullRequestDraft",
        projectId,
        worktreeId,
        branch,
        base,
      ),
    pullRequestCompare: (projectId: string, worktreeId: string, base: string) =>
      host("githubCli", "pullRequestCompare", projectId, worktreeId, base),
    pullRequestOptions: (projectId: string) =>
      host("githubCli", "pullRequestOptions", projectId),
    pullRequestsAll: () => host("githubCli", "pullRequests"),
    pullRequestsForProject: (projectId: string) =>
      host("githubCli", "pullRequests", projectId),
    worktreePullRequest: (projectId: string, branch: string) =>
      host("githubCli", "pullRequests", projectId, PR_BRANCH_SCOPE, branch),
    pullRequestCandidates: (projectId: string) =>
      host("githubCli", "pullRequests", projectId, "candidates"),

    fsListDirectory: (path: string) => host("fs", "listDirectory", path),
    fsListVolumes: () => host("fs", "listVolumes"),
    cloneDestination: (
      parentDir: string,
      name: string,
      identity: string | null,
    ) => host("sync", "cloneDestination", parentDir, name, identity),
    fsIsGitRepo: (path: string) => host("fs", "isGitRepo", path),

    carryOverListing: (
      projectId: string,
      relative: string,
      ruleIgnored = false,
    ) => host("carryOver", "listing", projectId, relative, ruleIgnored),
    carryOverStats: (projectId: string, paths: string[]) =>
      host("carryOver", "stats", projectId, paths),
    worktreeIncludeStatus: (projectId: string | null) =>
      host("worktreeIncludeStatus", projectId),
    relocationPlan: (
      projectId: string,
      layout: string,
      customPath: string | null,
      onProjectDrive: boolean,
    ) => host("relocationPlan", projectId, layout, customPath, onProjectDrive),

    runtimeInfo: () => host("runtime", "info"),

    mirrorHistory: (worktreeId: string) => host("mirrorHistory", worktreeId),

    ...queryKeys,
  } as const;
}

export type QueryKeyRegistry = ReturnType<typeof buildQueryKeys>;

// Cached per deviceId for referential stability in hook deps and context.
const registries = new Map<string, QueryKeyRegistry>();

export function queryKeysFor(deviceId: string): QueryKeyRegistry {
  const cached = registries.get(deviceId);
  if (cached) return cached;
  const built = buildQueryKeys(deviceId);
  registries.set(deviceId, built);
  return built;
}

// Domains skipped on git/disk external-change pings: unrelated to git state,
// expensive to refetch (hygiene, doctor, githubCli), or self-polled
// (mirrorHistory).
const externalChangeExempt = new Set([
  "cli",
  "cliShell",
  "agents",
  "doctor",
  "fs",
  "githubCli",
  "mirrorHistory",
  "runtime",
  "worktreeHygiene",
  "worktreeDiskUsage",
]);

function externalChangeAllows(queryKey: readonly unknown[]): boolean {
  return !externalChangeExempt.has(String(queryKeyDomain(queryKey)));
}

// Derived from a sample key so the slot tracks any prefix change.
const projectIdIndex = queryKeysFor("d").shigomoriConfig("p").indexOf("p");
function hostKeyProjectId(queryKey: readonly unknown[]): unknown {
  return queryKey[0] === HOST_SCOPE ? queryKey[projectIdIndex] : undefined;
}

export function invalidateHostDevice(
  queryClient: QueryClient,
  deviceId: string,
): void {
  refreshQueries(queryClient, {
    predicate: (query) => {
      if (hostKeyDeviceId(query.queryKey) !== deviceId) return false;
      return externalChangeAllows(query.queryKey);
    },
  });
}

// Device-scoped because worktree ids are path hashes that can collide across
// machines.
export function worktreeQueriesOn(
  deviceId: string,
  worktreeId: string,
): (query: { queryKey: readonly unknown[] }) => boolean {
  return (query) =>
    hostKeyDeviceId(query.queryKey) === deviceId &&
    query.queryKey.includes(worktreeId);
}

export function invalidateHostProject(
  queryClient: QueryClient,
  deviceId: string,
  projectId: string,
): void {
  refreshQueries(queryClient, {
    predicate: (query) => {
      if (hostKeyDeviceId(query.queryKey) !== deviceId) return false;
      if (hostKeyProjectId(query.queryKey) !== projectId) return false;
      return externalChangeAllows(query.queryKey);
    },
  });
}

// No domain exemptions: exempt queries also failed while disconnected.
export function invalidateDeviceSession(
  queryClient: QueryClient,
  deviceId: string,
): void {
  // Uses invalidateQueries over refreshQueries to restart queries stuck in
  // retry backoff.
  void queryClient.invalidateQueries({
    predicate: (query) => hostKeyDeviceId(query.queryKey) === deviceId,
  });
}

export function removeDeviceCache(
  queryClient: QueryClient,
  deviceId: string,
): void {
  queryClient.removeQueries({
    predicate: (query) => hostKeyDeviceId(query.queryKey) === deviceId,
  });
}

// Derived from a sample key so matching stays exact if the prefix changes.
const sampleWorktreePullRequestKey = queryKeysFor("d").worktreePullRequest(
  "p",
  "b",
);
const worktreePullRequestKeyLength = sampleWorktreePullRequestKey.length;
const prBranchScopeIndex =
  sampleWorktreePullRequestKey.indexOf(PR_BRANCH_SCOPE);

export function isWorktreePullRequestKey(query: {
  queryKey: readonly unknown[];
}): boolean {
  return (
    query.queryKey.length === worktreePullRequestKeyLength &&
    query.queryKey[prBranchScopeIndex] === PR_BRANCH_SCOPE
  );
}
