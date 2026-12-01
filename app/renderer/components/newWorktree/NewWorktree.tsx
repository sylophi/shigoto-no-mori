import { sanitizeBranchForPath } from "@shigomori/contracts/predicates/worktreeDirName";
import { useState } from "react";
import { BranchCombobox } from "@/components/shared/BranchCombobox";
import { ProjectDevicePage } from "@/components/shared/ProjectDevicePage";
import { VillagerMovingIn } from "./VillagerMovingIn";
import { useWorktreeBaseLabel } from "@/hooks/config/useWorktreeBaseLabel";
import { useDefaultBranch } from "@/hooks/git/useDefaultBranch";
import { useGoBack } from "@/hooks/ui/useGoBack";
import { usePickedWorktreeName } from "@/hooks/worktrees/usePickedWorktreeName";
import { useBranches } from "@/hooks/git/useBranches";
import { usePullRequestCandidates } from "@/hooks/githubCli/usePullRequestCandidates";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";
import {
  useCreateWorktree,
  useCreateWorktreeFromPullRequest,
} from "@/hooks/worktrees/useWorktreeMutations";
import {
  PULL_REQUEST_SOURCE_UNAVAILABLE_TEXT,
  pullRequestBlockedBy,
  pullRequestFolderName,
} from "@shigomori/ui/lib/pullRequest.ts";
import { localBranchOf } from "@shigomori/contracts/git/branches";
import {
  isRealBranch,
  type CreateWorktreeResult,
  type Project,
  type PullRequestCandidate,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { PullRequestSourceView } from "@shigomori/ui/views/newWorktree/PullRequestPickerView.tsx";
import {
  NewWorktreeBodyView,
  NewWorktreeFormView,
  type NewWorktreeMode,
  type PrFolderSource,
} from "@shigomori/ui/views/newWorktree/NewWorktreeView.tsx";

const DEFAULT_MODE: NewWorktreeMode = "pull-request";

export function NewWorktree() {
  return (
    <ProjectDevicePage title="New worktree">
      {(scoped, tab) => (
        <NewWorktreeBodyView>
          <NewWorktreeForm project={scoped} deviceLabel={tab?.label} />
        </NewWorktreeBodyView>
      )}
    </ProjectDevicePage>
  );
}

// react-doctor-disable-next-line react-doctor/prefer-useReducer -- each field is set independently with no inter-field business logic
function NewWorktreeForm({
  project,
  deviceLabel,
}: {
  project: Project;
  deviceLabel: string | undefined;
}) {
  const goBack = useGoBack();
  const { toWorktree } = useWorktreeNav();
  const destRoot = useWorktreeBaseLabel(project);
  const { data: defaultBranch } = useDefaultBranch(project.id);
  const { data: pickedName } = usePickedWorktreeName(project.id);
  const { data: worktrees = [] } = useWorktrees(project.id);
  const { data: branches } = useBranches(project.id);
  const worktreeByBranch = new Map<string, Worktree>(
    worktrees.filter((w) => isRealBranch(w.branch)).map((w) => [w.branch, w]),
  );
  const localRefs = new Set(branches?.local ?? []);
  const remoteRefs = new Set(branches?.remote ?? []);
  const worktreeHolding = (ref: string): Worktree | undefined =>
    worktreeByBranch.get(localBranchOf(ref, remoteRefs));
  const hiddenInCheckout = [...localRefs, ...remoteRefs].filter(
    (ref) =>
      worktreeHolding(ref) !== undefined ||
      (remoteRefs.has(ref) && localRefs.has(localBranchOf(ref, remoteRefs))),
  );
  const [modeInput, setModeInput] = useState<NewWorktreeMode | null>(null);
  // Latched on first verdict so a later GitHub refetch failure cannot switch
  // the user off pull-request mode.
  const [defaultMode, setDefaultMode] = useState<NewWorktreeMode | null>(null);
  const mode = modeInput ?? defaultMode ?? DEFAULT_MODE;
  const prMode = mode === "pull-request";
  // Null means unedited and falls through to async seeds without clobbering
  // user edits.
  const [branchNameInput, setBranchNameInput] = useState<string | null>(null);
  const [baseInput, setBaseInput] = useState<string | null>(null);
  const branchName = branchNameInput ?? pickedName ?? "";
  const baseSeed =
    mode === "checkout" && defaultBranch && worktreeHolding(defaultBranch)
      ? ""
      : (defaultBranch ?? "");
  const base = baseInput ?? baseSeed;
  const checkoutBranch = localBranchOf(base, remoteRefs);
  const [worktreeName, setWorktreeName] = useState("");
  const [useSourceName, setUseSourceName] = useState(false);
  const [selectedPr, setSelectedPr] = useState<PullRequestCandidate | null>(
    null,
  );
  const [prFolderFrom, setPrFolderFrom] = useState<PrFolderSource>("branch");
  const useBranchAsFolder = prMode ? prFolderFrom !== "custom" : useSourceName;
  const [cloneFiles, setCloneFiles] = useState(true);
  const candidates = usePullRequestCandidates(project.id, prMode);
  const verdict = candidates.data;
  if (defaultMode === null && verdict) {
    setDefaultMode(
      verdict.status === "unavailable" ? "branch-from" : DEFAULT_MODE,
    );
  }
  const create = useCreateWorktree();
  const createFromPr = useCreateWorktreeFromPullRequest();

  const prUnavailable =
    verdict?.status === "unavailable"
      ? PULL_REQUEST_SOURCE_UNAVAILABLE_TEXT[verdict.reason]
      : undefined;
  // Never disable while selected so the user cannot get stuck on this mode.
  const prOptionOff = prMode ? undefined : prUnavailable;

  // Free-text "Use as ref" can bypass the picker's exclusion list.
  const baseHolder = mode === "checkout" ? worktreeHolding(base) : undefined;

  const branchTaken =
    mode === "branch-from" &&
    branchName.length > 0 &&
    (branches?.local.includes(branchName) ?? false);

  const prHeadOccupied =
    selectedPr !== null &&
    pullRequestBlockedBy(selectedPr, worktreeByBranch) !== undefined;

  // Keep raw worktreeName separate so trailing dashes survive mid-typing before
  // sanitization.
  const folderSource = {
    "branch-from": branchName,
    checkout: checkoutBranch,
    "pull-request": !selectedPr
      ? ""
      : prFolderFrom === "branch"
        ? selectedPr.headRefName
        : pullRequestFolderName(selectedPr),
  }[mode];
  const folderSourceRaw = useBranchAsFolder
    ? folderSource
    : worktreeName || pickedName || "";
  const folderName = sanitizeBranchForPath(folderSourceRaw);
  // Case-insensitive to match NTFS and default APFS.
  const folderTaken =
    folderName.length > 0 &&
    worktrees.some((w) => w.name.toLowerCase() === folderName.toLowerCase());

  // Wait for the branch list in checkout mode so the occupancy check can run
  // before submit.
  const sourceReady = prMode
    ? selectedPr !== null && !prHeadOccupied
    : base.length > 0 &&
      (mode === "checkout" ? branches !== undefined : branchName.length > 0) &&
      !branchTaken &&
      baseHolder === undefined;

  const canSubmit = sourceReady && folderName.length > 0 && !folderTaken;

  const onCreated = ({ worktree }: CreateWorktreeResult) => {
    toWorktree(worktree.projectId, worktree.id);
  };

  const handleCreate = () => {
    const target = {
      projectId: project.id,
      worktreeName: folderName,
      cloneFiles,
    };
    if (prMode) {
      if (!selectedPr) return;
      createFromPr.mutate(
        { ...target, number: selectedPr.number },
        { onSuccess: onCreated },
      );
      return;
    }
    create.mutate(
      mode === "checkout"
        ? { ...target, base, checkout: true }
        : { ...target, branchName, base: base || undefined },
      { onSuccess: onCreated },
    );
  };

  const busy = create.isPending || createFromPr.isPending;

  // Scope to active mode so the other mutation's stale error does not show.
  const errorMessage =
    (prMode ? createFromPr.error : create.error)?.message ?? null;
  const destName = folderName || "…";
  const destPath = destRoot ? `${destRoot}${destName}` : destName;

  return (
    <NewWorktreeFormView
      mode={mode}
      onMode={setModeInput}
      prOptionOff={prOptionOff}
      busy={busy}
      sourcePicker={
        <BranchCombobox
          id="branch-base"
          projectId={project.id}
          value={base}
          onChange={setBaseInput}
          placeholder={
            mode === "checkout" ? "Pick a branch" : (defaultBranch ?? "main")
          }
          disabled={busy || !defaultBranch}
          excludeBranches={mode === "checkout" ? hiddenInCheckout : undefined}
          pinnedBranch={defaultBranch}
        />
      }
      deviceLabel={deviceLabel}
      base={base}
      checkoutBranch={checkoutBranch}
      baseHolder={baseHolder?.name}
      prSource={
        <PullRequestSourceView
          query={candidates}
          selected={selectedPr}
          onSelect={setSelectedPr}
          worktreeByBranch={worktreeByBranch}
          disabled={busy}
        />
      }
      branchName={branchName}
      onBranchName={setBranchNameInput}
      branchTaken={branchTaken}
      useBranchAsFolder={useBranchAsFolder}
      prFolderFrom={prFolderFrom}
      onPrFolder={(next) => {
        if (next === "custom") setWorktreeName(folderName);
        setPrFolderFrom(next);
      }}
      onUseSourceName={(next) => {
        if (!next) setWorktreeName(folderName);
        setUseSourceName(next);
      }}
      worktreeName={worktreeName}
      onWorktreeName={setWorktreeName}
      folderName={folderName}
      folderPlaceholder={pickedName ?? "huggy-salamander"}
      folderTaken={folderTaken}
      folderSourceRaw={folderSourceRaw}
      destPath={destPath}
      villager={<VillagerMovingIn folderName={folderName} />}
      cloneFiles={cloneFiles}
      onCloneFiles={setCloneFiles}
      errorMessage={errorMessage}
      canSubmit={canSubmit}
      onSubmit={() => {
        if (canSubmit && !busy) handleCreate();
      }}
      onCancel={goBack}
    />
  );
}
