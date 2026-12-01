import { listed } from "@shigomori/contracts/words";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";

export interface RepoEntryHolder {
  device: string;
  inPrimary: boolean;
  worktrees: readonly string[];
}

interface OnlyInWorktreesProps {
  inPrimary: boolean;
  worktrees: readonly string[];
  className?: string;
}

export function OnlyInWorktreesView({
  inPrimary,
  worktrees,
  className,
}: OnlyInWorktreesProps) {
  if (inPrimary || worktrees.length === 0) return null;
  const names = listed(worktrees);
  return (
    <FoundNote
      note={`in ${names}`}
      tip={`Not in the primary checkout. Found in: ${names}`}
      className={className}
    />
  );
}

export function FoundOnDevicesView({
  holders,
  className,
}: {
  holders: RepoEntryHolder[];
  className?: string;
}) {
  const names = listed(
    holders.map(({ device, inPrimary, worktrees }) =>
      inPrimary ? device : `${device} (${worktrees.join(", ")})`,
    ),
  );
  return (
    <FoundNote
      note={`on ${names}`}
      tip={`Not in every device's primary checkout. Found on: ${names}`}
      className={className}
    />
  );
}

function FoundNote({
  note,
  tip,
  className,
}: {
  note: string;
  tip: string;
  className?: string;
}) {
  return (
    <SimpleTooltip tip={tip}>
      <span
        className={cn("truncate text-2xs text-muted-foreground/70", className)}
      >
        {note}
      </span>
    </SimpleTooltip>
  );
}
