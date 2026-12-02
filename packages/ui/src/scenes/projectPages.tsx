import { BranchComboboxView } from "../views/shared/BranchComboboxView.tsx";
import { ProjectIconView } from "../views/shared/ProjectIconView.tsx";
import { WorktreeKindIconView } from "../views/shared/WorktreeKindIconView.tsx";
import { ModalBox } from "../primitives/modal-shell.tsx";
import { CarryOverRowView } from "../views/configure/CarryOverRowView.tsx";
import { CarryOverTrailingView } from "../views/configure/CarryOverTrailingView.tsx";
import {
  ConfigureLoadFailureView,
  ConfigureSharedView,
} from "../views/configure/ConfigureProjectView.tsx";
import { ConfigureSkeletonView } from "../views/configure/ConfigureSkeletonView.tsx";
import { CreateOnSectionView } from "../views/configure/CreateOnSectionView.tsx";
import {
  FoundOnDevicesView,
  OnlyInWorktreesView,
} from "../views/configure/OnlyInWorktreesView.tsx";
import { ConvertExternalView } from "../views/convertExternal/ConvertExternalView.tsx";
import { ProjectGridView } from "../views/home/ProjectGridView.tsx";
import {
  BranchDeleteDialogView,
  BranchRowView,
} from "../views/manageBranches/BranchRowView.tsx";
import {
  LocalBranchListView,
  ManageBranchesView,
  RemoteBranchesView,
} from "../views/manageBranches/ManageBranchesView.tsx";
import { NewBranchFormView } from "../views/manageBranches/NewBranchFormView.tsx";
import { FramedList } from "../primitives/framed-list.tsx";
import { TidyConfirmView } from "../views/tidy/TidyConfirmView.tsx";
import { TidyRowView } from "../views/tidy/TidyRowView.tsx";
import {
  buildTidyEntries,
  safeToRemove,
  summarize,
} from "../views/tidy/tidyModel.ts";
import { LeaveOutPickerView } from "../views/worktreeDetail/flow/LeaveOutPickerView.tsx";
import { LocationFormView } from "../views/worktreeLocation/LocationFormView.tsx";
import {
  LocationPaneView,
  LocationSkeletonView,
} from "../views/worktreeLocation/WorktreeLocationView.tsx";
import type { Worktree } from "@shigomori/contracts/schemas";
import {
  forests,
  LOCAL_DEVICE_ID,
  MINI_ID,
  MACBOOK_ID,
} from "../fixtures/fixtures.ts";
import { fakeDiskUsage, fakeHygiene } from "../fixtures/tidyFixtures.ts";
import { ScenePart } from "./frame.tsx";
import { deviceById, noop, projectNamed } from "./world.ts";

const HOME = "/Users/rin";
const SM = projectNamed(LOCAL_DEVICE_ID, "shigoto-no-mori");
const WORKTREES: Worktree[] = forests[LOCAL_DEVICE_ID]?.worktrees[SM.id] ?? [];
const DEVICE = {
  dataDir: `${HOME}/.sm`,
  canonicalDataDirName: ".sm",
  onProjectDrive: false,
  homedir: HOME,
};
const BRANCHES = {
  local: [
    "main",
    ...WORKTREES.map((w) => w.branch).filter((b) => b !== "main"),
  ],
  remote: ["origin/main", "origin/v2-exp/remote-ui-flows", "origin/gh-pages"],
};

const icon = (name: string) => (
  <ProjectIconView src={null} name={name} className="size-3" />
);

