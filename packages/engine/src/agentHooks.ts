// An entry is ours by its command (this binary's name running `agents event
// --harness <id>`), so a dev build (smd) and the installed sm keep their own.
import { knownHarness } from "@shigomori/contracts/harnesses";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import * as Predicate from "effect/Predicate";
import { canonicalJson, members, skipSpace, valueEnd } from "./json.ts";
import { shellQuote } from "@shigomori/contracts/lifecycleScripts";
import { tildify } from "@shigomori/contracts/projectPaths";
import { errorMessageOf } from "@shigomori/contracts/errors";

export type HookSpec = {
  readonly event: string;
  readonly matcher?: string;
  readonly async?: boolean;
};

export type Harness = {
  readonly id: string;
  readonly label: string;
  readonly sessionEnv: string;
  // Codex subagent events carry the subagent's agent_id. A Claude Code
  // subagent works within its parent's session.
  readonly subagentIds: boolean;
  readonly resume: string;
  // The dir existing is what "detected" means.
  readonly dirEnv: string;
  readonly dirName: string;
  readonly file: string;
  readonly trust: boolean;
  // The file holds only hooks, so one left empty is deleted.
  readonly ownsFile: boolean;
  readonly hooks: ReadonlyArray<HookSpec>;
};

export const HARNESSES: ReadonlyArray<Harness> = [
  {
    ...knownHarness("claude"),
    sessionEnv: "CLAUDE_CODE_SESSION_ID",
    subagentIds: false,
    resume: "claude --resume",
    dirEnv: "CLAUDE_CONFIG_DIR",
    dirName: ".claude",
    file: "settings.json",
    trust: false,
    ownsFile: false,
    hooks: [
      { event: "UserPromptSubmit" },
      { event: "PermissionRequest" },
      { event: "PostToolUse", async: true },
      { event: "PostToolUseFailure", async: true },
      { event: "Notification", matcher: "idle_prompt" },
      { event: "Stop" },
      { event: "StopFailure" },
      { event: "SessionEnd" },
    ],
  },
  {
    ...knownHarness("codex"),
    sessionEnv: "CODEX_THREAD_ID",
    subagentIds: true,
    resume: "codex resume",
    dirEnv: "CODEX_HOME",
    dirName: ".codex",
    file: "hooks.json",
    trust: true,
    ownsFile: true,
    hooks: [
      { event: "UserPromptSubmit" },
      { event: "PermissionRequest" },
      { event: "PostToolUse", async: true },
      { event: "Stop" },
      { event: "Interrupt" },
      { event: "SubagentStop" },
      { event: "SessionEnd" },
    ],
  },
];

export const harnessById = (id: string) =>
  HARNESSES.find((harness) => harness.id === id);

// Codex caps SessionEnd and Interrupt hooks at 3 seconds.
const HOOK_TIMEOUT = 3;

// `|| true`: a hook's exit code instructs its harness (2 blocks the prompt),
// and sm failing to start must never be one.
export const hookCommand = (harness: Harness, binary: string, home: string) =>
  `${binaryWord(binary, home)} agents event --harness ${harness.id} || true`;

// $HOME so a hooks file synced between machines runs each one's own binary.
const binaryWord = (binary: string, home: string) => {
  const tilded = tildify(binary, home);
  return tilded.startsWith("~/")
    ? `"$HOME${tilded.slice(1).replace(/["$`\\]/g, "\\$&")}"`
    : shellQuote(binary);
};

export function isOurCommand(
  harness: Harness,
  binaryName: string,
  command: string,
): boolean {
  let bin = command;
  let rest = "";
  const quote = command[0];
  if (quote === "'" || quote === '"') {
    const end = command.indexOf(quote, 1);
    if (end >= 0) {
      bin = command.slice(1, end);
      rest = command.slice(end + 1);
    }
  } else {
    const space = command.indexOf(" ");
    if (space >= 0) {
      bin = command.slice(0, space);
      rest = command.slice(space);
    }
  }
  rest = rest.trim().replace(/ \|\| true$/, "");
  // On Windows the binary is sm.exe.
  return (
    basename(bin, ".exe") === binaryName &&
    rest === `agents event --harness ${harness.id}`
  );
}

