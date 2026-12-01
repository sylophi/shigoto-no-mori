// A shared setting: a pull has a device at each end, so the preset has to
// hold on both. The picker browses every device's checkouts, since an ignored
// file may sit on one machine alone.
import { useState } from "react";
import type { Project } from "@shigomori/contracts/schemas";
import {
  useLeaveOutPreset,
  useSaveLeaveOutPreset,
} from "@/hooks/sharedSettings/useLeaveOutPreset";
import {
  type RepoListingEntry,
  useRepoListing,
} from "@/hooks/remote/useRepoListing";
import { useWorktreeIgnoredPaths } from "@/hooks/remote/useWorktreeIgnoredPaths";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";
import {
  type IgnoreSelection,
  presetOfSelection,
  selectionOfPreset,
} from "@shigomori/contracts/leaveOutRule";
import { sameSelection } from "../worktreeDetail/flow/ignoreChoice";
import {
  LeaveOutPicker,
  type LeaveOutBrowsing,
} from "../worktreeDetail/flow/LeaveOutPicker";
import {
  PathPickerModal,
  usePathSteps,
} from "@/components/shared/PathPickerModal";
import { FoundOnDevicesView } from "@shigomori/ui/views/configure/OnlyInWorktreesView.tsx";

const NOTE =
  "The default when you mirror or transplant one of this project's worktrees.";

function foundOn(entry: RepoListingEntry) {
  return entry.everywhere ? null : (
    <FoundOnDevicesView holders={entry.holders} className="max-w-56" />
  );
}

// By name: a folder here may sit on a peer alone, under no path this device
// has.
function RepoFolderPicker({
  project,
  ...browsing
}: LeaveOutBrowsing & { project: Project }) {
  const steps = usePathSteps<RepoListingEntry>();
  const listing = useRepoListing(project, steps.relative);
  return (
    <PathPickerModal
      rootPath={project.name}
      renderProvenance={foundOn}
      steps={steps}
      listing={listing}
      {...browsing}
    />
  );
}

export function LeaveOutSection({ project }: { project: Project }) {
  const worktrees = useWorktrees(project.id);
  const primary = worktrees.data?.find((worktree) => worktree.isPrimary);
  const stored = selectionOfPreset(useLeaveOutPreset(project.identity));
  const save = useSaveLeaveOutPreset(project.identity);
  // Shows at once while the stored rule catches up, so two quick picks build
  // on each other. Dropped once the stored rule agrees.
  const [draft, setDraft] = useState<IgnoreSelection | null>(null);
  if (draft !== null && sameSelection(draft, stored)) setDraft(null);
  const selection = draft ?? stored;
  const listing = useWorktreeIgnoredPaths(project.id, primary?.id ?? "", {
    enabled: primary !== undefined && selection.base === "gitignored",
  });
  // Only a repo two devices hold can be pulled, and only it has the identity
  // a preset is kept by.
  if (project.identity == null) return null;
  return (
    <LeaveOutPicker
      value={selection}
      onChange={(next) => {
        if (sameSelection(next, selection)) return;
        if (save(presetOfSelection(next), () => setDraft(null))) {
          setDraft(next);
        }
      }}
      ignored={
        primary !== undefined
          ? listing
          : {
              data: undefined,
              isPending: worktrees.isPending,
              isError: !worktrees.isPending,
            }
      }
      renderBrowser={(browsing) => (
        <RepoFolderPicker project={project} {...browsing} />
      )}
      note={NOTE}
    />
  );
}
