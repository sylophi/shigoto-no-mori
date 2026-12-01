import { defaultStringifySearch } from "@tanstack/react-router";
import { fillRoutePath, WORKTREE_ROUTE_PATHS } from "@/lib/routePaths";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { notifyError } from "@/lib/toast";

// Desktop only: a browser tab is already one of as many as the user opens.
export function openWorktreeInNewWindow(
  api: WindowApi,
  target: WorktreeTarget,
): void {
  openWindow(api, fillRoutePath(WORKTREE_ROUTE_PATHS.detail, target));
}

export type TerminalsSearch = {
  readonly scripts?: readonly string[];
  readonly tab?: string;
};

export function openTerminalsInNewWindow(
  api: WindowApi,
  target: WorktreeTarget,
  tabs: TerminalsSearch,
): void {
  openWindow(
    api,
    fillRoutePath(WORKTREE_ROUTE_PATHS.terminals, target) +
      defaultStringifySearch(tabs),
  );
}

type WindowApi = Pick<RendererApi, "window" | "run">;

type WorktreeTarget = {
  readonly deviceId: string;
  readonly projectId: string;
  readonly worktreeId: string;
};

function openWindow(api: WindowApi, route: string): void {
  api
    .run(api.window.open({ route }))
    .catch((err: unknown) => notifyError("Couldn't open a new window", err));
}
