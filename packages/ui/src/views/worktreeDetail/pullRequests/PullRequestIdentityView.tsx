import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { useLayoutEffect, useRef, useState } from "react";
import { formatRelativeTime } from "../../../lib/relativeTime.ts";
import type { PullRequestDetail } from "@shigomori/contracts/schemas";
import { DiffButtonView } from "../DiffButtonView.tsx";
import { PullRequestStateLabelView } from "./PullRequestStateLabelView.tsx";
import { MERGE_VERB } from "./pullRequestShared.ts";
import { PullRequestTitleLinkView } from "./PullRequestTitleLinkView.tsx";

// A hidden natural-width copy of the row measures whether the "last updated"
// clause fits.
export function PullRequestIdentityView({
  pr,
  now,
  showUpdated: posed,
  onOpenDiff,
}: {
  pr: PullRequestDetail;
  now: number;
  // A sheet's pose. Left out, the row measures whether the clause fits.
  showUpdated?: boolean;
  onOpenDiff: () => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measurerRef = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measurer = measurerRef.current;
    if (!row || !measurer || posed !== undefined) return;
    const check = () => setFits(measurer.scrollWidth <= row.clientWidth);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(row);
    observer.observe(measurer);
    return () => observer.disconnect();
  }, [posed]);
  const showUpdated = posed ?? fits;

  const updatedDate = new Date(pr.updatedAt);
  const updatedTip = updatedDate.toLocaleString();
  const updatedLabel = `, last updated ${formatRelativeTime(updatedDate.getTime(), now)}`;

  const metaRow = (trailing: string | null) => (
    <>
      <MetaSentence
        authorLogin={pr.authorLogin}
        verb={MERGE_VERB[pr.state]}
        baseRefName={pr.baseRefName}
        updatedTip={updatedTip}
        trailing={trailing}
      />
      {pr.changedFiles > 0 && (
        <DiffButtonView
          changedFiles={pr.changedFiles}
          additions={pr.additions}
          deletions={pr.deletions}
          onClick={onOpenDiff}
        />
      )}
    </>
  );

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="min-w-0 flex-1 text-lg leading-snug font-medium select-text">
          <PullRequestTitleLinkView pr={pr} />{" "}
          <span className="font-normal text-muted-foreground/60">
            #{pr.number}
          </span>
        </h3>
        <PullRequestStateLabelView pr={pr} />
      </div>
      <div
        ref={rowRef}
        className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
      >
        {metaRow(showUpdated ? updatedLabel : null)}
        {/* inert, since pointer-events-none alone leaves the copy focusable.
            The wrapper clips, else the nowrap copy widens the scroll pane. The
            inner div stays w-max so width changes still re-measure. */}
        <div
          aria-hidden
          inert
          className="pointer-events-none invisible absolute inset-x-0 top-0 overflow-hidden"
        >
          <div
            ref={measurerRef}
            className="flex w-max items-center gap-x-3 whitespace-nowrap"
          >
            {metaRow(updatedLabel)}
          </div>
        </div>
      </div>
    </div>
  );
}

function MetaSentence({
  authorLogin,
  verb,
  baseRefName,
  updatedTip,
  trailing,
}: {
  authorLogin: string;
  verb: string;
  baseRefName: string;
  updatedTip: string;
  trailing: string | null;
}) {
  return (
    <SimpleTooltip tip={updatedTip}>
      <p className="text-xs text-muted-foreground select-text">
        <span className="text-foreground/80">@{authorLogin}</span> {verb}{" "}
        <span className="font-mono text-foreground/80">{baseRefName}</span>
        {trailing}
      </p>
    </SimpleTooltip>
  );
}
