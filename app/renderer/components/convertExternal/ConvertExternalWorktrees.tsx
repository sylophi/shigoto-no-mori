import { adoptedDirName } from "@shigomori/contracts/predicates/worktreeDirName";
import { useState } from "react";
import { ProjectDevicePage } from "@/components/shared/ProjectDevicePage";
import { shownPath } from "@shigomori/ui/lib/devicePaths.ts";
import { useGoBack } from "@/hooks/ui/useGoBack";
import { useSequentialBatch } from "@/hooks/ui/useSequentialBatch";
import { useDeviceLayout } from "@/hooks/config/useDeviceLayout";
import { useShigomoriConfig } from "@/hooks/config/useShigomoriConfig";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";
import { useConvertExternalWorktree } from "@/hooks/worktrees/useWorktreeMutations";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import { worktreePathFor } from "@shigomori/contracts/git/worktreeLayout";
import { ConvertExternalView } from "@shigomori/ui/views/convertExternal/ConvertExternalView.tsx";
import { withToggled } from "@shigomori/ui/lib/toggleSet.ts";
import { isConvertRefusedError } from "@shigomori/contracts/errors";

export function ConvertExternalWorktrees() {
  return (
    <ProjectDevicePage title="Convert external worktrees">
      {(scoped) => <ConvertExternalBody project={scoped} />}
    </ProjectDevicePage>
  );
}

function ConvertExternalBody({ project }: { project: Project }) {
  const { toWorktree } = useWorktreeNav();
  const device = useDeviceLayout();
  const { data: worktrees = [], isLoading } = useWorktrees(project.id);
  const { data: config } = useShigomoriConfig(project.id);
  const convert = useConvertExternalWorktree();

  const externals = worktrees.filter((w) => w.isExternal && !w.isPrimary);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { status, batchRunning, runBatch } = useSequentialBatch();
  const goBack = useGoBack({ home: status.size > 0 });

  const home = device?.homedir ?? null;

  const proposedPath = (worktree: Worktree): string => {
    if (!device) return "";
    // A branch whose name sanitizes to nothing (root, primary, DOS device
    // names) gets a generated folder name at convert time.
    return shownPath(
      worktreePathFor(
        {
          ...device,
          layout: config?.worktreeLayout,
          projectPath: project.path,
          customPath: config?.customWorktreePath,
        },
        adoptedDirName(worktree) || "(generated name)",
      ),
      home,
    );
  };

  const toggle = (id: string) => {
    setSelected(withToggled(id));
  };

  const toggleAll = () =>
    setSelected(
      selected.size === externals.length
        ? new Set()
        : new Set(externals.map((w) => w.id)),
    );

  const runConversions = async () => {
    if (batchRunning || selected.size === 0) return;
    const queue = externals.filter((w) => selected.has(w.id));
    const converted: Worktree[] = [];
    await runBatch(
      queue,
      (wt) => wt.id,
      async (wt) => {
        // Unforced first: the engine's guard sees what the row can't, and its
        // refusal is the one warning before a wipe. A row forces only while
        // that refusal is its shown status.
        const shown = status.get(wt.id);
        const force =
          shown?.kind === "error" && isConvertRefusedError(shown.error);
        const result = await convert.mutateAsync({
          projectId: project.id,
          worktreeId: wt.id,
          force,
        });
        converted.push(result.worktree);
      },
    );
    setSelected(new Set());

    const lastSuccess = converted.at(-1) ?? null;
    if (lastSuccess && queue.length === 1) {
      toWorktree(project.id, lastSuccess.id);
    }
  };

  return (
    <ConvertExternalView
      externals={externals}
      isLoading={isLoading}
      selected={selected}
      status={status}
      batchRunning={batchRunning}
      proposedPaths={new Map(externals.map((wt) => [wt.id, proposedPath(wt)]))}
      home={home}
      onToggle={toggle}
      onToggleAll={toggleAll}
      onBack={goBack}
      onConvert={() => void runConversions()}
    />
  );
}
