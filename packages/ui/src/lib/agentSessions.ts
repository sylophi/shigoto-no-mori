import type { StatusTone } from "../primitives/status-dot.tsx";
import type { AgentSession } from "@shigomori/contracts/schemas";

export const AGENT_STATE_VIEW: Record<
  AgentSession["state"],
  { label: string; tone: StatusTone }
> = {
  working: { label: "Working", tone: "sky" },
  waiting: { label: "Needs you", tone: "amber" },
  idle: { label: "Idle", tone: "slate" },
};

// Waiting wins over working, since that is the one to act on.
export function agentSessionsState(
  sessions: readonly AgentSession[],
): AgentSession["state"] {
  if (sessions.some((s) => s.state === "waiting")) return "waiting";
  if (sessions.some((s) => s.state === "working")) return "working";
  return "idle";
}

// The one that started waiting last.
export function waitingSession(
  sessions: readonly AgentSession[] | undefined,
): AgentSession | undefined {
  return sessions
    ?.filter((s) => s.state === "waiting")
    .reduce<AgentSession | undefined>(
      (last, s) => (last && last.at >= s.at ? last : s),
      undefined,
    );
}
