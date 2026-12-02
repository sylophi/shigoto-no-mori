import { defaultBinding } from "../lib/keymap.ts";
import { createRef, type ReactNode } from "react";
import { FolderGit2, FolderPlus } from "lucide-react";
import {
  AddProjectHeaderView,
  AddProjectNoDeviceView,
  type AddProjectMode,
} from "../views/AddProjectModalView.tsx";
import { CloneFormView } from "../views/addProject/CloneFormView.tsx";
import { CreateFormView } from "../views/addProject/CreateFormView.tsx";
import { ProgressPanelView } from "../views/addProject/DialogPartsView.tsx";
import { cloneProgressBar } from "../views/addProject/cloneProgress.ts";
import { ResultsPanelView } from "../views/addProject/ResultsPanelView.tsx";
import { ScanningPanelView } from "../views/addProject/ScanningPanelView.tsx";
import { TerrierOptInView } from "../views/addProject/TerrierOptInView.tsx";
import {
  NewWorktreeBodyView,
  NewWorktreeFormView,
} from "../views/newWorktree/NewWorktreeView.tsx";
import { PullRequestSourceView } from "../views/newWorktree/PullRequestPickerView.tsx";
import { BranchComboboxView } from "../views/shared/BranchComboboxView.tsx";
import { DeviceTabBarView } from "../views/shared/DeviceTabBarView.tsx";
import { ModalBox } from "../primitives/modal-shell.tsx";
import type { Worktree } from "@shigomori/contracts/schemas";
import {
  forests,
  LOCAL_DEVICE_ID,
  MINI_ID,
  MACBOOK_ID,
} from "../fixtures/fixtures.ts";
import { fakePullRequestCandidates } from "../fixtures/pullRequestFixtures.ts";
import { shigotoProjectPage } from "./shared.tsx";
import {
  VillagerFaceView,
  VillagerSaysView,
} from "../views/shared/VillagerSaysView.tsx";
import { ScenePart } from "./frame.tsx";
import { deviceTabs, FACE, noop, projectNamed } from "./world.ts";

const HOME = "/Users/rin";
const DEV = `${HOME}/dev`;
const SM = projectNamed(LOCAL_DEVICE_ID, "shigoto-no-mori");
const WORKTREES: Worktree[] = forests[LOCAL_DEVICE_ID]?.worktrees[SM.id] ?? [];
const WORKTREE_BY_BRANCH = new Map(WORKTREES.map((w) => [w.branch, w]));
const DEST_ROOT = "~/.sm/wt/shigoto-no-mori";
const CANDIDATES = fakePullRequestCandidates();
const DEVICE_TABS = deviceTabs([LOCAL_DEVICE_ID, MACBOOK_ID, MINI_ID]);

const newWorktreePage = (form: ReactNode) =>
  shigotoProjectPage({
    title: "New worktree",
    body: <NewWorktreeBodyView>{form}</NewWorktreeBodyView>,
  });

const NEW_WORKTREE_FORM = {
  onMode: noop,
  prOptionOff: undefined,
  busy: false,
  deviceLabel: "MacBook",
  base: "main",
  checkoutBranch: "main",
  baseHolder: undefined,
  onBranchName: noop,
  branchTaken: false,
  onPrFolder: noop,
  onUseSourceName: noop,
  worktreeName: "",
  onWorktreeName: noop,
  folderTaken: false,
  folderPlaceholder: "sheldon",
  cloneFiles: true,
  onCloneFiles: noop,
  errorMessage: null,
  onSubmit: noop,
  onCancel: noop,
};

const branchPicker = (
  <BranchComboboxView
    id="branch-base"
    branches={{ local: ["main"], remote: ["origin/main"] }}
    fetching={false}
    onOpen={noop}
    value="main"
    onChange={noop}
    placeholder="main"
  />
);

export function NewWorktreeScene() {
  const selected = CANDIDATES[0] ?? null;
  const folder = selected?.headRefName ?? "";
  return newWorktreePage(
    <NewWorktreeFormView
      {...NEW_WORKTREE_FORM}
      mode="pull-request"
      sourcePicker={branchPicker}
      prSource={
        <PullRequestSourceView
          query={{
            isPending: false,
            isError: false,
            data: { status: "ok", pullRequests: CANDIDATES },
          }}
          selected={selected}
          onSelect={noop}
          worktreeByBranch={WORKTREE_BY_BRANCH}
        />
      }
      branchName=""
      useBranchAsFolder
      prFolderFrom="branch"
      folderName={folder}
      folderSourceRaw={folder}
      destPath={`${DEST_ROOT}/${folder}`}
      villager={null}
      canSubmit
    />,
  );
}

const terrierOptIn = (
  <TerrierOptInView checked={false} onCheckedChange={noop} />
);

