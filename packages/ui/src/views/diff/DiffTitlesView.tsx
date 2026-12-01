import { useState } from "react";
import { RelativeDate } from "../../primitives/relative-date.tsx";
import { DiffStats } from "../../primitives/diff-stats.tsx";
import { pluralize } from "@shigomori/contracts/words";

// Null when the changes couldn't be read.
export function WorktreeDiffSubtitleView({
  changedCount,
  worktreeName,
}: {
  changedCount: number | null;
  worktreeName: string;
}) {
  return (
    <>
      {changedCount === null
        ? "Changes"
        : changedCount > 0
          ? `${pluralize(changedCount, "file")} changed`
          : "No changes"}{" "}
      in <span className="font-mono">{worktreeName}</span>
    </>
  );
}

// Counted against the primary branch only.
export function BranchDiffSubtitleView({
  commits,
  more,
}: {
  // Unknown until the history is read, and for another base.
  commits: number | undefined;
  more: boolean;
}) {
  return commits === undefined
    ? "Since"
    : `${more ? `${commits}+ commits` : pluralize(commits, "commit")} since`;
}

// Only its hash when the author isn't known (a deep link), since a known
// one's hash ends its details' buttons.
export function CommitBylineView({
  commit,
  author,
  hash,
}: {
  commit: { author: string; date: string } | undefined;
  // login: null when GitHub has no user for the commit.
  author: { email: string | undefined; login: string | null | undefined };
  hash: string | undefined;
}) {
  if (!commit) return <span className="font-mono">{hash}</span>;
  const { email, login } = author;
  return (
    <>
      By{" "}
      {email === undefined || login === undefined ? (
        commit.author
      ) : (
        <AuthorToggle
          key={hash}
          shown={
            login === null
              ? [email, commit.author]
              : [`@${login}`, commit.author, email]
          }
        />
      )}
      , <RelativeDate date={commit.date} />
    </>
  );
}

function AuthorToggle({ shown }: { shown: readonly string[] }) {
  const [at, setAt] = useState(0);
  return (
    <button
      type="button"
      data-no-hit-area
      onClick={() => setAt((at + 1) % shown.length)}
      className="-mx-1 rounded px-1 transition-colors hover:bg-accent hover:text-foreground"
    >
      {shown[at]}
    </button>
  );
}

export function PullRequestDiffTitleView({
  title,
  number,
}: {
  title: string;
  number: number;
}) {
  return (
    <>
      {title}{" "}
      <span className="font-normal text-muted-foreground/60">#{number}</span>
    </>
  );
}

export function PullRequestDiffSubtitleView({
  changedFiles,
  baseRefName,
  additions,
  deletions,
}: {
  changedFiles: number;
  baseRefName: string;
  additions: number;
  deletions: number;
}) {
  return (
    <>
      {pluralize(changedFiles, "file")} changed into{" "}
      <span className="font-mono text-foreground/80">{baseRefName}</span>
      {", "}
      <DiffStats additions={additions} deletions={deletions} />
    </>
  );
}