export function ProjectPagesPartsScene() {
  const mini = deviceById(MINI_ID);
  const macbook = deviceById(MACBOOK_ID);
  const here = deviceById(LOCAL_DEVICE_ID);
  const external = WORKTREES.find((w) => w.isExternal) ?? WORKTREES[0];
  const tidy = tidyForest();
  const failed = tidy.entries.find((e) => e.worktree.name === "quiet-quail");
  const branchRow = (name: string) => {
    const worktree = WORKTREES.find((w) => w.branch === name);
    return [
      name,
      <BranchRowView
        key={name}
        name={name}
        worktree={worktree}
        kindIcon={
          worktree && (
            <WorktreeKindIconView worktree={worktree} allowAgentWorking />
          )
        }
        editing={name === "port-pool-retry"}
        onEditingChange={noop}
        renamePending={false}
        onRename={noop}
        onOpenWorktree={noop}
        onDelete={noop}
        deletePending={false}
        deleteDialog={null}
      />,
    ] as const;
  };
  return (
    <div className="grid h-full grid-cols-2 gap-8 overflow-hidden bg-background p-6 text-foreground">
      <div className="flex min-w-0 flex-col gap-8">
        <ScenePart label="All devices" gap={3}>
          <ConfigureSharedView>
            <CreateOnSectionView
              holders={[
                {
                  ...here,
                  isThisDevice: true,
                  block: undefined,
                },
                {
                  ...macbook,
                  isThisDevice: false,
                  block: undefined,
                },
                {
                  ...mini,
                  isThisDevice: false,
                  block: "offline",
                },
              ]}
              blockReasons={{
                offline: "Creating needs a live connection.",
                "no-grant": "Read-only from here.",
                "no-project": "No checkout of this repo.",
              }}
              current={MINI_ID}
              waiting={{ picked: mini.label, fallback: here.label }}
              onPick={noop}
            />
            <LeaveOutPickerView
              value={{
                base: "gitignored",
                leftOut: new Set(),
                brought: new Set(),
              }}
              onChange={noop}
              ignored={{ data: undefined, isPending: true, isError: false }}
              note="What every mirror and transplant of this project leaves out."
              onBrowse={noop}
              browser={null}
            />
          </ConfigureSharedView>
        </ScenePart>
        <ScenePart label="Branches" gap={3}>
          <ManageBranchesView
            creating
            onCreate={noop}
            newBranchForm={
              <NewBranchFormView
                name="feat/new-thing"
                onName={noop}
                basePicker={
                  <BranchComboboxView
                    id="new-branch-base"
                    branches={BRANCHES}
                    fetching={false}
                    onOpen={noop}
                    value="main"
                    onChange={noop}
                  />
                }
                canSubmit
                pending={false}
                onSubmit={noop}
                onCancel={noop}
              />
            }
            localNames={BRANCHES.local}
            rows={new Map(BRANCHES.local.map(branchRow))}
            remotes={BRANCHES.remote}
          />
          <LocalBranchListView names={[]} rows={new Map()} />
          <RemoteBranchesView names={BRANCHES.remote} />
        </ScenePart>
        <ScenePart label="Deleting an unmerged branch" gap={3}>
          <ModalBox className="max-w-md">
            <BranchDeleteDialogView
              name="exp/terrier-sync"
              needsForce
              error={{ notMerged: true, message: "" }}
              pending={false}
              onCancel={noop}
              onDelete={noop}
            />
          </ModalBox>
        </ScenePart>
      </div>
      <div className="flex min-w-0 flex-col gap-8">
        <ScenePart label="Worktree location" gap={3}>
          <LocationPaneView>
            <LocationFormView
              layout="custom"
              onLayout={noop}
              projectPath={SM.path}
              device={DEVICE}
              customPath="/Volumes/Work/worktrees"
              onOpenPicker={noop}
              toMove={WORKTREES.filter((w) => !w.isPrimary && !w.isExternal)
                .slice(0, 2)
                .map((worktree) => ({
                  worktree,
                  destination: `/Volumes/Work/worktrees/${worktree.name}`,
                }))}
              status={new Map()}
              saveError={null}
              canSubmit
              batchRunning={false}
              submitLabel="Move 2 worktrees"
              onBack={noop}
              onApply={noop}
              picker={null}
            />
          </LocationPaneView>
          <LocationSkeletonView />
        </ScenePart>
        <ScenePart label="Converting external worktrees" gap={3}>
          {external && (
            <ConvertExternalView
              externals={[external]}
              isLoading={false}
              selected={new Set([external.id])}
              status={new Map()}
              batchRunning={false}
              proposedPaths={
                new Map([
                  [external.id, `~/.sm/wt/shigoto-no-mori/${external.branch}`],
                ])
              }
              home={HOME}
              onToggle={noop}
              onToggleAll={noop}
              onBack={noop}
              onConvert={noop}
            />
          )}
        </ScenePart>
        <ScenePart label="Tidying, and a removal that failed" gap={3}>
          <ModalBox className="max-w-lg">
            <TidyConfirmView
              summary={summarize(tidy.entries, tidy.selected)}
              deleteBranches
              icons={new Map(tidy.projects.map((p) => [p.id, icon(p.name)]))}
              onCancel={noop}
              onConfirm={noop}
            />
          </ModalBox>
          {failed && (
            <FramedList>
              <TidyRowView
                entry={failed}
                checked={false}
                status={{
                  kind: "error",
                  message: "Teardown script failed.",
                  error: null,
                }}
                disabled={false}
                onToggle={noop}
                showProject
                icon={icon(failed.project.name)}
              />
            </FramedList>
          )}
        </ScenePart>
        <ScenePart label="Carry-over, loading and failing" gap={3}>
          <div className="flex flex-wrap items-center gap-2">
            <CarryOverTrailingView
              added
              covered={false}
              ignored
              onPick={noop}
            />
            <CarryOverTrailingView
              added={false}
              covered
              ignored
              onPick={noop}
            />
            <CarryOverTrailingView
              added={false}
              covered={false}
              ignored
              onPick={noop}
            />
            <CarryOverTrailingView
              added={false}
              covered={false}
              ignored={false}
              onPick={noop}
            />
          </div>
          <CarryOverRowView
            entry={{ path: ".env", mode: "copy" }}
            stat={undefined}
            covered
          />
          <OnlyInWorktreesView inPrimary={false} worktrees={["quiet-quail"]} />
          <FoundOnDevicesView
            holders={[
              { device: macbook.label, inPrimary: true, worktrees: [] },
              { device: mini.label, inPrimary: false, worktrees: ["fox"] },
            ]}
          />
          <ConfigureLoadFailureView
            message="The project file isn't valid JSON."
            onRetry={noop}
          />
          <ConfigureSkeletonView />
        </ScenePart>
      </div>
    </div>
  );
}

function tidyForest() {
  const projects = forests[LOCAL_DEVICE_ID]?.projects ?? [];
  const byProject = new Map(
    projects.map((project) => [
      project.id,
      (forests[LOCAL_DEVICE_ID]?.worktrees[project.id] ?? []).filter(
        (w) => !w.isPrimary,
      ),
    ]),
  );
  const all = [...byProject.values()].flat();
  const entries = buildTidyEntries(
    projects,
    byProject,
    new Map(all.map((w) => [w.id, fakeHygiene(w)])),
    new Map(all.map((w, i) => [w.id, fakeDiskUsage(w, i)])),
    new Set(),
  );
  const safe = safeToRemove(entries);
  return {
    projects,
    entries,
    safe,
    selected: new Set(safe.map((entry) => entry.worktree.id)),
  };
}

export function HomeEmptyScene() {
  return (
    <div className="h-full bg-background text-foreground">
      <ProjectGridView grid={null} empty="No projects on Mini." />
    </div>
  );
}
