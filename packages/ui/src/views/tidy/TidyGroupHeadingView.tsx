import type { Project } from "@shigomori/contracts/schemas";
import type { ReactNode } from "react";
import { SectionHeading } from "../../primitives/section-heading.tsx";
import { formatBytes } from "../../lib/formatBytes.ts";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { pluralize } from "@shigomori/contracts/words";

interface TidyGroupHeadingProps {
  project: Project;
  count: number;
  bytes: number;
  icon: ReactNode;
}

export function TidyGroupHeadingView({
  project,
  count,
  bytes,
  icon,
}: TidyGroupHeadingProps) {
  return (
    <div className="flex items-center justify-between gap-3 px-0.5">
      <div className="flex min-w-0 items-center gap-1.5">
        {icon}
        <SimpleTooltip whenTruncated tip={project.name}>
          <SectionHeading className="truncate">{project.name}</SectionHeading>
        </SimpleTooltip>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {pluralize(count, "worktree")} · {formatBytes(bytes)}
      </span>
    </div>
  );
}
