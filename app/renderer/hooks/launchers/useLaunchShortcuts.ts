import { useEffect } from "react";
import { navContract } from "@shigomori/contracts/modules/nav";
import type { LauncherEntry } from "@shigomori/contracts/schemas";
import { useLaunch } from "./useLaunchers";
import { useApi } from "@/lib/runtime/pageApi";

interface LaunchTarget {
  projectId: string;
  id: string;
}

// The accelerators are the native menu's, so one holder at a time. The
// caller ships exactly the entries it shows, in order, so a digit can't land
// on another tool. Enabling and letting go are separate effects, so a
// refetch doesn't flash the menu off.
export function useLaunchShortcuts(
  target: LaunchTarget | undefined,
  entries: readonly LauncherEntry[] | undefined,
  onLaunch?: () => void,
) {
  const api = useApi();
  const { mutate: launch } = useLaunch();
  const held = target !== undefined && entries !== undefined;

  useEffect(() => {
    if (!held) return;
    const menuEntries = entries.map((e) => ({ id: e.id, label: e.label }));
    void api.run(
      api.menu.setLaunchToolsEnabled({
        enabled: true,
        entries: menuEntries,
      }),
    );
  }, [held, entries, api]);

  useEffect(() => {
    if (!held) return;
    return () => {
      void api.run(api.menu.setLaunchToolsEnabled({ enabled: false }));
    };
  }, [held, api]);

  const projectId = target?.projectId;
  const worktreeId = target?.id;
  useEffect(() => {
    if (projectId === undefined || worktreeId === undefined) return;
    return api.listen(api.pushes(navContract, "launchById"), (launcherId) => {
      launch({ projectId, worktreeId, launcherId });
      onLaunch?.();
    });
  }, [launch, projectId, worktreeId, onLaunch, api]);
}
