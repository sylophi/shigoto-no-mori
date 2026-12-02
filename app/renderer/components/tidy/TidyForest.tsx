import { FramedList } from "@shigomori/ui/primitives/framed-list.tsx";
import { type ReactNode, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  DEVICE_SETTINGS_DEFAULTS,
  type Worktree,
} from "@shigomori/contracts/schemas";
import type { RowStatus } from "@shigomori/ui/primitives/row-status.tsx";
import { ProjectIcon } from "@/components/shared/ProjectIcon";
import {
  DeviceTabPanel,
  pickHostDevice,
  useDeviceTabs,
  useHostDevicePick,
  type DeviceTab,
} from "@/components/shared/DeviceTabs";
import { DeviceTabBarView } from "@shigomori/ui/views/shared/DeviceTabBarView.tsx";
import { useGlobalConfig } from "@/hooks/config/useGlobalConfig";
import {
  useAllProjectHygiene,
  useWorktreeDiskUsage,
} from "@/hooks/hygiene/useWorktreeHygiene";
import { useProjects } from "@/hooks/projects/useProjects";
import { useGoBack } from "@/hooks/ui/useGoBack";
import { useSequentialBatch } from "@/hooks/ui/useSequentialBatch";
import { useDeleteWorktree } from "@/hooks/worktrees/useWorktreeMutations";
import { useAllProjectWorktrees } from "@/hooks/worktrees/useWorktrees";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostKey } from "@/lib/queryKeys";
import {
  type Acknowledged,
  buildTidyEntries,
  forcedRemoval,
  groupByProject,
  projectCount,
  safeToRemove,
  sortTidyEntries,
  sumBytes,
  summarize,
  type TidyEntry,
  type TidySort,
} from "@shigomori/ui/views/tidy/tidyModel.ts";
import { TidyConfirm } from "./TidyConfirm";
import {
  TidyBodyView,
  TidyGroupView,
  TidyPageView,
} from "@shigomori/ui/views/tidy/TidyForestView.tsx";
import { TidyGroupHeadingView } from "@shigomori/ui/views/tidy/TidyGroupHeadingView.tsx";
import { TidyRowView } from "@shigomori/ui/views/tidy/TidyRowView.tsx";
import { withToggled } from "@shigomori/ui/lib/toggleSet.ts";
import { cleanupFailedNote } from "@shigomori/ui/lib/scriptRun.ts";
import { useApi } from "@/lib/runtime/pageApi";

// Shared sentinel so unstarted rows keep a stable status prop across disk-walk
// updates.
const IDLE: RowStatus = { kind: "idle" };

export function TidyForest() {
  const page = useApi();
  const localDeviceId = page.deviceId;
  const tabs = useDeviceTabs();
  const picked = useHostDevicePick(tabs);
  const tabbed = tabs.length > 1 && picked !== undefined;
  // Keep DeviceTabPanel mounted in one tree position before the device roster
  // resolves.
  const shown: DeviceTab = picked ?? {
    deviceId: localDeviceId,
    label: "",
    icon: "desktop",
    isThisDevice: true,
    status: null,
    api: page,
    block: undefined,
  };
  return (
    <TidyPageView
      tabs={
        tabbed ? (
          <DeviceTabBarView
            tabs={tabs}
            selectedId={picked.deviceId}
            onSelect={pickHostDevice}
          />
        ) : undefined
      }
    >
      <DeviceTabPanel tab={shown} subject="its forest">
        <TidyBody />
      </DeviceTabPanel>
    </TidyPageView>
  );
}

