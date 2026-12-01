import { Bot } from "lucide-react";
import { TONE_TEXT } from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { needLine } from "../../lib/agentNeeds.ts";
import { AGENT_STATE_VIEW, waitingSession } from "../../lib/agentSessions.ts";
import { cn } from "../../lib/utils.ts";
import type { Worktree } from "@shigomori/contracts/schemas";

// Holds still like a failed script's mark: it is news, not progress.
export function AgentWaitingMarkView({ worktree }: { worktree: Worktree }) {
  const session = waitingSession(worktree.agentSessions);
  if (!session) return null;
  const line = needLine(session);
  const view = AGENT_STATE_VIEW.waiting;
  return (
    <SimpleTooltip tip={line}>
      <span
        aria-label={line}
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5 text-3xs font-medium",
          TONE_TEXT[view.tone],
        )}
      >
        <Bot aria-hidden className="size-3" />
        {view.label}
      </span>
    </SimpleTooltip>
  );
}
