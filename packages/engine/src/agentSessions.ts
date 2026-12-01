import { createHash } from "node:crypto";
import type { AgentSession as WireSession } from "@shigomori/contracts/schemas/worktree";
import { relativeInside } from "@shigomori/contracts/projectPaths";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { canonicalJson } from "./json.ts";

export type AgentState = WireSession["state"];

// `waits`: the open permission prompts, oldest first, as waitEntry builds them.
export type AgentSession = WireSession & {
  readonly waits?: ReadonlyArray<string>;
};

export type AgentEvent = {
  readonly name: string;
  readonly session: string;
  readonly cwd: string;
  readonly notificationType: string;
  readonly agentId: string;
  readonly toolName: string;
  readonly toolInput: unknown;
  readonly prompt: string;
  readonly sessionTitle: string;
  readonly lastMessage: string;
};

// A harness may send a field in any shape, so one that spells it differently
// still names its session.
const field = Schema.Unknown.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform<string, unknown>({
      decode: (value) => (typeof value === "string" ? value : ""),
      encode: (value) => value,
    }),
  ),
  Schema.withDecodingDefaultKey(Effect.succeed("")),
);

const HookEvent = Schema.fromJsonString(
  Schema.Struct({
    hook_event_name: field,
    session_id: field,
    cwd: field,
    notification_type: field,
    agent_id: field,
    tool_name: field,
    tool_input: Schema.optional(Schema.Unknown),
    prompt: field,
    session_title: field,
    last_assistant_message: field,
  }),
);

export function parseAgentEvent(raw: string): AgentEvent | undefined {
  const decoded = Schema.decodeOption(HookEvent)(raw);
  if (Option.isNone(decoded)) return undefined;
  const fields = decoded.value;
  const event = {
    name: fields.hook_event_name,
    session: fields.session_id,
    cwd: fields.cwd,
    notificationType: fields.notification_type,
    agentId: fields.agent_id,
    toolName: fields.tool_name,
    toolInput: fields.tool_input ?? null,
    prompt: fields.prompt,
    sessionTitle: fields.session_title,
    lastMessage: fields.last_assistant_message,
  };
  return event.session === "" ? undefined : event;
}

// The prompt carries no call id, so the call is its tool and input, which its
// PostToolUse repeats. A question's PostToolUse adds the answers, so those are
// left out.
function toolWait(event: AgentEvent): string {
  let input = event.toolInput;
  if (event.toolName === "AskUserQuestion" && Predicate.isObject(input)) {
    const { answers: _answers, annotations: _annotations, ...rest } = input;
    input = rest;
  }
  return createHash("sha256")
    .update(`${event.toolName}\0${canonicalJson(input)}`)
    .digest("hex")
    .slice(0, 16);
}

// Tab-separated. clipLine folds whitespace, so no tab is in the text.
const waitEntry = (event: AgentEvent) =>
  `${toolWait(event)}\t${event.toolName}\t${waitNeed(event)}`;

function waitAsk(entry: string) {
  const [call = "", tool = "", ...need] = entry.split("\t");
  return { call, tool, need: need.join("\t") };
}

const AGENT_LINE_MAX = 120;
const AGENT_MESSAGE_MAX = 400;

const text = (value: unknown) => (typeof value === "string" ? value : "");

// Empty when nothing says more than the tool (a plan to review).
function waitNeed(event: AgentEvent): string {
  const input = Predicate.isObject(event.toolInput) ? event.toolInput : {};
  const questions = Array.isArray(input.questions) ? input.questions : [];
  if (questions.length > 0) {
    const first: unknown = questions[0];
    const question = Predicate.hasProperty(first, "question")
      ? text(first.question)
      : "";
    return clipLine(question, AGENT_LINE_MAX);
  }
  const cwd = event.cwd.replace(/\/$/, "");
  for (const key of ["command", "file_path", "url", "path", "pattern"]) {
    let value = text(input[key]);
    if (value === "") continue;
    if (event.cwd !== "") value = relativeInside(value, cwd) ?? value;
    return clipLine(value, AGENT_LINE_MAX);
  }
  return "";
}

export const truncate = (line: string, max: number): string => {
  const chars = [...line];
  return max < 2 || chars.length <= max
    ? line
    : `${chars.slice(0, max - 1).join("")}…`;
};

