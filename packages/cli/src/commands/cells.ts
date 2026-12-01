import type * as Worktrees from "@shigomori/engine/Worktrees";
import type { Styles } from "../output.ts";

export const truncate = (text: string, max: number) => {
  const chars = [...text];
  return max < 2 || chars.length <= max
    ? text
    : `${chars.slice(0, max - 1).join("")}…`;
};

export const divergenceCell = (
  paint: Styles,
  ahead: number,
  behind: number,
  even: string,
) =>
  ahead === 0 && behind === 0
    ? paint.green(even)
    : [
        ahead > 0 ? paint.cyan(`↑${ahead}`) : "",
        behind > 0 ? paint.yellow(`↓${behind}`) : "",
      ]
        .filter((part) => part !== "")
        .join(" ");

// Primary before external, and never both.
export const flagNames = (
  row: Pick<
    Worktrees.IdentityRow,
    "isPrimary" | "isExternal" | "shelved" | "autoPull" | "agentWorking"
  >,
) =>
  [
    row.isPrimary ? "primary" : row.isExternal ? "external" : "",
    row.shelved ? "shelved" : "",
    row.autoPull ? "auto-pull" : "",
    row.agentWorking ? "agent working" : "",
  ].filter((flag) => flag !== "");

export const titleCell = (title: string | undefined) =>
  truncate(title ?? "", 50);

export const syncCell = (paint: Styles, row: Worktrees.WorktreeRow) =>
  row.detached
    ? paint.yellow("detached")
    : row.hasUpstream
      ? divergenceCell(paint, row.ahead, row.behind, "synced")
      : paint.dim("local");

export const changesCell = (paint: Styles, row: Worktrees.WorktreeRow) =>
  row.changedCount === null
    ? paint.yellow("couldn't read")
    : row.changedCount > 0
      ? paint.yellow(`${row.changedCount} changed`)
      : paint.dim("clean");

export const flagsCell = (
  paint: Styles,
  row: Parameters<typeof flagNames>[0],
) => paint.dim(flagNames(row).join(", "));
