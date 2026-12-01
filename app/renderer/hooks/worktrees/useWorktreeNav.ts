import { useEffect, useEffectEvent } from "react";
import {
  useMatchRoute,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { inboxTopRow } from "@/components/sidebar/inbox/inboxOrder";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { WORKTREE_ROUTE_PATHS, type WorktreeDialog } from "@/lib/routePaths";
import { paramToSlot, slotToParam, type ScriptSlot } from "@/store/scriptSlot";
import { openScriptTab, openTerminalTab } from "@/store/terminalDrawer";
import { rememberedFile } from "@/store/lastFiles";
import { terminalsAtom } from "@/hooks/terminals/useTerminals";
import { useRegistry, whenViewShows } from "@/lib/runtime/viewHooks";

// Non-strict because callers share these params across multiple worktree
// routes.
export function useScopedWorktreeParams() {
  return useParams({ strict: false }) as {
    projectId: string;
    worktreeId: string;
    hash: string;
  };
}

type WorktreePage = keyof typeof WORKTREE_ROUTE_PATHS | "script";

interface WorktreePageParams {
  projectId: string;
  worktreeId: string;
  hash?: string;
  scriptKey?: string;
}

export function useWorktreeNav() {
  const navigate = useNavigate();
  const matchRoute = useMatchRoute();
  const { deviceId } = useHostScope();
  const registry = useRegistry();

  // Cast needed because TanStack Router cannot type-check a union of route
  // paths.
  const goOn = (
    on: string,
    page: WorktreePage,
    params: WorktreePageParams,
    replace = false,
    search?: Record<string, unknown>,
  ) => {
    if (page === "script") {
      const slot = paramToSlot(params.scriptKey ?? "");
      if (slot !== null) {
        openScriptTab(
          {
            deviceId: on,
            projectId: params.projectId,
            worktreeId: params.worktreeId,
          },
          slot,
        );
      }
      goOn(on, "detail", {
        projectId: params.projectId,
        worktreeId: params.worktreeId,
      });
      return;
    }
    if (page === "files" && search?.["path"] === undefined) {
      const last = rememberedFile({
        deviceId: on,
        projectId: params.projectId,
        worktreeId: params.worktreeId,
      });
      if (last !== null) search = { ...search, path: last };
    }
    void navigate({
      to: WORKTREE_ROUTE_PATHS[page],
      params: { ...params, deviceId: on },
      ...(search === undefined ? {} : { search }),
      replace,
    } as never);
  };
  const go = (
    page: WorktreePage,
    params: WorktreePageParams,
    replace = false,
    search?: Record<string, unknown>,
  ) => goOn(deviceId, page, params, replace, search);

  return {
    toWorktree(projectId: string, worktreeId: string, replace = false) {
      go("detail", { projectId, worktreeId }, replace, {});
    },

    toWorktreeDialog(
      projectId: string,
      worktreeId: string,
      dialog: WorktreeDialog,
    ) {
      const onScreen =
        matchRoute({
          to: WORKTREE_ROUTE_PATHS.detail,
          params: { deviceId, projectId, worktreeId },
        } as never) !== false;
      go("detail", { projectId, worktreeId }, onScreen, { dialog });
    },

    toDiff(
      projectId: string,
      worktreeId: string,
      opts: { amend?: boolean; replace?: boolean } = {},
    ) {
      go(
        "diff",
        { projectId, worktreeId },
        opts.replace ?? false,
        opts.amend ? { amend: true } : {},
      );
    },

    toStashes(projectId: string, worktreeId: string, replace = false) {
      go("stashes", { projectId, worktreeId }, replace);
    },

    toStash(
      projectId: string,
      worktreeId: string,
      hash: string,
      replace = false,
    ) {
      go("stash", { projectId, worktreeId, hash }, replace);
    },

    toStashList(projectId: string, worktreeId: string, hash: string) {
      go("stash", { projectId, worktreeId, hash }, true, { list: true });
    },

    toCommit(
      projectId: string,
      worktreeId: string,
      hash: string,
      replace = false,
    ) {
      go("commit", { projectId, worktreeId, hash }, replace);
    },

    toCommitList(
      projectId: string,
      worktreeId: string,
      hash: string,
      replace = false,
    ) {
      go("commit", { projectId, worktreeId, hash }, replace, { list: true });
    },

    toPrDiff(projectId: string, worktreeId: string) {
      go("prDiff", { projectId, worktreeId });
    },

    toBranchDiff(
      projectId: string,
      worktreeId: string,
      opts: { base?: string; replace?: boolean; list?: boolean } = {},
    ) {
      go("branchDiff", { projectId, worktreeId }, opts.replace ?? false, {
        ...(opts.base === undefined ? {} : { base: opts.base }),
        ...(opts.list ? { list: true } : {}),
      });
    },

    toFiles(
      projectId: string,
      worktreeId: string,
      opts: { path?: string; replace?: boolean } = {},
    ) {
      go(
        "files",
        { projectId, worktreeId },
        opts.replace ?? false,
        opts.path === undefined ? {} : { path: opts.path },
      );
    },

    toScript(projectId: string, worktreeId: string, slot: ScriptSlot) {
      go("script", { projectId, worktreeId, scriptKey: slotToParam(slot) });
    },

    toScriptOn(
      on: string,
      projectId: string,
      worktreeId: string,
      slot: ScriptSlot,
    ) {
      goOn(on, "script", {
        projectId,
        worktreeId,
        scriptKey: slotToParam(slot),
      });
    },

    // Wait until the terminal appears in the list so the drawer does not
    // auto-open a fresh shell.
    toTerminalOn(
      on: string,
      projectId: string,
      worktreeId: string,
      terminalId: string,
    ) {
      void whenViewShows(registry, terminalsAtom(on), ({ terminals }) =>
        terminals.some(
          (terminal) =>
            terminal.terminalId === terminalId &&
            terminal.worktreeId === worktreeId,
        ),
      ).then(() => {
        openTerminalTab({ deviceId: on, projectId, worktreeId }, terminalId);
        goOn(on, "detail", { projectId, worktreeId });
      });
    },

    toDeviceWorktree(landedOn: string, projectId: string, worktreeId: string) {
      goOn(landedOn, "detail", { projectId, worktreeId });
    },

    toPageOn(on: string, page: WorktreePage, params: WorktreePageParams) {
      goOn(on, page, params);
    },

    toFallback(gone: readonly string[], replace = false) {
      const next = inboxTopRow(deviceId, gone);
      if (next) {
        goOn(
          next.deviceId,
          "detail",
          { projectId: next.project.id, worktreeId: next.worktree.id },
          replace,
        );
      } else {
        void navigate({ to: "/", replace });
      }
    },
  };
}

// Consumes the dialog search param and strips it from the URL so Back or reload
// does not reopen it.
export function useTakeWorktreeDialog(
  open: (dialog: WorktreeDialog) => void,
): void {
  const { dialog } = useSearch({ strict: false }) as {
    dialog?: WorktreeDialog;
  };
  const { projectId, worktreeId } = useScopedWorktreeParams();
  const nav = useWorktreeNav();
  const take = useEffectEvent((asked: WorktreeDialog) => {
    open(asked);
    nav.toWorktree(projectId, worktreeId, true);
  });
  useEffect(() => {
    if (dialog !== undefined) take(dialog);
  }, [dialog]);
}
