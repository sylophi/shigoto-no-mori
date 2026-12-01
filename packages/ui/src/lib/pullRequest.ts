import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";
import { forkBranchCandidates } from "@shigomori/contracts/git/branches";
import {
  autoMergeArms,
  mergeSettingsOf,
  pickMergeMethod,
} from "@shigomori/contracts/mergeMethods";
import { pluralize } from "@shigomori/contracts/words";
import {
  isBranchsPullRequest,
  type MergeMethod,
  type PullRequest,
  type PullRequestCandidate,
  type GhUnavailableReason,
  type PullRequestCheck,
  type PullRequestCheckBucket,
  type PullRequestChecksSummary,
  type PullRequestDetail,
  type PullRequestMergeState,
  type PullRequestReviewerState,
  type PullRequestReviews,
  type PullRequestSourceUnavailable,
  type RepoMergeConfig,
  type Worktree,
} from "@shigomori/contracts/schemas";

export type PullRequestTone = "emerald" | "violet" | "rose" | "slate" | "amber";

interface ToneLabel {
  label: string;
  tone: PullRequestTone;
}

export interface PullRequestDescriptor extends ToneLabel {
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

export function describePullRequest(pr: PullRequest): PullRequestDescriptor {
  if (pr.state === "MERGED") {
    return { Icon: GitMerge, tone: "violet", label: "Merged PR" };
  }
  if (pr.state === "CLOSED") {
    return { Icon: GitPullRequestClosed, tone: "rose", label: "Closed PR" };
  }
  if (pr.isDraft) {
    return { Icon: GitPullRequestDraft, tone: "slate", label: "Draft PR" };
  }
  return { Icon: GitPullRequest, tone: "emerald", label: "Open PR" };
}

export const GH_UNAVAILABLE_TEXT: Record<GhUnavailableReason, string> = {
  "integration-off": "The GitHub integration is off in Settings.",
  "gh-missing": "The GitHub CLI (gh) isn't installed.",
  "gh-signed-out": "The GitHub CLI isn't signed in. Run gh auth login.",
};

export const PULL_REQUEST_SOURCE_UNAVAILABLE_TEXT: Record<
  PullRequestSourceUnavailable,
  string
> = {
  ...GH_UNAVAILABLE_TEXT,
  "no-github-remote": "This project has no GitHub remote.",
  "gh-failed": "Couldn't reach GitHub.",
};

const FOLDER_SLUG_WORDS = 4;
const FOLDER_SLUG_MAX = 28;

export function pullRequestFolderName(pr: PullRequestCandidate): string {
  const words = pr.title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, FOLDER_SLUG_WORDS);
  const slug = words.join("-").slice(0, FOLDER_SLUG_MAX).replace(/-+$/, "");
  return slug ? `pr-${pr.number}-${slug}` : `pr-${pr.number}`;
}

function pullRequestBranchCandidates(pr: PullRequestCandidate): string[] {
  if (!pr.fromFork) return [pr.headRefName];
  return forkBranchCandidates(
    pr.number,
    pr.headRefName,
    pr.headRepo?.split("/")[0],
  );
}

// Return the last candidate's holder because blocked fork PRs are usually
// already checked out under the fallback name.
export function pullRequestBlockedBy(
  pr: PullRequestCandidate,
  worktreeByBranch: Map<string, Worktree>,
): Worktree | undefined {
  const holders = pullRequestBranchCandidates(pr).map((branch) =>
    worktreeByBranch.get(branch),
  );
  return holders.every((held) => held !== undefined)
    ? holders.at(-1)
    : undefined;
}

export interface MergeStateDescriptor extends ToneLabel {
  canMerge: boolean;
}

export function armsAutoMerge(
  config: RepoMergeConfig | null,
  pr: PullRequestDetail,
  stacked: boolean,
): boolean {
  return (
    mergeSettingsOf(config).autoMerge &&
    !stacked &&
    !pr.isDraft &&
    autoMergeArms(pr.mergeState)
  );
}

// Check isDraft first because gh often reports CLEAN for draft PRs.
export function describeMergeState(
  state: PullRequestMergeState,
  isDraft: boolean,
  autoMerge: boolean,
): MergeStateDescriptor {
  if (isDraft) {
    return { label: "Draft", tone: "slate", canMerge: false };
  }
  switch (state) {
    case "CLEAN":
    case "HAS_HOOKS":
      return { label: "Ready to merge", tone: "emerald", canMerge: true };
    case "UNSTABLE":
      return {
        label: "Mergeable, checks not passing",
        tone: "amber",
        canMerge: true,
      };
    case "BEHIND":
      return {
        label: autoMerge
          ? "Behind base, waiting for an update"
          : "Behind base, will update first",
        tone: "amber",
        canMerge: true,
      };
    case "BLOCKED":
      return autoMerge
        ? { label: "Waiting on requirements", tone: "amber", canMerge: true }
        : {
            label: "Blocked by branch protections",
            tone: "rose",
            canMerge: false,
          };
    case "DIRTY":
      return { label: "Conflicts with base", tone: "rose", canMerge: false };
    case "DRAFT":
    case "UNKNOWN":
      return {
        label: "Mergeable state unknown",
        tone: "slate",
        canMerge: false,
      };
  }
}

export interface MergeVerdict extends ToneLabel {
  by: "merge" | "checks" | "reviews";
}

const said = (
  { label, tone }: ToneLabel,
  by: MergeVerdict["by"],
): MergeVerdict => ({ label, tone, by });

