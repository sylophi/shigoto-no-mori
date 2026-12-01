import type { ReactNode } from "react";
import { CircleCheck, Loader2 } from "lucide-react";
import { Kbd } from "../../primitives/kbd.tsx";

export function ChangesFooterView({
  branchBar,
  lastCommit,
  composer,
  readOnlyNote,
}: {
  branchBar: ReactNode;
  lastCommit: ReactNode;
  composer: ReactNode;
  readOnlyNote: string | null;
}) {
  return (
    <div
      data-slot="changes-footer"
      className="flex flex-col border-t border-border pt-1 pb-2.5"
    >
      {branchBar}
      {lastCommit}
      {composer}
      {readOnlyNote !== null && (
        <p className="px-3 pt-1 text-xs text-muted-foreground">
          {readOnlyNote}
        </p>
      )}
    </div>
  );
}

export function CleanTreeMessageView({
  owed,
  shortcut,
}: {
  owed: string | null;
  shortcut: { keys: string; does: string; running?: string } | null;
}) {
  return (
    <span className="flex flex-col items-center gap-2">
      <CircleCheck aria-hidden className="size-6 text-muted-foreground/60" />
      <span className="text-foreground">No uncommitted changes</span>
      {owed && <span className="text-xs">{owed}</span>}
      {shortcut && (
        <span className="flex h-5 items-center gap-1.5 text-xs">
          {shortcut.running ? (
            <>
              <Loader2 aria-hidden className="size-3.5 animate-spin" />
              {shortcut.running}
            </>
          ) : (
            <>
              <Kbd>{shortcut.keys}</Kbd>
              {shortcut.does}
            </>
          )}
        </span>
      )}
    </span>
  );
}
