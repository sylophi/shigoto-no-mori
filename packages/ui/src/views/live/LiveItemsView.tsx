import type { ReactNode } from "react";
import {
  Cable,
  Loader2,
  PanelBottomOpen,
  RefreshCw,
  RotateCw,
  Settings2,
  Square,
  SquareTerminal,
  X,
} from "lucide-react";
import type { AgentSession } from "@shigomori/contracts/schemas";
import { DeviceGlyphView } from "../shared/DeviceGlyphView.tsx";
import { Button } from "../../primitives/button.tsx";
import { RelativeDate } from "../../primitives/relative-date.tsx";
import {
  StatusDot,
  TONE_TEXT,
  type StatusTone,
} from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { useNow } from "../../hooks/useNow.ts";
import { needView } from "../../lib/agentNeeds.ts";
import { pluralize } from "@shigomori/contracts/words";
import { cn } from "../../lib/utils.ts";
import { OpenLocalhostButtonView } from "../worktreeDetail/ports/OpenLocalhostButtonView.tsx";

function uptime(since: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return "just started";
  if (minutes < 60) return `up ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return minutes % 60 ? `up ${hours}h ${minutes % 60}m` : `up ${hours}h`;
  }
  return `up ${Math.floor(hours / 24)}d`;
}

function UptimeView({ since }: { since: number }) {
  const now = useNow();
  return (
    <SimpleTooltip tip={`Started ${new Date(since).toLocaleString()}`}>
      <span className="tabular">{uptime(since, now)}</span>
    </SimpleTooltip>
  );
}

export function DeviceNameView({
  icon,
  name,
}: {
  icon: DeviceIcon;
  name: string;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <DeviceGlyphView icon={icon} className="size-3.5" />
      <SimpleTooltip whenTruncated tip={name}>
        <span className="truncate">{name}</span>
      </SimpleTooltip>
    </span>
  );
}

export function AgentItemView({ session }: { session: AgentSession }) {
  const { Icon, sentence, text } = needView(session);
  return (
    <LiveBlockView
      mark={<Icon aria-hidden className={cn("size-4", TONE_TEXT.amber)} />}
      title={
        <>
          <span className={cn("shrink-0 font-medium", TONE_TEXT.amber)}>
            {sentence}
            {text && ":"}
          </span>
          {text && (
            <SimpleTooltip whenTruncated tip={text}>
              <span className="min-w-0 truncate">{text}</span>
            </SimpleTooltip>
          )}
        </>
      }
      status={<RelativeDate date={new Date(session.at).toISOString()} />}
    />
  );
}

export function ScriptItemView({
  label,
  mono,
  since,
  readOnlyNote,
  onOutput,
  restart,
  stopping,
  onStop,
}: {
  label: string;
  mono: boolean;
  since: number;
  readOnlyNote: string | null;
  onOutput: () => void;
  restart: { pending: boolean; onClick: () => void } | null;
  stopping: boolean;
  onStop: () => void;
}) {
  const busy = stopping || (restart?.pending ?? false);
  return (
    <LiveBlockView
      mark={<StatusDot tone="emerald" pulse />}
      title={
        <SimpleTooltip whenTruncated tip={label}>
          <span
            className={cn("min-w-0 truncate font-medium", mono && "font-mono")}
          >
            {label}
          </span>
        </SimpleTooltip>
      }
      status={<UptimeView since={since} />}
      detail={
        readOnlyNote === null ? undefined : (
          <SimpleTooltip tip={readOnlyNote}>
            <span>Read-only</span>
          </SimpleTooltip>
        )
      }
      actions={
        readOnlyNote === null && (
          <>
            <Button size="sm" variant="ghost" onClick={onOutput}>
              <SquareTerminal />
              Output
            </Button>
            {restart && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={restart.onClick}
              >
                <RotateCw className={cn(restart.pending && "animate-spin")} />
                {restart.pending ? "Restarting…" : "Restart"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost-destructive"
              disabled={busy}
              onClick={onStop}
            >
              {stopping ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Square className="size-3 fill-current" />
              )}
              {stopping ? "Stopping…" : "Stop"}
            </Button>
          </>
        )
      }
    />
  );
}

export function TerminalItemView({
  label,
  since,
  onOpen,
  closing,
  onClose,
}: {
  label: string;
  since: number;
  onOpen: () => void;
  closing: boolean;
  onClose: () => void;
}) {
  return (
    <LiveBlockView
      mark={
        <SquareTerminal aria-hidden className="size-4 text-muted-foreground" />
      }
      title={<span className="min-w-0 truncate font-medium">{label}</span>}
      status={<UptimeView since={since} />}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={onOpen}>
            <PanelBottomOpen />
            Open
          </Button>
          <Button
            size="sm"
            variant="ghost-destructive"
            disabled={closing}
            onClick={onClose}
          >
            {closing ? <Loader2 className="animate-spin" /> : <X />}
            {closing ? "Closing…" : "Close"}
          </Button>
        </>
      }
    />
  );
}

export function MirrorStreamItemView({
  peer,
  since,
}: {
  peer: ReactNode;
  since: number;
}) {
  return (
    <LiveBlockView
      mark={
        <RefreshCw aria-hidden className={cn("size-4", TONE_TEXT.emerald)} />
      }
      title={
        <>
          <span className="shrink-0">Mirrored from</span>
          {peer}
        </>
      }
      status={<UptimeView since={since} />}
    />
  );
}

export function MirrorSessionItemView({
  peer,
  tone,
  spinning,
  label,
  detail,
  onManage,
  dialog,
}: {
  peer: ReactNode;
  tone: StatusTone;
  spinning: boolean;
  label: string;
  detail: string | undefined;
  onManage: (() => void) | undefined;
  dialog: ReactNode;
}) {
  return (
    <>
      <LiveBlockView
        mark={
          <RefreshCw
            aria-hidden
            className={cn(
              "size-4",
              TONE_TEXT[tone],
              spinning && "animate-spin",
            )}
          />
        }
        title={
          <>
            <span className="shrink-0">Mirrored to</span>
            {peer}
          </>
        }
        status={<span className={TONE_TEXT[tone]}>{label}</span>}
        actions={
          <Button
            size="sm"
            variant="ghost"
            disabled={onManage === undefined}
            onClick={onManage}
          >
            <Settings2 />
            Manage
          </Button>
        }
        detail={detail || undefined}
      />
      {dialog}
    </>
  );
}

export function ForwardItemView({
  localPort,
  remotePort,
  connCount,
  onChangePort,
  stopping,
  onStop,
  dialog,
}: {
  localPort: number;
  remotePort: number;
  connCount: number;
  onChangePort: (() => void) | null;
  stopping: boolean;
  onStop: () => void;
  dialog: ReactNode;
}) {
  return (
    <>
      <LiveBlockView
        mark={<Cable aria-hidden className="size-4 text-muted-foreground" />}
        title={
          <span className="min-w-0 truncate font-mono font-medium">
            localhost:{localPort}
          </span>
        }
        status={
          <SimpleTooltip
            tip={
              connCount > 0
                ? pluralize(connCount, "open connection")
                : "Nothing connected right now"
            }
          >
            <span className={cn("tabular", connCount > 0 && TONE_TEXT.emerald)}>
              {connCount > 0 ? `${connCount} open` : "idle"}
            </span>
          </SimpleTooltip>
        }
        actions={
          <>
            <OpenLocalhostButtonView port={localPort} />
            {onChangePort && (
              <Button size="sm" variant="ghost" onClick={onChangePort}>
                <Settings2 />
                Change port
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost-destructive"
              disabled={stopping}
              onClick={onStop}
            >
              {stopping ? <Loader2 className="animate-spin" /> : <X />}
              {stopping ? "Stopping…" : "Stop"}
            </Button>
          </>
        }
        detail={
          remotePort !== localPort ? (
            <span className="shrink-0">
              from <span className="font-mono">{remotePort}</span>
            </span>
          ) : undefined
        }
      />
      {dialog}
    </>
  );
}

function LiveBlockView({
  mark,
  title,
  status,
  actions,
  detail,
}: {
  mark: ReactNode;
  title: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-lg bg-muted/40 px-3 py-2.5 text-sm">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-4 shrink-0 items-center justify-center">
          {mark}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {title}
        </span>
        {status && (
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            {status}
          </span>
        )}
      </div>
      {(actions || detail) && (
        <div className="-ml-2 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 pl-6.5 phone:ml-0 phone:pl-0">
          {actions && (
            <span className="flex items-center gap-1 phone:grid phone:w-full phone:auto-cols-fr phone:grid-flow-col">
              {actions}
            </span>
          )}
          {detail && (
            <span className="ml-auto flex min-w-0 items-center gap-1 truncate pl-2 text-xs text-muted-foreground phone:ml-0 phone:pl-0">
              {detail}
            </span>
          )}
        </div>
      )}
    </li>
  );
}
