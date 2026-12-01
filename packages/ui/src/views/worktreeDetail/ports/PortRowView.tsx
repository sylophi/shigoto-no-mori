import { useState, type ReactNode } from "react";
import { Pencil, X } from "lucide-react";
import type { CustomPort, WorktreePort } from "@shigomori/contracts/schemas";
import { Button } from "../../../primitives/button.tsx";
import { RowTag } from "../../../primitives/row-tag.tsx";
import { StatusDot } from "../../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { cn } from "../../../lib/utils.ts";
import { OpenLocalhostButtonView } from "./OpenLocalhostButtonView.tsx";
import { PortFormView } from "./PortFormView.tsx";

const SOURCE_LABEL: Record<WorktreePort["source"], string> = {
  pool: "port-pool",
  custom: "Custom",
};

export function PortRowView({
  entry,
  taken,
  remote,
  deviceLabel,
  onUpdate,
  onRemove,
  plain = false,
  forward,
}: {
  entry: WorktreePort;
  taken: readonly WorktreePort[];
  remote: boolean;
  deviceLabel: string;
  // Only for a custom entry, with command access on the host.
  onUpdate?: (next: CustomPort) => Promise<unknown>;
  onRemove?: () => void;
  plain?: boolean;
  forward?: ReactNode;
}) {
  const { port, label, source, listening } = entry;
  const [editing, setEditing] = useState(false);
  // Under a remote scope Open means the local end, in the forward band. A
  // client that can't forward (the browser) has no local end to open.
  const where = remote ? `on ${deviceLabel}` : "here";

  return (
    <li
      className={cn(
        "overflow-hidden",
        plain ? "-mx-3" : "rounded-lg border border-border bg-card",
      )}
    >
      {editing && onUpdate !== undefined ? (
        <PortFormView
          initial={{ port, label }}
          taken={taken}
          onSubmit={onUpdate}
          onDone={() => setEditing(false)}
          className="px-3 py-2"
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <SimpleTooltip
            tip={
              listening
                ? `A server is listening ${where}`
                : `Nothing is listening ${where} right now`
            }
          >
            <StatusDot
              tone={listening ? "emerald" : "slate"}
              pulse={listening}
              className={cn(!listening && "opacity-40")}
            />
          </SimpleTooltip>
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn(
                "truncate text-sm font-medium",
                label === undefined && "font-mono tabular",
              )}
            >
              {label ?? port}
            </span>
            {label !== undefined && (
              <span className="tabular font-mono text-xs text-muted-foreground">
                {port}
              </span>
            )}
            <RowTag>{SOURCE_LABEL[source]}</RowTag>
          </div>

          <div className="ml-auto flex items-center gap-0.5">
            {!remote && <OpenLocalhostButtonView port={port} />}
            {onUpdate !== undefined && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Edit port ${port}`}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setEditing(true)}
              >
                <Pencil />
              </Button>
            )}
            {onRemove !== undefined && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Remove port ${port}`}
                className="text-muted-foreground hover:text-foreground"
                onClick={onRemove}
              >
                <X />
              </Button>
            )}
          </div>
        </div>
      )}

      {forward}
    </li>
  );
}

export function forwardBandClass(plain: boolean): string {
  return plain
    ? // The header's px-3, the dot and its gap-x-3: under the label.
      "pr-3 pb-1.5 pl-7.5"
    : "border-t border-border bg-muted/40 px-3 py-1.5";
}
