import type { ReactNode } from "react";
import {
  Loader2,
  type LucideIcon,
  RefreshCw,
  ScrollText,
  Sparkles,
} from "lucide-react";
import { releaseVersionOf } from "@shigomori/contracts/releaseVersions";
import type { UpdaterState } from "@shigomori/contracts/schemas";
import { Button } from "../../primitives/button.tsx";
import { ConfirmDestructiveButton } from "../../primitives/confirm-destructive-button.tsx";
import { SectionHeading } from "../../primitives/section-heading.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { peerReadOnlyNote } from "../../lib/commandAccessCopy.ts";
import { UpdaterStatusLineView } from "./UpdaterStatusLineView.tsx";

export function BuildVersionLineView({
  version,
  commit,
}: {
  version: string;
  commit: string;
}) {
  return (
    <>
      {releaseVersionOf(version) === "" ? version : `v${version}`}{" "}
      <span className="text-muted-foreground">({commit})</span>
    </>
  );
}

export function VersionSectionView({
  version,
  canCommand,
  deviceLabel,
  state,
  isError,
  onRetry,
  onCheck,
  onOpenChangelog,
  restart,
  changelog,
}: {
  version: ReactNode;
  canCommand: boolean;
  deviceLabel: string;
  state: UpdaterState | null;
  isError: boolean;
  onRetry: () => void;
  onCheck: () => void;
  onOpenChangelog: (which: "news" | "all") => void;
  restart: ReactNode;
  changelog: ReactNode;
}) {
  const kind = state?.kind ?? "idle";
  const ready = state?.kind === "ready" ? state : null;
  const busy = kind === "checking" || kind === "downloading";
  const blockedTip = canCommand ? undefined : peerReadOnlyNote(deviceLabel);
  const unavailable = state === null && isError;

  return (
    <section className="space-y-3">
      <SectionHeading className="mb-1">Version</SectionHeading>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="font-mono text-sm select-text">{version}</div>
          <div className="flex flex-wrap items-center gap-2">
            {ready && (
              <ChangelogButtonView
                icon={Sparkles}
                label="See what's new"
                onOpen={() => onOpenChangelog("news")}
              />
            )}
            <ChangelogButtonView
              icon={ScrollText}
              label="Changelog"
              onOpen={() => onOpenChangelog("all")}
            />
            {kind === "unsupported" ? null : unavailable ? (
              <Button variant="outline" size="sm" onClick={onRetry}>
                <RefreshCw />
                Try again
              </Button>
            ) : ready ? (
              restart
            ) : (
              <SimpleTooltip tip={blockedTip}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !canCommand}
                  onClick={onCheck}
                >
                  {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                  {kind === "checking" ? "Checking…" : "Check for updates"}
                </Button>
              </SimpleTooltip>
            )}
          </div>
        </div>
        <div className="-mt-1 flex flex-wrap items-baseline gap-x-2 text-xs">
          {unavailable ? (
            <span className="text-muted-foreground">
              Couldn&apos;t read the update status.
            </span>
          ) : (
            <UpdaterStatusLineView state={state} />
          )}
        </div>
      </div>
      {changelog}
    </section>
  );
}

export function ChangelogButtonView({
  icon: Icon,
  label,
  onOpen,
}: {
  icon: LucideIcon;
  label: string;
  onOpen: () => void;
}) {
  return (
    <Button variant="ghost" size="sm" onClick={onOpen}>
      <Icon />
      {label}
    </Button>
  );
}

// A remote restart ends a session someone else may be using, so it asks
// twice. The local one has the busy dialog.
export function RestartToUpdateButtonView({
  version,
  canCommand,
  deviceLabel,
  armed,
  pending,
  restarting,
  onClick,
}: {
  version: string;
  canCommand: boolean;
  deviceLabel: string;
  armed: boolean;
  pending: boolean;
  restarting: boolean;
  onClick: () => void;
}) {
  return (
    <ConfirmDestructiveButton
      variant="default"
      armed={armed}
      pending={pending || restarting}
      pendingLabel="Restarting…"
      idleLabel={`Restart to update to v${version}`}
      icon={<RefreshCw />}
      disabledReason={canCommand ? undefined : peerReadOnlyNote(deviceLabel)}
      onClick={onClick}
    />
  );
}
