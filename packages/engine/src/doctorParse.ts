import { shellQuote } from "@shigomori/contracts/lifecycleScripts";

export const fields = (text: string) =>
  text.split(/\s+/).filter((word) => word !== "");

// An optional sign and digits, nothing else.
export const atoi = (text: string): number | undefined =>
  /^[+-]?\d+$/.test(text) ? Number(text) : undefined;

const trimChars = (text: string, chars: string) => {
  let start = 0;
  let end = text.length;
  while (start < end && chars.includes(text.charAt(start))) start++;
  while (end > start && chars.includes(text.charAt(end - 1))) end--;
  return text.slice(start, end);
};

// check-attr --source (a clone checkout reads the new commit's
// attributes with it) landed in git 2.40, which makes it the floor.
const GIT_FLOOR = { major: 2, minor: 40 } as const;

export const belowGitFloor = (major: number, minor: number) =>
  major < GIT_FLOOR.major ||
  (major === GIT_FLOOR.major && minor < GIT_FLOOR.minor);

// An unparseable minor reads as 0, the conservative answer for a floor.
export const parseGitVersion = (raw: string) => {
  const [first] = fields(raw);
  if (first === undefined) return undefined;
  const [majorText = "", minorText] = first.split(".");
  const major = atoi(majorText);
  if (major === undefined) return undefined;
  return { major, minor: atoi(minorText ?? "") ?? 0 };
};

// `port-pool list` prints "  <port> -> <dir> (<date>)" per allocation.
// An unrecognized line is skipped, so a change in its output degrades
// to "no allocations found" instead of a wrong diagnosis.
export const parsePortPoolDirs = (stdout: string) =>
  stdout.split("\n").flatMap((line) => {
    const arrow = line.indexOf(" -> ");
    if (arrow < 0) return [];
    let dir = line.slice(arrow + " -> ".length).trim();
    const date = dir.lastIndexOf(" (");
    if (date > 0) dir = dir.slice(0, date);
    return dir.startsWith("/") ? [dir] : [];
  });

// An explicit ./ or a relative path with a slash and no shell syntax.
export const scriptFileTokens = (command: string) =>
  fields(command).flatMap((word) => {
    const token = trimChars(word, `"'`);
    if (token === "" || token.startsWith("-")) return [];
    if (/[$*?`~|&;<>()]/.test(token) || token.includes("://")) return [];
    const relative = token.startsWith("./") ? token.slice(2) : token;
    if (!relative.includes("/") || relative.startsWith("/")) return [];
    return [{ token, relative }];
  });

const SHELL_BUILTINS = new Set([
  "cd",
  "exec",
  "command",
  "eval",
  "source",
  ".",
  "export",
  "set",
  "if",
  "for",
  "while",
  "case",
  "test",
  "[",
  "echo",
  "printf",
  "true",
  "false",
  "exit",
  "time",
  "nohup",
  "!",
]);

// Empty whenever a shell would interpret the first word first, so a false
// alarm is never raised.
export const launcherProgram = (
  command: string,
  expandHome: (path: string) => string,
) => {
  let [first] = fields(command);
  if (first === undefined) return "";
  const unquoted = trimChars(first, `"'`);
  if (unquoted !== first) {
    if (first.length < 2 || first.charAt(0) !== first.at(-1)) return "";
    first = unquoted;
  }
  first = expandHome(first);
  if (first === "" || SHELL_BUILTINS.has(first)) return "";
  if (/[$`=(){}|&;<>*?\\]/.test(first)) return "";
  // Relative to the worktree it runs in.
  if (first.includes("/") && !first.startsWith("/")) return "";
  return first;
};

export const shellWord = (text: string) =>
  /[ \t'"$`\\]/.test(text) ? shellQuote(text) : text;

export const formatSize = (bytes: number) => {
  if (bytes >= 2 ** 30) return `${(bytes / 2 ** 30).toFixed(1)} GB`;
  if (bytes >= 2 ** 20) return `${Math.floor(bytes / 2 ** 20)} MB`;
  if (bytes >= 2 ** 10) return `${Math.floor(bytes / 2 ** 10)} KB`;
  return `${bytes} bytes`;
};
