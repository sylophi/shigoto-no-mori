import type { ReactNode } from "react";
import { FolderInput, FolderOpen, RotateCcw } from "lucide-react";
import { BlockingOverlay } from "../../primitives/blocking-overlay.tsx";
import { Button } from "../../primitives/button.tsx";
import { ConfirmDestructiveButton } from "../../primitives/confirm-destructive-button.tsx";
import { FILE_MANAGER_NAME } from "../../primitives/file-manager.tsx";
import { PathSpan } from "../../primitives/path-span.tsx";
import { SectionHeading } from "../../primitives/section-heading.tsx";

export function DataLocationSectionView({
  remote,
  deviceLabel,
  root,
  home,
  moving,
  busy,
  movable,
  atDefault,
  resetArmed,
  onReveal,
  onPickParent,
  onReset,
  picker,
}: {
  remote: boolean;
  deviceLabel: string;
  root: string | null;
  home: string | null;
  moving: boolean;
  busy: boolean;
  // False when SHIGOMORI_DATA_DIR set the data dir (a sandbox owns it).
  movable: boolean;
  atDefault: boolean;
  resetArmed: boolean;
  onReveal: () => void;
  onPickParent: () => void;
  onReset: () => void;
  picker: ReactNode;
}) {
  const there = remote ? ` on ${deviceLabel}` : "";
  return (
    <section className="space-y-3">
      {/* A peer's move leaves this window up, and an overlay would block it
          for as long as a copy across volumes takes. */}
      {moving && !remote && (
        <BlockingOverlay>
          Moving data folder… The app will restart.
        </BlockingOverlay>
      )}
      <SectionHeading className="mb-1">Data location</SectionHeading>
      {root && (
        <div className="flex font-mono text-sm select-text">
          <PathSpan
            path={root}
            home={home}
            className="min-w-0 flex-1 truncate"
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Worktrees, configs, and state live here. Moving the folder restarts the
        app{there}, and the CLI follows automatically.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {/* This machine's file manager can only show this machine's disk. */}
        {!remote && (
          <Button
            variant="outline"
            size="sm"
            disabled={!root}
            onClick={onReveal}
          >
            <FolderOpen />
            Reveal in {FILE_MANAGER_NAME}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={!movable || busy}
          onClick={onPickParent}
        >
          <FolderInput />
          Move data folder…
        </Button>
        {movable && !atDefault && (
          <ConfirmDestructiveButton
            variant="outline"
            armed={resetArmed}
            pending={false}
            pendingLabel=""
            armedLabel="Reset and restart?"
            idleLabel="Reset to default"
            icon={<RotateCcw />}
            disabled={busy}
            onClick={onReset}
          />
        )}
      </div>
      {remote && busy && (
        <p className="text-xs text-muted-foreground">
          {moving
            ? `Moving the data folder on ${deviceLabel}…`
            : `Moved. The new location shows once ${deviceLabel} is back.`}
        </p>
      )}
      {picker}
    </section>
  );
}
