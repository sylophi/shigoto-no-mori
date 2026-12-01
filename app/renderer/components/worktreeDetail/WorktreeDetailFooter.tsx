import { useRef } from "react";
import { AgentSessionsMenu } from "./AgentSessionsMenu";
import { useFittedLabels } from "./footerFit";
import {
  type WorktreeDetailFooterProps,
  WorktreeDetailFooterView,
} from "@shigomori/ui/views/worktreeDetail/WorktreeDetailFooterView.tsx";
import { useWorktreeSwitches } from "@/hooks/worktrees/useWorktreeMutations";
import { WorktreeOptionsView } from "@shigomori/ui/views/worktreeDetail/WorktreeOptionsView.tsx";

export function WorktreeDetailFooter({
  options,
  ...props
}: WorktreeDetailFooterProps) {
  const footerRef = useRef<HTMLElement>(null);
  const leadingRef = useRef<HTMLDivElement>(null);
  const collapsedThrough = useFittedLabels(footerRef, leadingRef);
  const { worktree, state } = props;
  const busy = state.kind === "normal" && state.busy;
  const switches = useWorktreeSwitches(worktree, busy);
  return (
    <WorktreeDetailFooterView
      {...props}
      footerRef={footerRef}
      leadingRef={leadingRef}
      collapsedThrough={collapsedThrough}
      agents={
        worktree.agentSessions?.length ? (
          <AgentSessionsMenu
            worktree={worktree}
            sessions={worktree.agentSessions}
            busy={busy}
          />
        ) : null
      }
      optionsMenu={
        <WorktreeOptionsView {...switches}>{options}</WorktreeOptionsView>
      }
    />
  );
}