export function describeMergeVerdict(
  pr: PullRequestDetail,
  status: ToneLabel,
  armed: boolean,
): MergeVerdict {
  if (pr.isDraft || pr.mergeState === "DIRTY") return said(status, "merge");
  const checks = describeChecks(pr.checks);
  if (checks?.tone === "rose") {
    const mergeable =
      pr.mergeState === "UNSTABLE" ||
      pr.mergeState === "CLEAN" ||
      pr.mergeState === "HAS_HOOKS";
    return said(
      { label: checks.label, tone: mergeable ? "amber" : "rose" },
      "checks",
    );
  }
  if (armed) return said(status, checks?.tone === "amber" ? "checks" : "merge");
  if (checks?.tone === "amber") return said(checks, "checks");
  if (pr.mergeState === "BLOCKED" && pr.reviews) {
    const reviews = describeReviews(pr.reviews);
    if (reviews && (reviews.tone === "amber" || reviews.tone === "rose")) {
      return said(reviews, "reviews");
    }
  }
  return said(status, "merge");
}

export function ownBranchPullRequest(
  pr: PullRequestDetail | null,
): PullRequestDetail | null {
  return pr !== null && isBranchsPullRequest(pr) ? pr : null;
}

// GitHub briefly reports DRAFT or UNKNOWN after marking a PR ready while
// recomputing merge state.
export function mergeStateSettling(pr: PullRequestDetail): boolean {
  return (
    pr.state === "OPEN" &&
    !pr.isDraft &&
    (pr.mergeState === "UNKNOWN" || pr.mergeState === "DRAFT")
  );
}

export function describeChecks(
  summary: PullRequestChecksSummary,
): ToneLabel | null {
  if (summary.total === 0) return null;
  if (summary.failing > 0) {
    const failing = `${pluralize(summary.failing, "check")} failing`;
    return {
      label:
        summary.pending > 0
          ? `${failing}, ${summary.pending} pending`
          : failing,
      tone: "rose",
    };
  }
  if (summary.pending > 0) {
    return {
      label: `${pluralize(summary.pending, "check")} pending`,
      tone: "amber",
    };
  }
  if (summary.passed === 0) {
    return {
      label: `${pluralize(summary.total, "check")} skipped`,
      tone: "slate",
    };
  }
  return {
    label: `${pluralize(summary.passed, "check")} passed`,
    tone: "emerald",
  };
}

// Ignore CHANGES_REQUESTED once GitHub marks the PR APPROVED (non-write
// reviewers cannot block).
export function describeReviews({
  decision,
  reviewers,
}: PullRequestReviews): ToneLabel | null {
  const approvals = reviewers.filter((r) => r.state === "APPROVED").length;
  if (
    decision === "CHANGES_REQUESTED" ||
    (decision !== "APPROVED" &&
      reviewers.some((r) => r.state === "CHANGES_REQUESTED"))
  ) {
    return { label: "Changes requested", tone: "rose" };
  }
  if (decision === "REVIEW_REQUIRED") {
    return {
      label:
        approvals > 0
          ? `Review required, ${pluralize(approvals, "approval")}`
          : "Review required",
      tone: "amber",
    };
  }
  if (approvals > 0) {
    return { label: pluralize(approvals, "approval"), tone: "emerald" };
  }
  if (decision === "APPROVED") return { label: "Approved", tone: "emerald" };
  if (reviewers.some((r) => r.state === "REQUESTED")) {
    return { label: "Review requested", tone: "slate" };
  }
  if (reviewers.length > 0) return { label: "No approvals yet", tone: "slate" };
  return null;
}

const REVIEWER_STATE_ORDER: readonly PullRequestReviewerState[] = [
  "CHANGES_REQUESTED",
  "APPROVED",
  "COMMENTED",
  "REQUESTED",
];

export function sortReviewersWorstFirst(
  reviewers: PullRequestReviews["reviewers"],
): PullRequestReviews["reviewers"] {
  return reviewers.toSorted(
    (a, b) =>
      REVIEWER_STATE_ORDER.indexOf(a.state) -
      REVIEWER_STATE_ORDER.indexOf(b.state),
  );
}

const CHECK_BUCKET_ORDER: readonly PullRequestCheckBucket[] = [
  "failing",
  "pending",
  "passed",
  "neutral",
  "skipped",
];

export function checksBreakdown(summary: PullRequestChecksSummary): string {
  return CHECK_BUCKET_ORDER.filter((bucket) => summary[bucket] > 0)
    .map((bucket) => `${summary[bucket]} ${bucket}`)
    .join(", ");
}

export function sortChecksWorstFirst(
  checks: readonly PullRequestCheck[],
): PullRequestCheck[] {
  return checks.toSorted(
    (a, b) =>
      CHECK_BUCKET_ORDER.indexOf(a.bucket) -
      CHECK_BUCKET_ORDER.indexOf(b.bucket),
  );
}

export const MERGE_METHOD_LABEL: Record<MergeMethod, string> = {
  merge: "Merge",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
};

export function autoMergeButtonLabel(method: MergeMethod): string {
  return `${MERGE_METHOD_LABEL[method]} when ready`;
}

export function describeArmedAutoMerge(method: MergeMethod): ToneLabel {
  return {
    label: `Will ${MERGE_METHOD_LABEL[method].toLowerCase()} when ready`,
    tone: "amber",
  };
}

export function resolveMergeMethod(
  config: RepoMergeConfig | null,
  lastPicked: MergeMethod | undefined,
): { primary: MergeMethod | null; allowed: readonly MergeMethod[] } {
  const { allowed } = mergeSettingsOf(config);
  return { primary: pickMergeMethod(allowed, lastPicked), allowed };
}
