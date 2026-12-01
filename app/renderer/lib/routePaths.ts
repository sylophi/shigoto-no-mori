import {
  TERMINALS_WINDOW_PATH,
  WORKTREE_PAGE_PATH,
} from "@shigomori/contracts/worktreePage";

// Shared by places that must agree byte for byte. The literal types are
// load-bearing: createRoute and navigate infer params from them, so these
// must never widen to string.
export const WORKTREE_ROUTE_PATHS = {
  detail: WORKTREE_PAGE_PATH,
  diff: "/devices/$deviceId/projects/$projectId/worktrees/$worktreeId/diff",
  prDiff:
    "/devices/$deviceId/projects/$projectId/worktrees/$worktreeId/pr-diff",
  branchDiff:
    "/devices/$deviceId/projects/$projectId/worktrees/$worktreeId/branch-diff",
  stashes:
    "/devices/$deviceId/projects/$projectId/worktrees/$worktreeId/stashes",
  stash:
    "/devices/$deviceId/projects/$projectId/worktrees/$worktreeId/stashes/$hash",
  commit:
    "/devices/$deviceId/projects/$projectId/worktrees/$worktreeId/commits/$hash",
  files: "/devices/$deviceId/projects/$projectId/worktrees/$worktreeId/files",
  terminals: TERMINALS_WINDOW_PATH,
} as const;

// The detail page's id is what useMatch reads the layout by.
export const WORKTREE_PAGES_ID = "worktree-pages";
export const WORKTREE_DETAIL_ROUTE_ID =
  `/${WORKTREE_PAGES_ID}${WORKTREE_ROUTE_PATHS.detail}` as const;

export const PROJECT_ROUTE_PATHS = {
  new: "/devices/$deviceId/projects/$projectId/new",
  configure: "/devices/$deviceId/projects/$projectId/configure",
  branches: "/devices/$deviceId/projects/$projectId/branches",
  convertExternal: "/devices/$deviceId/projects/$projectId/convert-external",
  worktreeLocation:
    "/devices/$deviceId/projects/$projectId/configure/worktree-location",
} as const;

export const MIGRATION_PATH = "/migration";

export function fillRoutePath(
  template: string,
  params: Record<string, string>,
): string {
  return template.replace(/\$([A-Za-z]+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`route param ${name} missing`);
    return value;
  });
}

// A dialog of the worktree page asked for from off it, in the route's
// search.
export const WORKTREE_DIALOGS = ["mirror", "transplant", "mirroring"] as const;
export type WorktreeDialog = (typeof WORKTREE_DIALOGS)[number];