// Keys in the order Go's encoder sorts them.
const hookHandler = (spec: HookSpec, command: string) =>
  spec.async === true
    ? { async: true, command, timeout: HOOK_TIMEOUT, type: "command" }
    : { command, timeout: HOOK_TIMEOUT, type: "command" };

type JsonObject = Array<[key: string, raw: string]>;

function parseObject(raw: string | undefined): JsonObject {
  if (raw === undefined || raw.trim() === "") return [];
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("not a JSON object");
  }
  const entries: JsonObject = [];
  for (const [key, text] of members(raw.trim())) set(entries, key, text);
  return entries;
}

const splitArray = (raw: string) => members(raw.trim()).map(([, text]) => text);

const get = (object: JsonObject, key: string) =>
  object.find(([name]) => name === key)?.[1];

function set(object: JsonObject, key: string, raw: string) {
  const entry = object.find(([name]) => name === key);
  if (entry === undefined) object.push([key, raw]);
  else entry[1] = raw;
}

function del(object: JsonObject, key: string) {
  const index = object.findIndex(([name]) => name === key);
  if (index >= 0) object.splice(index, 1);
}

const stringify = (object: JsonObject) =>
  `{${object.map(([key, raw]) => `${JSON.stringify(key)}:${raw}`).join(",")}}`;

// Re-spaced as Go's json.Indent writes it with two spaces.
function indent(raw: string): string {
  let out = "";
  let level = 0;
  const newline = () => `\n${"  ".repeat(level)}`;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] ?? "";
    if (c === '"') {
      const end = valueEnd(raw, i);
      out += raw.slice(i, end);
      i = end - 1;
    } else if (/\s/.test(c)) {
      continue;
    } else if (c === "{" || c === "[") {
      const next = raw[skipSpace(raw, i + 1)];
      if (next === "}" || next === "]") {
        out += c + next;
        i = skipSpace(raw, i + 1);
        continue;
      }
      level++;
      out += c + newline();
    } else if (c === "}" || c === "]") {
      level--;
      out += newline() + c;
    } else if (c === ",") {
      out += `,${newline()}`;
    } else if (c === ":") {
      out += ": ";
    } else {
      out += c;
    }
  }
  return out;
}

export class MalformedHooksFile extends Error {
  readonly path: string;
  readonly problem: string;

  constructor(path: string, problem: string) {
    super(`${path} ${problem}. Fix it, then retry.`);
    this.path = path;
    this.problem = problem;
  }
}

export type HooksDoc = {
  readonly top: JsonObject;
  readonly hooks: JsonObject;
};

export function readHooksDoc(path: string, raw: string): HooksDoc {
  let top: JsonObject;
  try {
    top = parseObject(raw);
  } catch (error) {
    throw new MalformedHooksFile(
      path,
      `isn't a JSON object (${errorMessageOf(error)})`,
    );
  }
  let hooks: JsonObject;
  try {
    hooks = parseObject(get(top, "hooks"));
  } catch (error) {
    throw new MalformedHooksFile(
      path,
      `holds a malformed "hooks" value (${errorMessageOf(error)})`,
    );
  }
  // Anything but a list would be lost when an install rewrites the event.
  for (const [event, value] of hooks) {
    if (!Array.isArray(JSON.parse(value))) {
      throw new MalformedHooksFile(
        path,
        `holds a malformed ${JSON.stringify(event)} hook list (not a list)`,
      );
    }
  }
  return { top, hooks };
}

const groupsOf = (doc: HooksDoc, event: string) => {
  const raw = get(doc.hooks, event);
  return raw === undefined ? [] : splitArray(raw);
};

const handlersOf = (group: unknown): ReadonlyArray<unknown> | undefined =>
  Predicate.hasProperty(group, "hooks") && Array.isArray(group.hooks)
    ? group.hooks
    : undefined;

const commandOf = (handler: unknown) =>
  Predicate.hasProperty(handler, "command") &&
  typeof handler.command === "string"
    ? handler.command
    : "";

