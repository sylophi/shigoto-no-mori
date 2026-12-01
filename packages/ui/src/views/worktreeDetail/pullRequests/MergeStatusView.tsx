import { Chip } from "../../../primitives/chip-button.tsx";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { describeChecks, type MergeVerdict } from "../../../lib/pullRequest.ts";
import { cn } from "../../../lib/utils.ts";
import type { PullRequestDetail } from "@shigomori/contracts/schemas";
import { ChecksPopoverView } from "./ChecksPopoverView.tsx";
import { ChecksSummaryIconView } from "./ChecksSummaryIconView.tsx";
import { MergeStateIconView } from "./MergeStateIconView.tsx";
import { TONE_MARK } from "../../../primitives/status-dot.tsx";

// Words that show carry data-status-label for MergeBox's measuring.
export function MergeStatusView({
  pr,
  verdict,
  compact,
}: {
  pr: PullRequestDetail;
  verdict: MergeVerdict;
  compact: boolean;
}) {
  const summary = describeChecks(pr.checks);
  const tip = compact ? verdict.label : null;
  const content = (
    <>
      {/* A failing check GitHub doesn't require warns. */}
      {verdict.by === "checks" && summary?.tone === "amber" ? (
        <ChecksSummaryIconView tone="amber" />
      ) : (
        <MergeStateIconView tone={verdict.tone} />
      )}
      {compact ? (
        <span className="sr-only">{verdict.label}</span>
      ) : (
        <span
          data-status-label
          className={cn("min-w-0 truncate", TONE_MARK[verdict.tone])}
        >
          {verdict.label}
        </span>
      )}
    </>
  );
  if (!summary) {
    return (
      <SimpleTooltip tip={tip}>
        <Chip className="max-w-full text-sm whitespace-nowrap">{content}</Chip>
      </SimpleTooltip>
    );
  }
  return (
    <ChecksPopoverView pr={pr} tip={tip} className="text-sm">
      {content}
    </ChecksPopoverView>
  );
}
