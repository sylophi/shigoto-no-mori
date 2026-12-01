import { Bookmark } from "lucide-react";
import { Button } from "@shigomori/ui/primitives/button.tsx";
import type { PullChoiceState } from "./ignoreChoice";
import { browseWorktree, LeaveOutPicker } from "./LeaveOutPicker";

export function PullLeaveOut({
  pull,
  worktree,
}: {
  pull: PullChoiceState;
  worktree: { projectId: string; id: string; path: string };
}) {
  return (
    <LeaveOutPicker
      value={pull.selection}
      onChange={pull.setSelection}
      ignored={pull.ignored}
      renderBrowser={browseWorktree(worktree)}
    >
      {pull.presetDiffers && (
        <Button variant="ghost" size="sm" onClick={pull.saveAsPreset}>
          <Bookmark />
          Save as project default
        </Button>
      )}
    </LeaveOutPicker>
  );
}