export function removeOurs(
  doc: HooksDoc,
  ours: (command: string) => boolean,
): boolean {
  let removed = false;
  for (const event of doc.hooks.map(([name]) => name)) {
    const kept: Array<string> = [];
    let changed = false;
    for (const raw of groupsOf(doc, event)) {
      const parsed: unknown = JSON.parse(raw);
      const handlersRaw =
        handlersOf(parsed) === undefined
          ? undefined
          : get(parseObject(raw), "hooks");
      if (handlersRaw === undefined) {
        kept.push(raw);
        continue;
      }
      const handlers = splitArray(handlersRaw);
      const keptHandlers = handlers.filter(
        (handler) => !ours(commandOf(JSON.parse(handler))),
      );
      if (keptHandlers.length === handlers.length) {
        kept.push(raw);
        continue;
      }
      changed = true;
      if (keptHandlers.length > 0) {
        const group = parseObject(raw);
        set(group, "hooks", `[${keptHandlers.join(",")}]`);
        kept.push(stringify(group));
      }
    }
    removed ||= changed;
    if (!changed) continue;
    if (kept.length === 0) del(doc.hooks, event);
    else set(doc.hooks, event, `[${kept.join(",")}]`);
  }
  return removed;
}

export function addOurs(
  doc: HooksDoc,
  harness: Harness,
  command: string,
): void {
  for (const spec of harness.hooks) {
    const group = JSON.stringify({
      ...(spec.matcher === undefined ? {} : { matcher: spec.matcher }),
      hooks: [hookHandler(spec, command)],
    });
    set(
      doc.hooks,
      spec.event,
      `[${[...groupsOf(doc, spec.event), group].join(",")}]`,
    );
  }
}

export function hooksDocText(doc: HooksDoc): {
  readonly text: string;
  readonly empty: boolean;
} {
  if (doc.hooks.length === 0) del(doc.top, "hooks");
  else set(doc.top, "hooks", stringify(doc.hooks));
  return {
    text: `${indent(stringify(doc.top))}\n`,
    empty: doc.top.length === 0,
  };
}

export function ourEntries(
  doc: HooksDoc,
  harness: Harness,
  command: string,
  ours: (command: string) => boolean,
): { readonly exact: ReadonlyMap<string, number>; readonly total: number } {
  const exact = new Map<string, number>();
  let total = 0;
  for (const [event] of doc.hooks) {
    const spec = harness.hooks.find((wanted) => wanted.event === event);
    groupsOf(doc, event).forEach((raw, index) => {
      const group: unknown = JSON.parse(raw);
      const handlers = handlersOf(group) ?? [];
      const matcher = Predicate.hasProperty(group, "matcher")
        ? group.matcher
        : undefined;
      for (const handler of handlers) {
        if (!ours(commandOf(handler))) continue;
        total++;
        if (
          spec === undefined ||
          handlers.length !== 1 ||
          (matcher ?? "") !== (spec.matcher ?? "")
        ) {
          continue;
        }
        if (
          canonicalJson(handler) === canonicalJson(hookHandler(spec, command))
        ) {
          exact.set(event, index);
        }
      }
    });
  }
  return { exact, total };
}

export function snakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter, index: number) =>
    index > 0 ? `_${letter.toLowerCase()}` : letter.toLowerCase(),
  );
}

// Codex's trust hash (codex-rs hook_hash over version_for_toml): sha256 of
// the normalized entry as compact sorted-key JSON.
export function codexHookHash(spec: HookSpec, command: string): string {
  const handler = { ...hookHandler(spec, command), async: spec.async === true };
  const identity = {
    event_name: snakeCase(spec.event),
    hooks: [handler],
    ...(spec.matcher === undefined ? {} : { matcher: spec.matcher }),
  };
  return `sha256:${createHash("sha256").update(canonicalJson(identity)).digest("hex")}`;
}

const TOML_TABLE = /^\s*\[\s*hooks\.state\."((?:[^"\\]|\\.)*)"\s*\]\s*$/;
const TOML_TRUSTED = /^\s*trusted_hash\s*=\s*"([^"]*)"/;

// Keyed "<hooks file>:<event>:<group>:<handler>". Only the table form Codex
// writes is read.
export function codexTrustedHashes(toml: string): ReadonlyMap<string, string> {
  const hashes = new Map<string, string>();
  let table = "";
  for (const line of toml.split("\n")) {
    const header = TOML_TABLE.exec(line);
    if (header !== null) {
      table = (header[1] ?? "").replaceAll("\\\\", "\\");
      continue;
    }
    if (line.trim().startsWith("[")) {
      table = "";
      continue;
    }
    const trusted = TOML_TRUSTED.exec(line);
    if (trusted !== null && table !== "") hashes.set(table, trusted[1] ?? "");
  }
  return hashes;
}
