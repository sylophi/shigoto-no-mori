import { useWorktreeEntry } from "./useWorktreeEntry";
import { WorktreeMenu } from "./WorktreeMenu";
import {
  type WorktreeRowProps,
  WorktreeRowView,
} from "@shigomori/ui/views/sidebar/WorktreeRowView.tsx";

export function WorktreeRow({
  deviceId,
  mirrorWorktreeId,
  ...props
}: WorktreeRowProps & { deviceId: string }) {
  const entry = useWorktreeEntry({ ...props, deviceId, mirrorWorktreeId });
  return (
    <WorktreeMenu
      worktree={props.worktree}
      pr={props.pr}
      deviceId={deviceId}
      row={<WorktreeRowView {...props} entry={entry} />}
    />
  );
}