const clipLine = (line: string, max: number) =>
  truncate(line.split(/\s+/).filter(Boolean).join(" "), max);

export const anyWorking = (sessions: ReadonlyArray<AgentSession>) =>
  sessions.some(({ state }) => state === "working");

export const anyActive = (sessions: ReadonlyArray<AgentSession>) =>
  sessions.some(({ state }) => state !== "idle");

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((entry, index) => entry === b[index]);

// A session waits while any prompt is open, and a tool's end closes only its
// own prompt: tools run side by side, and PostToolUse, installed async, can
// land after a later prompt or after the turn's Stop.
export function applyAgentEvent(
  // An unbound session's state is "": any change of state binds it.
  session: Omit<AgentSession, "state"> & { readonly state: AgentState | "" },
  event: AgentEvent,
  now: number,
): AgentSession | "unbind" | undefined {
  const waits = session.waits ?? [];
  let state: AgentState | "" = session.state;
  let nextWaits = waits;
  let title = session.title ?? "";
  let message = session.message ?? "";
  switch (event.name) {
    case "UserPromptSubmit":
      state = "working";
      nextWaits = [];
      message = "";
      if (event.sessionTitle !== "") {
        title = clipLine(event.sessionTitle, AGENT_LINE_MAX);
      } else if (title === "") {
        title = clipLine(event.prompt, AGENT_LINE_MAX);
      }
      break;
    case "PermissionRequest":
      state = "waiting";
      nextWaits = [...waits, waitEntry(event)];
      break;
    case "PostToolUse":
    case "PostToolUseFailure": {
      // Skips hashing the input (a whole file, for a Write).
      if (waits.length === 0) return undefined;
      const call = toolWait(event);
      const index = waits.findIndex((entry) => waitAsk(entry).call === call);
      if (index < 0) return undefined;
      nextWaits = waits.toSpliced(index, 1);
      if (nextWaits.length === 0) state = "working";
      break;
    }
    case "Notification":
      // Claude Code's nudge a minute after a turn ends, the only event that
      // follows an interrupt.
      if (event.notificationType !== "idle_prompt") return undefined;
      state = "idle";
      nextWaits = [];
      break;
    case "Stop":
    case "StopFailure":
    case "Interrupt":
    // Keeps the binding: a host that unloads an idle session (T3 Code, Codex's
    // app server) ends it like an exit, and either can be resumed.
    case "SessionEnd":
      state = "idle";
      nextWaits = [];
      if (event.lastMessage !== "") {
        message = clipLine(event.lastMessage, AGENT_MESSAGE_MAX);
      }
      break;
    case "SubagentStop":
      return "unbind";
    default:
      return undefined;
  }
  if (state === "") return undefined;
  const newest = nextWaits.at(-1);
  const asks =
    state === "waiting" && newest !== undefined
      ? waitAsk(newest)
      : { tool: "", need: "" };
  if (
    state === session.state &&
    sameList(nextWaits, waits) &&
    title === (session.title ?? "") &&
    asks.tool === (session.tool ?? "") &&
    asks.need === (session.need ?? "") &&
    message === (session.message ?? "")
  ) {
    return undefined;
  }
  return agentSession({
    harness: session.harness,
    session: session.session,
    state,
    at: state === session.state ? session.at : now,
    waits: nextWaits,
    title,
    tool: asks.tool,
    need: asks.need,
    message,
  });
}

export function agentSession(fields: {
  readonly harness: string;
  readonly session: string;
  readonly state: AgentState;
  readonly at: number;
  readonly waits?: ReadonlyArray<string> | undefined;
  readonly title?: string | undefined;
  readonly tool?: string | undefined;
  readonly need?: string | undefined;
  readonly message?: string | undefined;
}): AgentSession {
  const { harness, session, state, at, waits, title, tool, need, message } =
    fields;
  return {
    harness,
    session,
    state,
    at,
    ...(waits !== undefined && waits.length > 0 ? { waits } : {}),
    ...(title ? { title } : {}),
    ...(tool ? { tool } : {}),
    ...(need ? { need } : {}),
    ...(message ? { message } : {}),
  };
}

export const shortSession = (session: string) => session.slice(0, 8);
