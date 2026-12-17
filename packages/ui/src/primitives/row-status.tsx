import { Check, Loader2, X } from "lucide-react";
import { cn } from "../lib/utils.ts";

export type RowStatus =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "done" }
  | { kind: "error"; message: string; error: unknown };

interface RowStatusBadgeProps {
  status: RowStatus;
  labels: { running: string; done: string; error: string };
  className?: string;
}

export function RowStatusBadge({
  status,
  labels,
  className,
}: RowStatusBadgeProps) {
  if (status.kind === "running") {
    return (
      <Loader2
        aria-label={labels.running}
        className={cn(
          "size-4 shrink-0 animate-spin text-muted-foreground",
          className,
        )}
      />
    );
  }
  if (status.kind === "done") {
    return (
      <Check
        aria-label={labels.done}
        className={cn("size-4 shrink-0 text-emerald-500", className)}
      />
    );
  }
  if (status.kind === "error") {
    return (
      <X
        aria-label={labels.error}
        className={cn("size-4 shrink-0 text-destructive", className)}
      />
    );
  }
  return null;
}
