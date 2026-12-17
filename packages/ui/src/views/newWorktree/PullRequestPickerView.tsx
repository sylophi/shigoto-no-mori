import {
  FolderGit2,
  GitFork,
  GitPullRequest,
  GitPullRequestDraft,
} from "lucide-react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type {
  PullRequestCandidate,
  PullRequestCandidateList,
  Worktree,
} from "@shigomori/contracts/schemas";
import { ErrorBanner } from "../../primitives/error-banner.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { useNow } from "../../hooks/useNow.ts";
import {
  PULL_REQUEST_SOURCE_UNAVAILABLE_TEXT,
  pullRequestBlockedBy,
} from "../../lib/pullRequest.ts";
import { formatRelativeTime } from "../../lib/relativeTime.ts";
import { cn } from "../../lib/utils.ts";

export function PullRequestSourceView({
  query,
  selected,
  onSelect,
  worktreeByBranch,
  disabled,
}: {
  query:
    | { isPending: true; isError: false }
    | { isPending: false; isError: true; error: Error }
    | { isPending: false; isError: false; data: PullRequestCandidateList };
  selected: PullRequestCandidate | null;
  onSelect: (pr: PullRequestCandidate) => void;
  worktreeByBranch: Map<string, Worktree>;
  disabled?: boolean;
}) {
  return (
    <>
      <span className="block text-sm font-medium">Pull request</span>
      {query.isPending ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">
          Loading pull requests…
        </p>
      ) : query.isError ? (
        <ErrorBanner
          message={query.error.message}
          title="Couldn't load pull requests"
        />
      ) : query.data.status === "unavailable" ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">
          {PULL_REQUEST_SOURCE_UNAVAILABLE_TEXT[query.data.reason]}
        </p>
      ) : (
        <PullRequestPicker
          pullRequests={query.data.pullRequests}
          selected={selected}
          onSelect={onSelect}
          worktreeByBranch={worktreeByBranch}
          disabled={disabled}
        />
      )}
      {selected && <SelectionNote pr={selected} />}
    </>
  );
}

function SelectionNote({ pr }: { pr: PullRequestCandidate }) {
  return (
    <p className="text-xs text-muted-foreground">
      Checks out{" "}
      <span className="font-mono text-foreground/80">
        {pr.fromFork ? `refs/pull/${pr.number}/head` : pr.headRefName}
      </span>
      {pr.fromFork
        ? // Doesn't name the local branch: a fork head that collides with a
          // local name gets an owner-prefixed one, depending on git config.
          ". The head lives in a fork, so nothing is configured to push back to it."
        : ", tracking the branch on the remote."}
    </p>
  );
}

// Rows with no free branch name left are shown but not selectable. Hiding
// them would leave the user hunting for a PR that's right there on GitHub.
function PullRequestPicker({
  pullRequests,
  selected,
  onSelect,
  worktreeByBranch,
  disabled,
}: {
  pullRequests: readonly PullRequestCandidate[];
  selected: PullRequestCandidate | null;
  onSelect: (pr: PullRequestCandidate) => void;
  worktreeByBranch: Map<string, Worktree>;
  disabled?: boolean;
}) {
  if (pullRequests.length === 0) {
    return (
      <p
        data-slot="frame"
        className="rounded-md border border-input px-3 py-6 text-center text-sm text-muted-foreground"
      >
        No open pull requests.
      </p>
    );
  }
  return (
    <RadioGroup<number | null>
      value={selected?.number ?? null}
      onValueChange={(number) => {
        const pr = pullRequests.find(
          (candidate) => candidate.number === number,
        );
        if (pr) onSelect(pr);
      }}
      aria-label="Pull request"
      data-slot="frame"
      // Each row is followed by Radio.Root's hidden input, so the last
      // row is the second child from the end.
      className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-input [&>:nth-last-child(2)]:border-b-0"
    >
      {pullRequests.map((pr) => (
        <PullRequestRow
          key={pr.number}
          pr={pr}
          occupiedBy={pullRequestBlockedBy(pr, worktreeByBranch)}
          disabled={disabled}
        />
      ))}
    </RadioGroup>
  );
}

function PullRequestRow({
  pr,
  occupiedBy,
  disabled,
}: {
  pr: PullRequestCandidate;
  occupiedBy: Worktree | undefined;
  disabled?: boolean;
}) {
  const now = useNow();
  const Icon = pr.isDraft ? GitPullRequestDraft : GitPullRequest;
  const taken = occupiedBy !== undefined;
  return (
    <SimpleTooltip
      tip={
        taken
          ? `${pr.headRefName} is already checked out in ${occupiedBy.name}`
          : undefined
      }
    >
      <Radio.Root
        value={pr.number}
        disabled={disabled || taken}
        nativeButton
        // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- Radio.Root renders the row's content into it
        render={<button type="button" />}
        className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors not-data-checked:enabled:hover:bg-accent/60 disabled:cursor-not-allowed disabled:opacity-50 data-checked:bg-accent data-checked:text-accent-foreground"
      >
        <Icon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            pr.isDraft ? "text-muted-foreground" : "text-emerald-500",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2.5">
            <SimpleTooltip whenTruncated tip={`${pr.title} #${pr.number}`}>
              <span className="min-w-0 flex-1 truncate text-sm">
                {pr.title}{" "}
                <span className="text-muted-foreground/60">#{pr.number}</span>
              </span>
            </SimpleTooltip>
            <span className="shrink-0 text-xs text-muted-foreground/70">
              {formatRelativeTime(new Date(pr.updatedAt).getTime(), now)}
            </span>
          </span>
          <span className="flex items-baseline gap-3 text-xs text-muted-foreground">
            <span className="max-w-2/5 shrink-0 truncate">
              @{pr.authorLogin}
            </span>
            <span className="min-w-0 truncate font-mono">{pr.headRefName}</span>
            {pr.headRepo && (
              <span className="flex min-w-0 items-center gap-1">
                <GitFork aria-label="Fork" className="size-3 shrink-0" />
                <span className="self-baseline truncate">{pr.headRepo}</span>
              </span>
            )}
            {taken && (
              <span className="ml-auto flex min-w-0 items-center gap-1">
                <FolderGit2
                  aria-label="Checked out in"
                  className="size-3 shrink-0"
                />
                <span className="self-baseline truncate">
                  {occupiedBy.name}
                </span>
              </span>
            )}
          </span>
        </span>
      </Radio.Root>
    </SimpleTooltip>
  );
}
