import { FolderGit2 } from "lucide-react";
import type { BrowseListing } from "../../lib/browseListing.ts";
import { Button } from "../../primitives/button.tsx";
import { ToneTag } from "../../primitives/row-tag.tsx";

type BrowseEntry = BrowseListing["filtered"][number];

export const repoIconOf = (entry: BrowseEntry) =>
  entry.isGitRepo ? (
    <FolderGit2 className="size-4 text-foreground" />
  ) : undefined;

// A repo row's trailing action, or "Added" for one already registered.
export function RepoRowActionView({
  added,
  match = false,
  label,
  onClick,
}: {
  added: boolean;
  match?: boolean;
  label: string;
  onClick: () => void;
}) {
  if (added) {
    return <span className="text-xs text-muted-foreground/80">Added</span>;
  }
  return (
    <div
      className="inline-flex items-center gap-2"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      role="presentation"
    >
      {match && <ToneTag tone="emerald">Match</ToneTag>}
      <Button
        type="button"
        variant={match ? "default" : "outline"}
        size="xs"
        onClick={onClick}
      >
        {label}
      </Button>
    </div>
  );
}
