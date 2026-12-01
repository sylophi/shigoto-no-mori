import type { ReactNode } from "react";
import { cn } from "../../lib/utils.ts";
import type { TidyEntry } from "./tidyModel.ts";
import { TidyVerdictBadgeView } from "./TidyVerdictBadgeView.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

interface TidyEntryTitleProps {
  entry: TidyEntry;
  // The icon goes with the name, so both are behind this flag.
  showProject: boolean;
  icon: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function TidyEntryTitleView({
  entry,
  showProject,
  icon,
  className,
  children,
}: TidyEntryTitleProps) {
  const { project, worktree, verdict } = entry;
  return (
    <div className="flex min-w-0 items-center gap-2 phone:flex-wrap phone:gap-y-1">
      <div className="flex min-w-0 items-center gap-1.5">
        {showProject && icon}
        <SimpleTooltip
          whenTruncated
          tip={
            showProject ? `${project.name} / ${worktree.name}` : worktree.name
          }
        >
          <span
            className={cn(
              "min-w-0 truncate font-medium select-text",
              className,
            )}
          >
            {showProject && (
              <>
                <span className="font-normal text-muted-foreground">
                  {project.name}
                </span>
                <span aria-hidden className="px-1 text-muted-foreground/60">
                  /
                </span>
              </>
            )}
            {worktree.name}
          </span>
        </SimpleTooltip>
      </div>
      <TidyVerdictBadgeView kind={verdict.kind} />
      {children}
    </div>
  );
}
