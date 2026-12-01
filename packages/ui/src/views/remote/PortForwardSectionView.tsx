import { KEYS } from "../../lib/keys.ts";
import { useState } from "react";
import {
  Cable,
  ExternalLink as ExternalLinkIcon,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { parsePortNumber } from "@shigomori/contracts/schemas";
import { Button } from "../../primitives/button.tsx";
import { Chip, ChipButton } from "../../primitives/chip-button.tsx";
import { ExternalLink } from "../../primitives/external-link.tsx";
import { Input } from "../../primitives/input.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { PortForwardSummary } from "@shigomori/contracts/modules/portForward";
import { pluralize } from "@shigomori/contracts/words";

export function PortForwardSectionView({
  canStart,
  forwards,
  startPending,
  onStart,
  stopPending,
  onStop,
}: {
  canStart: boolean;
  forwards: readonly PortForwardSummary[];
  startPending: boolean;
  onStart: (remotePort: number, done: () => void) => void;
  stopPending: boolean;
  onStop: (forwardId: string) => void;
}) {
  const [port, setPort] = useState("");
  const [adding, setAdding] = useState(false);
  const parsedPort = parsePortNumber(port);

  function close(): void {
    setAdding(false);
    setPort("");
  }

  // Clear draft when grant is revoked so a later re-grant doesn't reopen and
  // steal focus.
  if (!canStart && (adding || port !== "")) close();

  // Keep rendering live forwards when canStart is false so local listeners can
  // still be stopped.
  if (!canStart && forwards.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <SimpleTooltip tip="Port forwards">
        <Cable
          aria-label="Port forwards"
          className="size-3.5 shrink-0 text-muted-foreground/50"
        />
      </SimpleTooltip>
      {forwards.map((forward) => (
        <Chip key={forward.forwardId} className="gap-0.5 pr-0.5">
          <ExternalLink
            href={`http://localhost:${forward.localPort}`}
            errorTitle="Couldn't open the forwarded port"
            className="inline-flex items-center gap-1 font-mono no-underline hover:underline"
          >
            localhost:{forward.localPort}
            <span aria-hidden className="text-muted-foreground/60">
              →
            </span>
            {forward.remotePort}
            <ExternalLinkIcon
              aria-hidden
              className="size-3 text-muted-foreground/60"
            />
          </ExternalLink>
          {forward.connCount > 0 && (
            <SimpleTooltip
              tip={pluralize(forward.connCount, "open connection")}
            >
              <span className="tabular ml-1 text-3xs text-muted-foreground/70">
                {forward.connCount}
              </span>
            </SimpleTooltip>
          )}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`Stop forwarding port ${forward.remotePort}`}
            className="size-5 text-muted-foreground"
            disabled={stopPending}
            onClick={() => onStop(forward.forwardId)}
          >
            <X />
          </Button>
        </Chip>
      ))}
      {canStart &&
        (adding ? (
          <form
            className="inline-flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (parsedPort !== undefined) {
                onStart(parsedPort, close);
              }
            }}
          >
            <Input
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the field only exists because the user just asked for it, so moving the caret here is the point of the click
              autoFocus
              type="number"
              disabled={startPending}
              min={1}
              max={65535}
              value={port}
              onChange={(event) => setPort(event.target.value)}
              onKeyDown={(event) => {
                // Disable Escape while pending so a late success callback can't
                // close a reopened field.
                if (event.key === "Escape" && !startPending) {
                  event.preventDefault();
                  close();
                }
              }}
              placeholder="Remote port"
              aria-label="Remote port to forward"
              className="h-6 w-28 [appearance:textfield] px-2 text-xs [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <Button
              type="submit"
              keys={KEYS.enter}
              size="xs"
              variant="secondary"
              disabled={startPending || parsedPort === undefined}
            >
              {startPending ? <Loader2 className="animate-spin" /> : "Forward"}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={startPending}
              onClick={close}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <ChipButton onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-3" />
            Forward a port
          </ChipButton>
        ))}
    </div>
  );
}
