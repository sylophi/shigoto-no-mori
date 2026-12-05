import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import {
  useSetLaunchRowScript,
  useSetPackageScriptOrder,
  useSetPackageScriptSort,
  sortedScripts,
} from "@/hooks/scripts/usePackageScriptSort";
import type {
  PackageScriptsResult,
  Worktree,
} from "@shigomori/contracts/schemas";
import { PackageScriptsView } from "@shigomori/ui/views/worktreeDetail/scripts/PackageScriptsView.tsx";
import { ScriptRow } from "./ScriptRow";

export function PackageScripts({
  worktree,
  pkg,
}: {
  worktree: Worktree;
  pkg: PackageScriptsResult;
}) {
  const setSortMode = useSetPackageScriptSort(worktree);
  const setOrder = useSetPackageScriptOrder(worktree);
  const setLaunchRow = useSetLaunchRowScript(worktree);
  const { canCommand } = useCommandAccess();
  return (
    <PackageScriptsView
      sortMode={pkg.sort}
      sorted={sortedScripts(pkg)}
      groups={pkg.groups}
      launchRow={pkg.launchRow}
      canCommand={canCommand}
      onSort={(mode) => setSortMode.mutate(mode)}
      onArrange={(names) => {
        setOrder.mutate(names);
        if (pkg.sort !== "manual") setSortMode.mutate("manual");
      }}
      onReorder={(names) => setOrder.mutate(names)}
      onPin={(scriptName, onRow) => setLaunchRow.mutate({ scriptName, onRow })}
      renderRow={(entry, label) => (
        <ScriptRow
          key={entry.name}
          worktree={worktree}
          slot={{ kind: "package", name: entry.name }}
          label={label}
          command={entry.command}
        />
      )}
    />
  );
}
