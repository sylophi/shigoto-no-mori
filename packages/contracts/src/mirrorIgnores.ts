export const MIRROR_IGNORES_LIMIT = 512;

// Each costs two patterns of the cap, and the gitignore rules need the rest: a
// rule squeezed out is an ignored file that crosses.
export const BRING_PATHS_LIMIT = 64;

// Unescaped, `app/[id]` matches a folder named `i` or `d`, and a lone `[` fails
// the whole session.
const GLOB_SYNTAX = /[\\*?[\]{}]/g;

export function anchorIgnoredPath(path: string): string {
  return `/${path.replace(/\/+$/, "").replace(GLOB_SYNTAX, "\\$&")}`;
}
export function unanchorIgnoredPath(pattern: string): string {
  return pattern.replace(/^\//, "").replace(/\\(.)/g, "$1");
}

// Rules can end in lines shaped just like a brought pair, so the boundary is a
// path inside .git, which the engine never scans.
const BRING_MARKER = "/.git/shigomori-brought";

export function bringRulesRoom(broughtCount: number): number {
  return (
    MIRROR_IGNORES_LIMIT - 1 - 2 * Math.min(broughtCount, BRING_PATHS_LIMIT)
  );
}

// `!/path/**` too, since a rule like *.log would otherwise still catch a file
// inside. Last, because the last match wins.
export function bringIgnores(
  rules: readonly string[],
  brought: readonly string[],
): string[] {
  const pairs = brought
    .slice(0, BRING_PATHS_LIMIT)
    .map(anchorIgnoredPath)
    .flatMap((anchored) => [`!${anchored}`, `!${anchored}/**`]);
  return [
    ...rules.slice(0, bringRulesRoom(brought.length)),
    BRING_MARKER,
    ...pairs,
  ];
}

// Each path's folders are let in first, since the engine never walks into an
// ignored folder. A path that doesn't fit the cap stays behind.
export function onlyIgnores(paths: readonly string[]): string[] {
  const rules = ["*"];
  const seen = new Set(rules);
  for (const path of paths) {
    const parts = path.replace(/\/+$/, "").split("/");
    const anchored = anchorIgnoredPath(parts.join("/"));
    const lines = [
      ...parts
        .slice(0, -1)
        .map(
          (_, at) => `!${anchorIgnoredPath(parts.slice(0, at + 1).join("/"))}`,
        ),
      `!${anchored}`,
      `!${anchored}/**`,
    ].filter((line) => !seen.has(line));
    if (rules.length + lines.length > MIRROR_IGNORES_LIMIT) break;
    for (const line of lines) {
      seen.add(line);
      rules.push(line);
    }
  }
  return rules;
}

export function broughtPaths(ignores: readonly string[]): string[] {
  const marker = ignores.lastIndexOf(BRING_MARKER);
  if (marker === -1) return [];
  return ignores
    .slice(marker + 1)
    .filter((_, at) => at % 2 === 0)
    .map((entry) => unanchorIgnoredPath(entry.slice(1)));
}
