import { describePullRequest } from "../../lib/pullRequest.ts";
import type { StackPosition } from "@shigomori/contracts/pullRequestStack";
import type { PullRequest } from "@shigomori/contracts/schemas";
import { StatusPillView } from "./StatusPillView.tsx";

interface PullRequestPillProps {
  pr: PullRequest | undefined;
  // The pill then reads "#142 2/3", bottom counted first, the order the
  // stack merges in.
  stack?: StackPosition | null;
  // The row stands on a stack rail that already shows the order.
  hidePosition?: boolean;
}

export function PullRequestPillView({
  pr,
  stack,
  hidePosition,
}: PullRequestPillProps) {
  if (!pr) return null;
  const { Icon, tone, label } = describePullRequest(pr);
  const position = stack ? `${stack.index + 1}/${stack.size}` : null;
  const title = position
    ? `${label} #${pr.number}, ${position} in a stack`
    : `${label} #${pr.number}`;
  const text =
    position && !hidePosition ? `#${pr.number} ${position}` : `#${pr.number}`;
  return (
    <StatusPillView icon={Icon} tone={tone} tip={title} aria-label={title}>
      {text}
    </StatusPillView>
  );
}
