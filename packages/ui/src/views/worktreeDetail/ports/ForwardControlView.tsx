// The switch doesn't wait for a server: a forward to an idle port stays on
// and reaches the server once one comes up. Failures land under the band, not
// in a toast, since the fix (another local port) is right here.
import { useRef, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { digitsOnly, parsePortNumber } from "@shigomori/contracts/schemas";
import { Input } from "../../../primitives/input.tsx";
import { TONE_TEXT } from "../../../primitives/status-dot.tsx";
import { Switch } from "../../../primitives/switch.tsx";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import { cn } from "../../../lib/utils.ts";
import { OpenLocalhostButtonView } from "./OpenLocalhostButtonView.tsx";
import { peerReadOnlyNote } from "../../../lib/commandAccessCopy.ts";

export function ForwardControlView({
  deviceLabel,
  remotePort,
  localPort,
  live,
  pending,
  connCount,
  listening,
  granted,
  error,
  onLocalPort,
  onToggle,
  className,
}: {
  deviceLabel: string;
  remotePort: number;
  // Where the listener is bound while live, the remembered preference
  // while off.
  localPort: number;
  live: boolean;
  pending: "start" | "stop" | "move" | null;
  connCount: number;
  listening: boolean;
  // A live forward can always be switched off (a local act), but switching
  // one on opens a grant-gated conn over there.
  granted: boolean;
  error: string | null;
  onLocalPort: (port: number) => void;
  onToggle: (on: boolean) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Escape's blur fires commit synchronously, before the state reset lands:
  // this flag tells that blur to drop the draft.
  const abandoning = useRef(false);
  const shown = draft ?? String(localPort);

  const commit = () => {
    const abandoned = abandoning.current;
    abandoning.current = false;
    if (draft === null || abandoned) return;
    setDraft(null);
    const next = parsePortNumber(draft);
    if (next === undefined || next === localPort) return;
    onLocalPort(next);
  };

  const switchTip = live || granted ? undefined : peerReadOnlyNote(deviceLabel);

  const state = describeState(
    pending,
    live ? { connCount } : undefined,
    listening,
  );

  return (
    <div
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5", className)}
    >
      <div className="tabular flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
        <span>
          {deviceLabel}:{remotePort}
        </span>
        <ArrowRight aria-hidden className="size-3 shrink-0 opacity-60" />
        <span aria-hidden>localhost:</span>
        <Input
          inputMode="numeric"
          value={shown}
          aria-label={`Local port for ${remotePort}`}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(digitsOnly(event.target.value))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              abandoning.current = true;
              setDraft(null);
              event.currentTarget.blur();
            }
          }}
          className={cn(
            "h-6 w-16 px-1.5 text-center font-mono text-xs text-foreground tabular",
            live && "font-medium",
          )}
        />
      </div>

      <div className="ml-auto flex items-center gap-2">
        <span
          className={cn(
            "text-xs",
            state.serving
              ? cn("font-medium", TONE_TEXT.emerald)
              : TONE_TEXT.slate,
          )}
        >
          {state.word}
        </span>
        {/* Fixed width, so the spinner standing in for the switch doesn't
            shift Open. */}
        <span className="flex w-8 shrink-0 items-center justify-center">
          {pending !== null ? (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
          ) : (
            <SimpleTooltip tip={switchTip}>
              <Switch
                checked={live}
                disabled={!live && !granted}
                aria-label={`Forward port ${remotePort}`}
                onCheckedChange={onToggle}
              />
            </SimpleTooltip>
          )}
        </span>
        {/* Held in place while off, so every row's switch lines up. */}
        <span className={cn(!live && "invisible")}>
          <OpenLocalhostButtonView port={localPort} />
        </span>
      </div>

      {error !== null && (
        <p className={cn("basis-full text-2xs leading-snug", TONE_TEXT.rose)}>
          {error}
        </p>
      )}
    </div>
  );
}

function describeState(
  pending: "start" | "stop" | "move" | null,
  forward: { connCount: number } | undefined,
  listening: boolean,
): { word: string; serving: boolean } {
  if (pending === "start") return { word: "Starting", serving: false };
  if (pending === "stop") return { word: "Stopping", serving: false };
  if (pending === "move") return { word: "Moving", serving: false };
  if (forward === undefined) return { word: "Off", serving: false };
  // Open conns outrank the liveness poll, which lags a server that just came
  // up. The engine counts a conn only once its far end opened.
  if (!listening && forward.connCount === 0) {
    return { word: "Waiting for a server", serving: false };
  }
  return {
    word:
      forward.connCount > 0
        ? `Forwarding, ${forward.connCount} open`
        : "Forwarding",
    serving: true,
  };
}
