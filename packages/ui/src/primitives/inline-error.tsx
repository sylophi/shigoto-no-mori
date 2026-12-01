import { Button } from "./button.tsx";
import { CopyButton } from "./copy-button.tsx";
import { ModalShell } from "./modal-shell.tsx";
import { useIsTruncated } from "../hooks/useIsTruncated.ts";
import { cn } from "../lib/utils.ts";
import { createExternalStore, useExternalStore } from "../lib/externalStore.ts";

interface ErrorDetails {
  title: string;
  message: string;
}

// Mounted at the root: a toast can time out while its dialog is still
// being read.
const details = createExternalStore<ErrorDetails | null>(null);

const LAYOUT = {
  line: { row: "items-baseline gap-2", text: "truncate" },
  multiline: {
    row: "flex-col items-start gap-1",
    text: "line-clamp-3 whitespace-pre-wrap wrap-anywhere",
  },
} as const;

interface InlineErrorProps {
  message: string;
  // What failed, since the message alone is often a bare git line.
  title: string;
  multiline?: boolean;
  className?: string;
}

export function InlineError({
  message,
  title,
  multiline = false,
  className,
}: InlineErrorProps) {
  const [textRef, overflowing] = useIsTruncated<HTMLSpanElement>(message);
  const layout = LAYOUT[multiline ? "multiline" : "line"];
  // One line collapses the breaks, so the rest would read as part of the first.
  const clipped = overflowing || (!multiline && message.trim().includes("\n"));

  return (
    <span className={cn("flex min-w-0", layout.row, className)}>
      <span
        ref={textRef}
        className={cn("max-w-full min-w-0 select-text", layout.text)}
      >
        {message}
      </span>
      {clipped && (
        <button
          type="button"
          onClick={() => details.publish({ title, message })}
          className="shrink-0 font-medium underline underline-offset-2 hover:text-foreground"
        >
          Details
        </button>
      )}
    </span>
  );
}

export function ErrorDetailsHost() {
  const current = useExternalStore(details);
  if (!current) return null;
  const close = () => details.publish(null);
  return (
    <ModalShell
      label={current.title}
      onClose={close}
      popoverClassName="max-w-2xl"
    >
      <div className="flex min-h-0 flex-col gap-3 p-5">
        <div className="group/copy flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-base font-semibold">
            {current.title}
          </h2>
          <CopyButton value={current.message} label="Copy error" />
        </div>
        <pre className="overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap select-text">
          {current.message}
        </pre>
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- a dialog opened by a click should take focus
            autoFocus
            onClick={close}
          >
            Close
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}
