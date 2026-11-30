import type { ReactNode } from "react";
import { ChevronRight, FileDiff, FileQuestionMark } from "lucide-react";
import { DiffStats } from "../../../primitives/diff-stats.tsx";
import { RelativeDate } from "../../../primitives/relative-date.tsx";
import { SectionHeading } from "../../../primitives/section-heading.tsx";
import { TONE_MARK } from "../../../primitives/status-dot.tsx";
import { pluralize } from "@shigomori/contracts/words";
import { cn } from "../../../lib/utils.ts";
import { opensOnPress, warmOnRest } from "../../../lib/pointerIntent.ts";
import { getBrowseLeafSegment } from "@shigomori/contracts/projectPaths";
import type {
  CommitSummary,
  ChangedFile,
  StashEntry,
  Worktree,
} from "@shigomori/contracts/schemas";

// How many changed files the Changes row names before it just counts.
const NAMED_FILES = 3;

// The worktree page's way into the Git page, where git is done: a row
// per tab of it (Changes, Stashes, History), each saying what is there
// and opening it, and in the heading the moves worth a click from here,
// pushing and syncing from the primary branch. A merge or rebase
// stopped on conflicts shows above, since nothing else moves until it
// is settled. Everything here reads, and opens the Git page to act
// (GitSection reads it all).
export function GitSectionView({
  worktree,
  files,
  stashes,
  commits,
  branch,
  basePicker,
  syncPills,
  operationBanner,
  nav,
  warm,
}: {
  worktree: Worktree;
  // The uncommitted changes, the stashes, newest first, and the
  // newest commits.
  files: readonly ChangedFile[];
  stashes: readonly StashEntry[];
  // Undefined until the branch's history is read: none is shown rather
  // than commits that may not be the branch's own.
  commits: readonly CommitSummary[] | undefined;
  // How the branch stands against its base: its own commits
  // and whether there are more than were read.
  branch?: { base: string; own: number; more: boolean };
  // In place of the base's name where it can be changed.
  basePicker?: ReactNode;
  // The heading's moves (WorktreeSyncPill, WorktreePrimarySyncPill),
  // and a merge or rebase stopped on conflicts (OperationBanner).
  syncPills: ReactNode;
  operationBanner: ReactNode;
  nav: {
    toDiff: () => void;
    toStash: (hash: string) => void;
    toCommit: (hash: string) => void;
    // The History tab's list, from `hash`.
    toHistory: (hash: string) => void;
    toBranchDiff: () => void;
  };
  // The reads each way in opens on, started as the pointer rests on it.
  warm?: {
    changes: () => void;
    stash: (hash: string) => void;
    commit: (hash: string) => void;
  };
}) {
  const named = files.slice(0, NAMED_FILES);
  const count = worktree.changedCount;
  const unnamed = (count ?? 0) - named.length;
  const newestStash = stashes[0];
  const head = worktree.recentCommits[0];
  const sum = (side: "additions" | "deletions") =>
    files.reduce((n, file) => n + (file.counts?.[side] ?? 0), 0);

  return (
    <section className="space-y-2">
      {/* Held at the heading's height: the pills overhang it, so the
          rows don't shift when one appears. */}
      <div className="flex min-h-4 flex-wrap items-center gap-x-2 gap-y-1">
        <SectionHeading>Git</SectionHeading>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {syncPills}
        </div>
      </div>
      {operationBanner}
      <div className="flex flex-col">
        <EntryRow
          label="Changes"
          onOpen={nav.toDiff}
          warm={warm?.changes}
          trailing={
            // With not one file counted (binaries, or more new files than
            // the host counts) there is no total, not "+0 −0".
            files.some((file) => file.counts) && (
              <DiffStats
                additions={sum("additions")}
                deletions={sum("deletions")}
              />
            )
          }
        >
          {count === null ? (
            <>
              <FileQuestionMark
                aria-hidden
                className={cn(
                  "mr-1.5 inline size-3.5 align-[-0.125em]",
                  TONE_MARK.amber,
                )}
              />
              Couldn&apos;t read changes
            </>
          ) : count > 0 ? (
            <>
              {/* The sidebar's mark for uncommitted work, in its tone. */}
              <FileDiff
                aria-hidden
                className={cn(
                  "mr-1.5 inline size-3.5 align-[-0.125em]",
                  TONE_MARK.amber,
                )}
              />
              {pluralize(count, "file")} changed
              {named.length > 0 && (
                <Aside>
                  {named.map((f) => getBrowseLeafSegment(f.path)).join(", ")}
                  {unnamed > 0 && ` and ${unnamed} more`}
                </Aside>
              )}
            </>
          ) : (
            <Muted>No uncommitted changes</Muted>
          )}
        </EntryRow>
        {newestStash && (
          <EntryRow
            label="Stashes"
            onOpen={() => nav.toStash(newestStash.hash)}
            warm={warm && (() => warm.stash(newestStash.hash))}
            trailing={
              <Muted>
                <RelativeDate date={newestStash.date} />
              </Muted>
            }
          >
            {pluralize(stashes.length, "stash", "stashes")}
            <Aside>
              {newestStash.named
                ? newestStash.message
                : `On top of ${newestStash.message}`}
            </Aside>
          </EntryRow>
        )}
        {commits === undefined ? (
          <EntryRow label="History" onOpen={undefined}>
            {null}
          </EntryRow>
        ) : commits.length === 0 ? (
          <EntryRow label="History" onOpen={undefined}>
            <Muted>No commits yet</Muted>
          </EntryRow>
        ) : (
          commits.map((commit, index) => (
            <CommitRow
              key={commit.hash}
              label={index === 0 ? "History" : ""}
              commit={commit}
              local={index < worktree.unpushedCount}
              onOpen={() => nav.toCommit(commit.hash)}
              warm={warm && (() => warm.commit(commit.hash))}
            />
          ))
        )}
        {commits && head && (
          <HistoryLine
            behind={worktree.behindPrimary}
            branch={branch}
            basePicker={basePicker}
            onHistory={() => nav.toHistory(head.hash)}
            warmHistory={warm && (() => warm.commit(head.hash))}
            onBranch={nav.toBranchDiff}
          />
        )}
      </div>
    </section>
  );
}

