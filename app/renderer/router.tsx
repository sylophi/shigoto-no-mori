import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  type RouterHistory,
  useRouter,
} from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { ErrorFallbackView } from "@shigomori/ui/views/ErrorFallbackView.tsx";
import { EmptyState } from "@/components/EmptyState";
import { ForestPage } from "@/components/ForestPage";
import { MigrationPage } from "@/components/migration/MigrationPage";
import { NotFoundPage } from "@/components/NotFoundPage";
import { Settings } from "@/components/settings/Settings";
import { SettingsPages } from "@/components/settings/SettingsSidebarNav";
import { DevicesPage } from "@/components/remote/DevicesPage";
import type { TerminalsSearch } from "@/lib/newWindow";
import { withDeviceScope } from "@/components/remote/RemoteScope";
import { WorktreeDetail } from "@/components/worktreeDetail/WorktreeDetail";
import { WorktreePages } from "@/components/worktreeDetail/WorktreePages";
import { isPhoneLayout } from "@/hooks/ui/useViewport";
import {
  MIGRATION_PATH,
  PROJECT_ROUTE_PATHS,
  WORKTREE_DIALOGS,
  WORKTREE_PAGES_ID,
  WORKTREE_ROUTE_PATHS,
  type WorktreeDialog,
} from "@/lib/routePaths";

interface WindowContext {
  root: HTMLElement;
  hasLocalHost: boolean;
}

const rootRoute = createRootRouteWithContext<WindowContext>()({
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: ({ context }) => {
    if (!context.hasLocalHost) {
      throw redirect({
        to: isPhoneLayout(context.root, context.hasLocalHost)
          ? "/forest/$view"
          : "/account",
        params: { view: "inbox" },
        replace: true,
      });
    }
  },
  component: EmptyState,
});

const migrationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: MIGRATION_PATH,
  component: MigrationPage,
});

// Single parameterized route so switching forest tabs keeps the page mounted
// and avoids re-listing peers.
const forestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forest/$view",
  component: ForestPage,
});

const settingsPagesRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "settings-pages",
  component: SettingsPages,
});

const settingsRoute = createRoute({
  getParentRoute: () => settingsPagesRoute,
  path: "/settings",
  component: Settings,
});

const tidyRoute = createRoute({
  getParentRoute: () => settingsPagesRoute,
  path: "/tidy",
  component: lazyRouteComponent(
    () => import("@/components/tidy/TidyForest"),
    "TidyForest",
  ),
});

const liveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/live",
  component: lazyRouteComponent(
    () => import("@/components/live/LivePage"),
    "LivePage",
  ),
});

const devicesRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/devices",
  beforeLoad: ({ location }) => {
    throw redirect({
      to: "/account",
      search: location.search,
      hash: location.hash,
      replace: true,
    });
  },
});

const WorktreeDiff = lazyRouteComponent(
  () => import("@/components/diff/WorktreeDiff"),
  "WorktreeDiff",
);
const PullRequestDiff = lazyRouteComponent(
  () => import("@/components/diff/PullRequestDiff"),
  "PullRequestDiff",
);
const CommitDiff = lazyRouteComponent(
  () => import("@/components/diff/CommitDiff"),
  "CommitDiff",
);
const BranchDiff = lazyRouteComponent(
  () => import("@/components/diff/BranchDiff"),
  "BranchDiff",
);
const StashDiff = lazyRouteComponent(
  () => import("@/components/diff/StashDiff"),
  "StashDiff",
);

const WorktreeFiles = lazyRouteComponent(
  () => import("@/components/files/WorktreeFiles"),
  "WorktreeFiles",
);

function validateFilesSearch(search: Record<string, unknown>): {
  path?: string;
} {
  const path = search["path"];
  return typeof path === "string" && path.length > 0 ? { path } : {};
}

function validateDiffSearch(search: Record<string, unknown>): { amend?: true } {
  return search["amend"] === true ? { amend: true } : {};
}

function validateListSearch(search: Record<string, unknown>): { list?: true } {
  return search["list"] === true ? { list: true } : {};
}

function validateBranchDiffSearch(search: Record<string, unknown>): {
  base?: string;
  list?: true;
} {
  const base = search["base"];
  return {
    ...(typeof base === "string" && base.length > 0 ? { base } : {}),
    ...validateListSearch(search),
  };
}

function validateDetailSearch(search: Record<string, unknown>): {
  dialog?: WorktreeDialog;
} {
  const dialog = WORKTREE_DIALOGS.find((d) => d === search["dialog"]);
  return dialog === undefined ? {} : { dialog };
}

const worktreePagesRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: WORKTREE_PAGES_ID,
  component: withDeviceScope(WorktreePages),
});

// remountDeps keys routes by params so switching worktrees drops prior entity
// state.
const worktreeRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.detail,
  component: WorktreeDetail,
  validateSearch: validateDetailSearch,
  remountDeps: ({ params }) => params,
});

const worktreeDiffRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.diff,
  component: WorktreeDiff,
  validateSearch: validateDiffSearch,
  remountDeps: ({ params }) => params,
});

const pullRequestDiffRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.prDiff,
  component: PullRequestDiff,
});

const branchDiffRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.branchDiff,
  component: BranchDiff,
  validateSearch: validateBranchDiffSearch,
});

const stashesRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.stashes,
  component: StashDiff,
});

const stashDiffRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.stash,
  component: StashDiff,
  validateSearch: validateListSearch,
});

const commitDiffRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.commit,
  component: CommitDiff,
  validateSearch: validateListSearch,
});

const worktreeFilesRoute = createRoute({
  getParentRoute: () => worktreePagesRoute,
  path: WORKTREE_ROUTE_PATHS.files,
  component: WorktreeFiles,
  validateSearch: validateFilesSearch,
  remountDeps: ({ params }) => params,
});

function validateTerminalsSearch(
  search: Record<string, unknown>,
): TerminalsSearch {
  const { scripts, tab } = search;
  return {
    ...(Array.isArray(scripts) &&
      scripts.every((param) => typeof param === "string") && { scripts }),
    ...(typeof tab === "string" && { tab }),
  };
}

const terminalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: WORKTREE_ROUTE_PATHS.terminals,
  component: withDeviceScope(
    lazyRouteComponent(
      () => import("@/components/terminal/TerminalsWindow"),
      "TerminalsWindow",
    ),
  ),
  validateSearch: validateTerminalsSearch,
});

function projectRoute(
  page: keyof typeof PROJECT_ROUTE_PATHS,
  component: ReturnType<typeof lazyRouteComponent>,
) {
  return createRoute({
    getParentRoute: () => rootRoute,
    path: PROJECT_ROUTE_PATHS[page],
    component: withDeviceScope(component),
    remountDeps: ({ params }) => params,
  });
}

const projectRoutes = [
  projectRoute(
    "new",
    lazyRouteComponent(
      () => import("@/components/newWorktree/NewWorktree"),
      "NewWorktree",
    ),
  ),
  projectRoute(
    "configure",
    lazyRouteComponent(
      () => import("@/components/configure/ConfigureProject"),
      "ConfigureProject",
    ),
  ),
  projectRoute(
    "branches",
    lazyRouteComponent(
      () => import("@/components/manageBranches/ManageBranches"),
      "ManageBranches",
    ),
  ),
  projectRoute(
    "convertExternal",
    lazyRouteComponent(
      () => import("@/components/convertExternal/ConvertExternalWorktrees"),
      "ConvertExternalWorktrees",
    ),
  ),
  projectRoute(
    "worktreeLocation",
    lazyRouteComponent(
      () => import("@/components/worktreeLocation/WorktreeLocation"),
      "WorktreeLocation",
    ),
  ),
];

function buildRouteTree(hasLocalHost: boolean) {
  const accountRoute = createRoute({
    getParentRoute: () => (hasLocalHost ? settingsPagesRoute : rootRoute),
    path: "/account",
    component: DevicesPage,
  });
  return rootRoute.addChildren([
    indexRoute,
    migrationRoute,
    forestRoute,
    liveRoute,
    ...(hasLocalHost
      ? [
          settingsPagesRoute.addChildren([
            settingsRoute,
            tidyRoute,
            accountRoute,
          ]),
        ]
      : [
          settingsPagesRoute.addChildren([settingsRoute, tidyRoute]),
          accountRoute,
        ]),
    devicesRedirectRoute,
    worktreePagesRoute.addChildren([
      worktreeRoute,
      worktreeDiffRoute,
      pullRequestDiffRoute,
      branchDiffRoute,
      stashesRoute,
      stashDiffRoute,
      commitDiffRoute,
      worktreeFilesRoute,
    ]),
    terminalsRoute,
    ...projectRoutes,
  ]);
}

const routeTrees = new Map<boolean, ReturnType<typeof buildRouteTree>>();

function routeTreeFor(hasLocalHost: boolean) {
  let tree = routeTrees.get(hasLocalHost);
  if (tree === undefined) {
    tree = buildRouteTree(hasLocalHost);
    routeTrees.set(hasLocalHost, tree);
  }
  return tree;
}

function RouteErrorFallback({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  const router = useRouter();
  const retry = () => {
    reset();
    void router.invalidate();
  };
  return (
    <ErrorFallbackView
      error={error}
      scope="view"
      action={{ label: "Try again", onClick: retry }}
    />
  );
}

export function createAppRouter(
  history: RouterHistory,
  root: HTMLElement,
  hasLocalHost: boolean,
) {
  return createRouter({
    routeTree: routeTreeFor(hasLocalHost),
    history,
    context: { root, hasLocalHost },
    defaultPreload: false,
    defaultErrorComponent: RouteErrorFallback,
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}
