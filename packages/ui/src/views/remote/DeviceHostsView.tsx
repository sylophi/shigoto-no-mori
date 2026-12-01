import { type ReactNode, useState } from "react";
import { FolderGit2 } from "lucide-react";
import { Chip, ChipButton } from "../../primitives/chip-button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

export type HostChip = {
  projectId: string;
  name: string;
  worktrees: number;
};

// A main box can register dozens of repos, and chips three rows deep
// bury the row under them.
const MAX_VISIBLE = 8;

export function DeviceHostsView({
  chips,
  loading,
  cached,
}: {
  chips: readonly (HostChip & { icon: ReactNode })[];
  loading: boolean;
  cached: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  if (chips.length === 0 && loading) return null;
  const visible = expanded ? chips : chips.slice(0, MAX_VISIBLE);
  const hidden = chips.length - visible.length;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <SimpleTooltip tip="Projects">
        <FolderGit2
          aria-label="Projects"
          className="size-3.5 shrink-0 text-muted-foreground/50"
        />
      </SimpleTooltip>
      {chips.length === 0 ? (
        <span className="text-xs text-muted-foreground/70">
          {cached ? "No projects known yet" : "No projects yet"}
        </span>
      ) : (
        visible.map((chip) => (
          <Chip key={chip.projectId} className="text-muted-foreground/90">
            {chip.icon}
            {chip.name}
            <span className="tabular text-muted-foreground/60">
              {chip.worktrees}
            </span>
          </Chip>
        ))
      )}
      {chips.length > MAX_VISIBLE && (
        <ChipButton onClick={() => setExpanded((prev) => !prev)}>
          {expanded ? "Show fewer" : `+${hidden} more`}
        </ChipButton>
      )}
      {cached && chips.length > 0 && (
        <span className="text-3xs text-muted-foreground/60">last known</span>
      )}
    </div>
  );
}
