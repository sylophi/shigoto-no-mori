import { cn } from "../lib/utils.ts";

interface BranchLabelProps {
  branch: string;
  detached: boolean;
  // The branch a detached rebase replays, drawn in the hash's place.
  rebasing?: string | undefined;
  suffixClassName?: string;
}

export function BranchLabel({
  branch,
  detached,
  rebasing,
  suffixClassName,
}: BranchLabelProps) {
  return (
    <>
      {rebasing ?? branch}
      {detached && (
        <span
          className={cn(
            "ml-1 font-sans font-normal text-muted-foreground",
            suffixClassName,
          )}
        >
          {rebasing === undefined ? "(detached)" : "(rebasing)"}
        </span>
      )}
    </>
  );
}
