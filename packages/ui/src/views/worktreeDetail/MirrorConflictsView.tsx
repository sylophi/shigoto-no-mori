// The paths sit in a menu, not the chip's `title`, which a keyboard or a touch
// screen can't reach.
import { capitalized, pluralize } from "@shigomori/contracts/words";
import { FolderOpen, RefreshCw } from "lucide-react";
import type { MirrorSession } from "@shigomori/contracts/modules/mirror";
import { ChipButton } from "../../primitives/chip-button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../primitives/dropdown-menu.tsx";
import { type StatusTone, TONE_TEXT } from "../../primitives/status-dot.tsx";
import { useOutside } from "../../outside.tsx";
import { cn } from "../../lib/utils.ts";

type MirrorConflict = MirrorSession["conflicts"][number];

function summarize(changes: MirrorConflict["localChanges"]): string {
  if (changes.length === 0) return "no change";
  const kinds = [...new Set(changes.map((change) => change.kind))].join(", ");
  if (changes.length === 1) return kinds;
  return `${kinds} (${pluralize(changes.length, "path")})`;
}

// Mutagen names a conflict root relative to the session's root, and
// the empty string means the worktree itself.
function conflictLabel(root: string): string {
  return root === "" ? "the whole worktree" : root;
}

function ConflictRow({
  conflict,
  names,
  reveal,
}: {
  conflict: MirrorConflict;
  names: ConflictNames;
  reveal: ((root: string) => void) | null;
}) {
  const body = (
    <span className="flex min-w-0 flex-col gap-0.5 text-left">
      <span className="break-all text-foreground">
        {conflictLabel(conflict.root)}
      </span>
      <span className="text-muted-foreground">
        {capitalized(names.runner)}: {summarize(conflict.localChanges)},{" "}
        {names.copy}: {summarize(conflict.remoteChanges)}
      </span>
    </span>
  );
  if (reveal === null) {
    return <div className="px-2 py-1 text-xs">{body}</div>;
  }
  return (
    <DropdownMenuItem
      className="items-start"
      onClick={() => reveal(conflict.root)}
    >
      {body}
      <FolderOpen aria-hidden className="mt-0.5 ml-auto" />
    </DropdownMenuItem>
  );
}

type ConflictNames = { runner: string; copy: string };

export function MirrorConflictsChipView({
  session,
  tone,
  label,
  names,
  revealUnder,
}: {
  session: MirrorSession;
  tone: StatusTone;
  label: string;
  names: ConflictNames;
  // Absent on a machine holding neither side, where the rows are text.
  revealUnder?: string;
}) {
  const { revealInFolder } = useOutside();
  const reveal =
    revealUnder === undefined
      ? null
      : (root: string) => {
          const path = root === "" ? revealUnder : `${revealUnder}/${root}`;
          revealInFolder(path, "Couldn't reveal the path");
        };
  const canReveal = reveal !== null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <ChipButton
            className={cn("tabular shrink-0", TONE_TEXT[tone])}
            aria-label={`${label}: list the conflicting paths`}
          >
            <RefreshCw aria-hidden className="size-3.5" />
            {label}
          </ChipButton>
        }
      />
      <DropdownMenuContent align="start" className="max-w-sm min-w-64">
        {/* Base UI throws when the label renders outside a group. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            {canReveal ? "Held still (click to reveal)" : "Held still"}
          </DropdownMenuLabel>
          {session.conflicts.map((conflict) => (
            <ConflictRow
              key={conflict.root}
              conflict={conflict}
              names={names}
              reveal={reveal}
            />
          ))}
        </DropdownMenuGroup>
        {session.excludedConflicts > 0 && (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {pluralize(session.excludedConflicts, "more conflict")} the engine
            did not list.
          </p>
        )}
        <DropdownMenuSeparator />
        <p className="px-2 py-1 text-xs text-muted-foreground">
          Both devices changed these since they last agreed, so the mirror
          leaves them alone. Make one side match the other, or put either side
          back to what it was before, and they start moving again.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