function TidyBody() {
  const queryClient = useQueryClient();
  const { deviceId } = useHostScope();
  const { data: allProjects = [], isLoading: projectsLoading } = useProjects();
  // Skip projects with missing paths because their git calls fail with ENOENT.
  const projects = allProjects.filter(
    (project) => project.pathExists !== false,
  );
  const worktreeQueries = useAllProjectWorktrees(projects);
  const hygiene = useAllProjectHygiene(projects);
  const { data: globalConfig } = useGlobalConfig();

  // Exclude primary checkouts everywhere since they cannot be removed or
  // reclaimed.
  const worktreesByProject = new Map<string, readonly Worktree[]>(
    projects.map((project, index) => [
      project.id,
      (worktreeQueries[index]?.data ?? []).filter(
        (worktree) => !worktree.isPrimary,
      ),
    ]),
  );
  const allWorktrees = [...worktreesByProject.values()].flat();
  const disk = useWorktreeDiskUsage(allWorktrees);

  const [sort, setSort] = useState<TidySort>("recommended");
  // Null means untouched, tracking safeIds as hygiene arrives until the first
  // toggle.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { status, batchRunning, runBatch } = useSequentialBatch();
  // Go home after any removal since the previous page may have been deleted.
  const goBack = useGoBack({ home: status.size > 0 });
  const deleteWorktree = useDeleteWorktree();

  const entries = buildTidyEntries(
    projects,
    worktreesByProject,
    hygiene.byId,
    disk.byId,
    disk.failed,
  );
  const ordered = sortTidyEntries(entries, sort);
  const candidates = safeToRemove(entries);
  const safeIds = new Set(candidates.map((entry) => entry.worktree.id));
  const selected = picked ?? safeIds;
  const summary = summarize(entries, selected);
  const deleteBranches =
    globalConfig?.deleteBranchOnRemove ??
    DEVICE_SETTINGS_DEFAULTS.deleteBranchOnRemove;
  const loading =
    projectsLoading ||
    (entries.length === 0 && worktreeQueries.some((query) => query.isPending));

  const statusOf = (worktreeId: string) => status.get(worktreeId) ?? IDLE;

  const toggle = (worktreeId: string) => {
    setPicked((prev) => withToggled(worktreeId)(prev ?? safeIds));
  };

  const runRemovals = async (acknowledged: Acknowledged) => {
    setConfirming(false);
    const queue = summary.selected;
    await runBatch(
      queue,
      (entry) => entry.worktree.id,
      async (entry) => {
        const result = await deleteWorktree.mutateAsync({
          projectId: entry.project.id,
          worktreeId: entry.worktree.id,
          force: forcedRemoval(entry, acknowledged),
        });
        // Delete resolves with ok: false on cleanup failure. Throw so the batch
        // marks the row failed.
        if (!result.ok) {
          throw new Error(cleanupFailedNote(result.cleanupError));
        }
      },
    );
    for (const projectId of new Set(queue.map((entry) => entry.project.id))) {
      void queryClient.invalidateQueries({
        queryKey: hostKey(deviceId, "hygiene", "list", { projectId }),
      });
    }
    setPicked(new Set());
  };

  const list = (rows: TidyEntry[], showProject: boolean) => (
    <FramedList>
      {rows.map((entry) => (
        <TidyRowView
          key={entry.worktree.id}
          entry={entry}
          checked={selected.has(entry.worktree.id)}
          status={statusOf(entry.worktree.id)}
          disabled={batchRunning}
          onToggle={() => toggle(entry.worktree.id)}
          showProject={showProject}
          icon={
            <ProjectIcon
              projectId={entry.project.id}
              name={entry.project.name}
              className="size-3"
            />
          }
        />
      ))}
    </FramedList>
  );

  return (
    <TidyBodyView
      disk={disk}
      projectCount={projectCount(entries)}
      worktreeCount={entries.length}
      dirtyCount={
        entries.filter((entry) => entry.worktree.changedCount !== 0).length
      }
      safeCount={candidates.length}
      reclaimable={sumBytes(candidates)}
      loading={loading}
      hygieneLoading={hygiene.loading}
      noProjects={projects.length === 0}
      sort={sort}
      onSort={setSort}
      selectedCount={selected.size}
      batchRunning={batchRunning}
      onToggleSelection={() =>
        setPicked(selected.size > 0 ? new Set() : safeIds)
      }
      onBack={goBack}
      onRemove={() => setConfirming(true)}
      lists={
        sort === "project"
          ? groupByProject(ordered).map((group) => (
              <TidyGroup key={group.project.id} group={group}>
                {list(group.entries, false)}
              </TidyGroup>
            ))
          : list(ordered, true)
      }
      confirm={
        confirming && (
          <TidyConfirm
            summary={summary}
            deleteBranches={deleteBranches}
            onCancel={() => setConfirming(false)}
            onConfirm={(acknowledged) => void runRemovals(acknowledged)}
          />
        )
      }
    />
  );
}

function TidyGroup({
  group,
  children,
}: {
  group: ReturnType<typeof groupByProject>[number];
  children: ReactNode;
}) {
  return (
    <TidyGroupView
      heading={
        <TidyGroupHeadingView
          project={group.project}
          count={group.entries.length}
          bytes={group.bytes}
          icon={
            <ProjectIcon
              projectId={group.project.id}
              name={group.project.name}
              className="size-3"
            />
          }
        />
      }
    >
      {children}
    </TidyGroupView>
  );
}
