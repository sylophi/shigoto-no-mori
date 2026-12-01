import type { ReactNode } from "react";
import { Play, Square, Trash2 } from "lucide-react";
import { ScriptStatusBadgeView } from "../shared/ScriptStatusBadgeView.tsx";
import { Button } from "../../primitives/button.tsx";
import { CenteredMessage } from "../../primitives/centered-message.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { ScriptRunState } from "../../lib/scriptRun.ts";
import { TerminalTabToolbar } from "../terminal/TerminalTabsView.tsx";

export function ScriptConsoleView({
  command,
  state,
  busy,
  readOnlyNote,
  runDisabledReason,
  onRun,
  onStop,
  onClear,
  terminal,
}: {
  command: string;
  state: ScriptRunState;
  busy: boolean;
  readOnlyNote: string | null;
  runDisabledReason: string | undefined;
  onRun: () => void;
  onStop: () => void;
  onClear: (() => void) | null;
  terminal: ReactNode;
}) {
  // Lifecycle scripts the engine ran stream here too, with no PTY behind them.
  const outputOnly = busy && !state.interactive;
  return (
    <div className="flex h-full flex-col">
      {readOnlyNote === null && (
        <TerminalTabToolbar>
          {busy ? (
            <Button
              variant="outline-destructive"
              size="xs"
              onClick={onStop}
              disabled={state.cancelling}
            >
              <Square />
              {state.cancelling ? "Stopping…" : "Stop"}
            </Button>
          ) : (
            <SimpleTooltip tip={runDisabledReason}>
              <Button
                size="xs"
                onClick={onRun}
                disabled={runDisabledReason !== undefined}
              >
                <Play />
                {state.status === "idle" ? "Run" : "Run again"}
              </Button>
            </SimpleTooltip>
          )}
        </TerminalTabToolbar>
      )}
      <div className="flex h-7 shrink-0 items-center gap-3 bg-muted/50 px-3">
        <SimpleTooltip whenTruncated tip={command}>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground select-text">
            <span className="opacity-50 select-none">$ </span>
            {command}
          </span>
        </SimpleTooltip>
        {outputOnly && (
          <span className="truncate text-xs text-muted-foreground">
            Output only: the CLI started this run.
          </span>
        )}
        <ScriptStatusBadgeView state={state} />
        {onClear && (
          <IconButton onClick={onClear} aria-label="Clear log">
            <Trash2 className="size-3.5" />
          </IconButton>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        {readOnlyNote !== null ? (
          <CenteredMessage className="px-3 text-center">
            {readOnlyNote}
          </CenteredMessage>
        ) : state.status === "idle" ? (
          <CenteredMessage className="px-3">
            No runs yet. Press Run to start.
          </CenteredMessage>
        ) : (
          <>
            {terminal}
            {state.status === "starting" && !state.hasOutput && (
              <div className="pointer-events-none absolute top-1 left-3 font-mono text-xs text-muted-foreground">
                Starting…
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