// One way into the Git page: the tab's name (on its first row), what
// it holds, a trailing figure, and the chevron that says where the row
// leads. Without `onOpen` it only says.
function EntryRow({
  label,
  onOpen,
  warm,
  trailing,
  children,
}: {
  label: string;
  onOpen: (() => void) | undefined;
  warm?: () => void;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const body = (
    <>
      <span className="w-16 shrink-0 text-xs text-muted-foreground">
        {label}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm">{children}</span>
      {trailing && (
        <span className="flex shrink-0 items-center gap-3 text-xs">
          {trailing}
        </span>
      )}
      <ChevronRight
        aria-hidden
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground/40",
          !onOpen && "invisible",
        )}
      />
    </>
  );
  const shape =
    "-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-1.5 text-left";
  if (!onOpen) return <div className={shape}>{body}</div>;
  return (
    <button
      type="button"
      {...opensOnPress(onOpen)}
      {...warmOnRest(warm)}
      className={cn(
        shape,
        "hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring",
      )}
    >
      {body}
    </button>
  );
}

// A commit under History: whether a remote has it yet, its subject,
// and in fixed columns its hash, age and size, so they line up.
function CommitRow({
  label,
  commit,
  local,
  onOpen,
  warm,
}: {
  label: string;
  commit: CommitSummary;
  local: boolean;
  onOpen: () => void;
  warm?: () => void;
}) {
  return (
    <EntryRow
      label={label}
      onOpen={onOpen}
      warm={warm}
      trailing={
        <span className="grid grid-cols-[4.5rem_4.5rem_4.5rem] items-center text-muted-foreground phone:grid-cols-[auto_auto] phone:gap-3">
          <span className="font-mono phone:hidden">{commit.hash}</span>
          <span className="truncate">
            <RelativeDate date={commit.date} />
          </span>
          <span className="flex justify-end">
            {(commit.additions > 0 || commit.deletions > 0) && (
              <DiffStats
                additions={commit.additions}
                deletions={commit.deletions}
              />
            )}
          </span>
        </span>
      }
    >
      <span className="mr-2 inline-flex align-middle">
        <CommitDot local={local} />
      </span>
      {commit.subject}
    </EntryRow>
  );
}

// Under the newest commits: how the branch stands against its base
// ("5 commits ahead of origin/main, 4 behind"), and the ways to
// the whole history and to everything the branch changes at once.
function HistoryLine({
  behind,
  branch,
  basePicker,
  onHistory,
  warmHistory,
  onBranch,
}: {
  behind: number;
  // `more`: more commits than the history read returned.
  branch: { base: string; own: number; more: boolean } | undefined;
  basePicker: ReactNode;
  onHistory: () => void;
  warmHistory?: () => void;
  onBranch: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 pl-19 text-xs text-muted-foreground">
      {branch && (
        <span>
          {branch.more
            ? `${branch.own}+ commits`
            : pluralize(branch.own, "commit")}{" "}
          ahead of{" "}
          {basePicker ? (
            <span className="-my-1 inline-flex align-middle">{basePicker}</span>
          ) : (
            branch.base
          )}
          {behind > 0 && `, ${behind} behind`}
        </span>
      )}
      <span className="ml-auto flex items-center gap-3">
        <LineLink onOpen={onHistory} warm={warmHistory}>
          All history
        </LineLink>
        {branch && <LineLink onOpen={onBranch}>All branch changes</LineLink>}
      </span>
    </div>
  );
}

function LineLink({
  onOpen,
  warm,
  children,
}: {
  onOpen: () => void;
  warm?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      {...warmOnRest(warm)}
      className="inline-flex items-center gap-0.5 hover:text-foreground"
    >
      {children}
      <ChevronRight aria-hidden className="size-3.5 opacity-60" />
    </button>
  );
}

// A commit's mark: the accent while it exists only here, muted once a
// remote has it.
function CommitDot({ local }: { local: boolean }) {
  return (
    <span
      className={cn(
        "size-2.5 rounded-full",
        local ? "bg-emerald-500" : "bg-muted-foreground/45",
      )}
    />
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

// What follows a row's figure, set apart by space and tone rather than
// a separator.
function Aside({ children }: { children: ReactNode }) {
  return <span className="ml-2 text-muted-foreground">{children}</span>;
}
