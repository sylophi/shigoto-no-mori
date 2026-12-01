import {
  Bot,
  FilePen,
  Globe,
  ListChecks,
  type LucideIcon,
  MessageCircleQuestion,
  ShieldQuestion,
  SquareTerminal,
} from "lucide-react";
import type { AgentSession } from "@shigomori/contracts/schemas";
import { capitalized, pluralize } from "@shigomori/contracts/words";
import { harnessLabel } from "@shigomori/contracts/harnesses";
import { AGENT_STATE_VIEW } from "./agentSessions.ts";

// A prompt with no tool reads as plainly needing you.
interface NeedView {
  Icon: LucideIcon;
  verb: string;
  sentence: string;
  text: string | undefined;
}

const EDITS = new Set(["Edit", "MultiEdit", "NotebookEdit", "apply_patch"]);
const COMMANDS = new Set(["Bash", "PowerShell", "shell", "exec_command"]);

export function needView(session: AgentSession): NeedView {
  const [Icon, verb] = needKind(session.tool);
  return {
    Icon,
    verb,
    sentence: `${harnessLabel(session.harness)} ${verb}`,
    text: session.need,
  };
}

function needKind(tool: string | undefined): [LucideIcon, string] {
  if (tool === undefined) return [Bot, "needs you"];
  if (tool === "AskUserQuestion") return [MessageCircleQuestion, "asks"];
  if (tool === "ExitPlanMode") {
    return [ListChecks, "has a plan for you to review"];
  }
  if (COMMANDS.has(tool)) return [SquareTerminal, "wants to run"];
  if (EDITS.has(tool)) return [FilePen, "wants to edit"];
  if (tool === "Write") return [FilePen, "wants to write"];
  if (tool === "WebFetch") return [Globe, "wants to fetch"];
  if (tool === "WebSearch") return [Globe, "wants to search"];
  return [ShieldQuestion, `wants to use ${toolName(tool)}`];
}

function toolName(tool: string): string {
  const [prefix, server, ...name] = tool.split("__");
  if (prefix !== "mcp" || server === undefined || name.length === 0) {
    return tool;
  }
  return `${name.join("__")} from ${server}`;
}

// "Codex wants to run: pnpm test".
export function needLine(session: AgentSession): string {
  const { sentence, text } = needView(session);
  return text ? `${sentence}: ${text}` : sentence;
}

export function stateLabel(
  session: AgentSession,
  withHarness: boolean,
): string {
  if (session.state === "waiting") {
    const { verb, sentence } = needView(session);
    return withHarness ? sentence : capitalized(verb);
  }
  if (!withHarness) return AGENT_STATE_VIEW[session.state].label;
  return `${harnessLabel(session.harness)} is ${session.state}`;
}

export function agentsNeedYou(count: number): string {
  return pluralize(count, "agent needs you", "agents need you");
}