function addProject(mode: AddProjectMode, body: ReactNode) {
  return (
    <>
      <AddProjectHeaderView
        mode={mode}
        onMode={noop}
        terrierOptIn={terrierOptIn}
        tabs={
          <DeviceTabBarView
            tabs={DEVICE_TABS}
            selectedId={LOCAL_DEVICE_ID}
            onSelect={noop}
            className="px-3 phone:px-3"
          />
        }
      />
      {body}
    </>
  );
}

export function NewWorktreePartsScene() {
  return (
    <div className="h-full bg-background p-6 text-foreground">
      <ScenePart label="Named for a villager, who moves in">
        <NewWorktreeBodyView>
          <NewWorktreeFormView
            {...NEW_WORKTREE_FORM}
            mode="branch-from"
            sourcePicker={branchPicker}
            prSource={null}
            branchName="sheldon"
            useBranchAsFolder={false}
            prFolderFrom="branch"
            folderName="sheldon"
            folderSourceRaw="sheldon"
            destPath={`${DEST_ROOT}/sheldon`}
            villager={
              <>
                {" "}
                <VillagerFaceView
                  face={FACE}
                  className="-my-1 mr-1 size-5 align-middle"
                />
                <VillagerSaysView
                  line={{
                    lead: "Sheldon is moving in",
                    tail: ", cardio!",
                    speaker: "Sheldon",
                  }}
                />
              </>
            }
            canSubmit
          />
        </NewWorktreeBodyView>
      </ScenePart>
    </div>
  );
}

export function AddProjectPartsScene() {
  const inputRef = createRef<HTMLInputElement>();
  return (
    <div className="grid grid-cols-2 items-start gap-6 p-6">
      <ModalBox>
        {addProject(
          "clone",
          <CloneFormView
            url="sylophi/"
            onUrl={noop}
            inputRef={inputRef}
            highlighted="sylophi/kawaii-cam"
            onHighlight={noop}
            rows={["sylophi/kawaii-cam", "sylophi/dotfiles", "sylophi/notes"]}
            typedRow={false}
            repo="sylophi/kawaii-cam"
            canClone
            onClone={noop}
            dest={`${DEV}/kawaii-cam`}
            onChangeParent={noop}
            picker={null}
          />,
        )}
      </ModalBox>
      <ModalBox>
        {addProject(
          "create",
          <CreateFormView
            name="mori-garden"
            onName={noop}
            inputRef={inputRef}
            canCreate
            onCreate={noop}
            dest={`${DEV}/mori-garden`}
            onChangeParent={noop}
            ghUnavailable={null}
            publish
            onPublish={noop}
            owners={["sylophi", "mori-labs"]}
            owner="sylophi"
            onOwner={noop}
            visibility="private"
            onVisibility={noop}
            picker={null}
          />,
        )}
      </ModalBox>
      <ModalBox>
        <ScanningPanelView scanRoot={DEV} home={HOME} onCancel={noop} />
      </ModalBox>
      <ModalBox>
        <ResultsPanelView
          scanRoot={DEV}
          home={HOME}
          results={[`${DEV}/dotfiles`, `${DEV}/kawaii-cam`, `${DEV}/work/api`]}
          selected={new Set([`${DEV}/kawaii-cam`])}
          highlighted={`result:${DEV}/kawaii-cam`}
          onHighlightChange={noop}
          onToggle={noop}
          onSelectAll={noop}
          onSelectNone={noop}
          onBack={noop}
          onAdd={async () => {}}
          bulkAdding={false}
          onKeyDown={noop}
          confirmKeys={defaultBinding("confirm").label}
        />
      </ModalBox>
      <ModalBox>
        <ProgressPanelView
          icon={<FolderGit2 className="size-4 text-muted-foreground/80" />}
          title="sylophi/kawaii-cam"
          status="Cloning…"
          dest={`${DEV}/kawaii-cam`}
          onCancel={noop}
        />
      </ModalBox>
      <ModalBox>
        <ProgressPanelView
          icon={<FolderGit2 className="size-4 text-muted-foreground/80" />}
          title="sylophi/kawaii-cam"
          status="Cloning…"
          dest={`${DEV}/kawaii-cam`}
          progress={cloneProgressBar({
            step: "receiving",
            percent: 45,
            bytes: 216_540_000,
          })}
          onCancel={noop}
        />
      </ModalBox>
      <ModalBox>
        <ProgressPanelView
          icon={<FolderPlus className="size-4 text-muted-foreground/80" />}
          title="mori-garden"
          status="Creating the repository…"
          dest={`${DEV}/mori-garden`}
        />
      </ModalBox>
      <ModalBox>
        {addProject("existing", <AddProjectNoDeviceView signedIn={false} />)}
      </ModalBox>
    </div>
  );
}
