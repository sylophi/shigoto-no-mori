// No words but the step names: the marks and the counts say the rest.
import { Children, type ReactNode } from "react";
import { AlertTriangle, Check, TreeDeciduous } from "lucide-react";
import type { MigrationProgress } from "@shigomori/contracts/schemas/migration";
import { Button } from "../../primitives/button.tsx";
import { ProgressBar } from "../../primitives/progress-bar.tsx";
import {
  type StatusTone,
  TONE_FILL,
  TONE_MARK,
} from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { migrationEnded } from "./migrationEnded.ts";

type StepState = "waiting" | "running" | "done" | "stuck";

const TONE: Record<StepState, StatusTone> = {
  waiting: "slate",
  running: "sky",
  done: "emerald",
  stuck: "amber",
};

export function MigrationView({
  migration,
  onContinue,
  onRetry,
  retrying,
  retried,
}: {
  migration: MigrationProgress;
  onContinue: () => void;
  onRetry: () => void;
  retrying: boolean;
  retried: boolean;
}) {
  const { import: imported, worktrees } = migration;
  const { canContinue } = migrationEnded(migration);
  const retry = (
    <Button size="sm" variant="outline" disabled={retrying} onClick={onRetry}>
      Retry
    </Button>
  );
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-8">
      <div className="w-full max-w-lg">
        <div className="mb-6 flex items-center gap-3 px-3">
          <TreeDeciduous className="size-6 text-muted-foreground/70" />
          <h1 className="text-xl font-medium tracking-tight">Moving to 3.0</h1>
        </div>
        <ol className="space-y-1">
          {imported !== null && (
            <StepRow label="Projects and settings" state={imported.state}>
              {imported.state === "stuck" && (
                <>
                  {imported.reason !== undefined && (
                    <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground select-text">
                      {imported.reason}
                    </p>
                  )}
                  <div className="flex items-center justify-end">{retry}</div>
                </>
              )}
            </StepRow>
          )}
          {worktrees !== null && (
            <StepRow
              label="Worktrees"
              state={worktrees.state}
              trailing={
                worktrees.total > 0 && (
                  <span className="tabular shrink-0 text-xs text-muted-foreground">
                    {worktrees.moved} of {worktrees.total}
                  </span>
                )
              }
            >
              {worktrees.state === "running" && worktrees.total > 0 && (
                <div className="space-y-1.5">
                  <ProgressBar
                    ratio={Math.min(
                      (worktrees.moved + worktrees.stuck.length) /
                        worktrees.total,
                      1,
                    )}
                    label="Worktrees"
                    track="h-1"
                  />
                  {worktrees.current !== null && (
                    <SimpleTooltip whenTruncated tip={worktrees.current}>
                      <div className="truncate font-mono text-xs text-muted-foreground">
                        {worktrees.current}
                      </div>
                    </SimpleTooltip>
                  )}
                </div>
              )}
              {worktrees.stuck.length > 0 && (
                <ul className="space-y-0.5">
                  {worktrees.stuck.map(({ name, reason }) => (
                    <li key={name}>
                      <SimpleTooltip whenTruncated tip={`${name}: ${reason}`}>
                        <div className="truncate text-xs">
                          <span className="font-mono">{name}</span>
                          <span className="ml-2 text-muted-foreground">
                            {reason}
                          </span>
                        </div>
                      </SimpleTooltip>
                    </li>
                  ))}
                </ul>
              )}
              {worktrees.state === "stuck" && (
                <div className="flex items-center justify-end gap-3">
                  {retried && (
                    <span className="text-xs text-muted-foreground">
                      Still stuck after the retry.
                    </span>
                  )}
                  {retry}
                </div>
              )}
            </StepRow>
          )}
        </ol>
        {canContinue && (
          <div className="mt-6 flex justify-end px-3">
            <Button size="sm" onClick={onContinue}>
              Continue
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function StepRow({
  label,
  state,
  trailing,
  children,
}: {
  label: string;
  state: StepState;
  trailing?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li
      className={cn(
        "rounded-lg px-3 py-2",
        state === "running" && TONE_FILL.sky,
        state === "stuck" && TONE_FILL.amber,
      )}
    >
      <div className="flex min-h-7 items-center gap-3 text-sm">
        <StepMark state={state} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate font-medium",
            state === "waiting" && "text-muted-foreground",
          )}
        >
          {label}
        </span>
        {trailing}
      </div>
      {Children.toArray(children).length > 0 && (
        <div className="mt-2 space-y-2 pl-7">{children}</div>
      )}
    </li>
  );
}

function StepMark({ state }: { state: StepState }) {
  const word = <span className="sr-only">{state}</span>;
  if (state === "done" || state === "stuck") {
    const Icon = state === "done" ? Check : AlertTriangle;
    return (
      <span className={cn("flex size-4 shrink-0", TONE_MARK[TONE[state]])}>
        <Icon aria-hidden className="m-auto size-3.5" />
        {word}
      </span>
    );
  }
  if (state === "running") {
    return (
      <span className="relative flex size-4 shrink-0">
        <span
          aria-hidden
          className="absolute inset-0 animate-ping rounded-full bg-sky-500/40"
        />
        <span
          aria-hidden
          className="relative m-auto size-2 rounded-full bg-sky-500"
        />
        {word}
      </span>
    );
  }
  return (
    <span className="flex size-4 shrink-0">
      <span
        aria-hidden
        className="m-auto size-2 rounded-full bg-muted-foreground/30"
      />
      {word}
    </span>
  );
}
