import { ProjectIcon } from "@/components/shared/ProjectIcon";
import { useWorktreeEntry } from "../useWorktreeEntry";
import { WorktreeMenu } from "../WorktreeMenu";
import {
  type InboxRowProps,
  InboxRowView,
} from "@shigomori/ui/views/sidebar/inbox/InboxRowView.tsx";

export function InboxRow({
  deviceId,
  mirrorWorktreeId,
  ...props
}: InboxRowProps & { deviceId: string }) {
  const { worktree, project, pr } = props;
  const entry = useWorktreeEntry({ ...props, deviceId, mirrorWorktreeId });
  return (
    <WorktreeMenu
      worktree={worktree}
      pr={pr}
      deviceId={deviceId}
      project={project}
      row={
        <InboxRowView
          {...props}
          entry={entry}
          projectIcon={
            <ProjectIcon
              projectId={worktree.projectId}
              name={project.name}
              deviceId={deviceId}
              className="size-3"
            />
          }
        />
      }
    />
  );
}
