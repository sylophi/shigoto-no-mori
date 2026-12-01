// Read as text, not through `just --dump` or `make -p`, so listing spawns
// nothing and works with neither tool installed.

export type Runner = "just" | "make";

// `name` is "just build" or "make test", apart from a package.json script of
// the same name. `label` is the name in its file.
type RunnerScript = {
  readonly name: string;
  readonly command: string;
  readonly label: string;
  readonly runner: Runner;
};

// Matched against the listing rather than stat'ed, which on a
// case-insensitive disk would answer for the wrong spelling. Sorted so two
// spellings side by side always pick the same one.
export const findJustfile = (files: ReadonlyArray<string>) =>
  files.toSorted().find((name) => {
    const lower = name.toLowerCase();
    return lower === "justfile" || lower === ".justfile";
  });

export const findMakefile = (files: ReadonlyArray<string>) =>
  ["GNUmakefile", "makefile", "Makefile"].find((name) => files.includes(name));

export const findPackageJson = (files: ReadonlyArray<string>) =>
  files.includes("package.json") ? "package.json" : undefined;

const JUST_RECIPE_HEADER = /^@?([A-Za-z_][A-Za-z0-9_-]*)/;

const indented = (line: string) =>
  line.startsWith(" ") || line.startsWith("\t");

const lines = (raw: string) =>
  raw.split("\n").map((line) => line.replace(/\r+$/, ""));

// Leaves out private recipes as `just --list` does.
export function parseJustfile(raw: string): ReadonlyArray<RunnerScript> {
  const scripts: RunnerScript[] = [];
  const seen = new Set<string>();
  let isPrivate = false;
  const all = lines(raw);
  for (let i = 0; i < all.length; i++) {
    const line = all[i] as string;
    if (line.startsWith("[")) {
      isPrivate ||= hasPrivateAttribute(line);
      continue;
    }
    const match = JUST_RECIPE_HEADER.exec(line);
    const colon = unquotedColon(line);
    if (match === null || colon < 0 || line.startsWith(":=", colon)) {
      if (line.trim() !== "" && !line.startsWith("#")) isPrivate = false;
      continue;
    }
    const name = match[1] as string;
    const hidden = isPrivate || name.startsWith("_");
    isPrivate = false;

    const body: string[] = [];
    while (i + 1 < all.length) {
      const next = all[i + 1] as string;
      if (next !== "" && !indented(next)) break;
      i++;
      const step = next.trim().replace(/^[@-]+/, "");
      if (step !== "") body.push(step);
    }
    if (hidden || seen.has(name)) continue;
    seen.add(name);
    scripts.push({
      name: `just ${name}`,
      command: stepsOr(body, line.slice(colon + 1)),
      label: name,
      runner: "just",
    });
  }
  return scripts;
}

const hasPrivateAttribute = (line: string) =>
  line
    .trim()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(",")
    .some((attribute) => attribute.trim() === "private");

// So a parameter default like addr="localhost:8080" isn't taken for the
// recipe's colon.
function unquotedColon(line: string): number {
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ":") {
      return i;
    }
  }
  return -1;
}

// Only targets meant to be run by name: pattern, special and file targets
// (anything with a '.', '/' or a variable) are left out.
export function parseMakefile(raw: string): ReadonlyArray<RunnerScript> {
  const scripts: RunnerScript[] = [];
  const index = new Map<string, number>();
  const hasRecipe = new Set<string>();
  const all = lines(raw);
  const joined: string[] = [];
  for (let i = 0; i < all.length; i++) {
    let line = all[i] as string;
    while (line.endsWith("\\") && i + 1 < all.length) {
      i++;
      line = `${line.slice(0, -1).replace(/[ \t]+$/, "")} ${(all[i] as string).trim()}`;
    }
    joined.push(line);
  }

  let inDefine = false;
  for (let i = 0; i < joined.length; i++) {
    const line = joined[i] as string;
    const trimmed = line.trim();
    if (inDefine) {
      inDefine = trimmed !== "endef";
      continue;
    }
    const directive = trimmed.replace(/^export /, "").replace(/^override /, "");
    if (directive.startsWith("define ") || directive === "define") {
      inDefine = true;
      continue;
    }
    if (line === "" || "\t #$".includes(line[0] as string)) continue;
    const colon = line.indexOf(":");
    if (colon < 0 || line.slice(0, colon).includes("=")) continue;
    const rest = line.slice(colon + 1).replace(/^:/, "");
    if (rest.startsWith("=")) continue;
    const semicolon = rest.indexOf(";");
    const prereqs = semicolon < 0 ? rest : rest.slice(0, semicolon);
    const inline = semicolon < 0 ? "" : rest.slice(semicolon + 1);
    if (prereqs.includes("=")) continue;

    const body: string[] = [];
    const first = makeStep(inline);
    if (first !== "") body.push(first);
    while (i + 1 < joined.length) {
      const next = joined[i + 1] as string;
      if (
        next !== "" &&
        !next.startsWith("\t") &&
        !next.trim().startsWith("#")
      ) {
        break;
      }
      i++;
      if (next.startsWith("\t")) {
        const step = makeStep(next);
        if (step !== "") body.push(step);
      }
    }

    const command = stepsOr(body, prereqs);
    for (const target of line.slice(0, colon).trim().split(/\s+/)) {
      // A name that starts with '-' would reach make as an option.
      if (target === "" || target.startsWith("-") || /[.%/$()&]/.test(target)) {
        continue;
      }
      const at = index.get(target);
      if (at !== undefined) {
        if (body.length > 0 && !hasRecipe.has(target)) {
          scripts[at] = { ...(scripts[at] as RunnerScript), command };
          hasRecipe.add(target);
        }
        continue;
      }
      index.set(target, scripts.length);
      if (body.length > 0) hasRecipe.add(target);
      scripts.push({
        name: `make ${target}`,
        command,
        label: target,
        runner: "make",
      });
    }
  }
  return scripts;
}

function makeStep(line: string): string {
  const step = line.trim().replace(/^[@\-+ \t]+/, "");
  return step.startsWith("#") ? "" : step;
}

const stepsOr = (steps: ReadonlyArray<string>, fallback: string) =>
  steps.length > 0 ? steps.join("; ") : fallback.trim();
