import type { ReactNode } from "react";
import { peerReadOnlyNote } from "../../lib/commandAccessCopy.ts";
import { cn } from "../../lib/utils.ts";

export function PeerOfflineNoteView({
  label,
  dialing,
  outdated,
}: {
  label: string;
  dialing: boolean;
  outdated: string | null;
}) {
  return (
    <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 select-text dark:text-amber-300">
      {outdated ??
        (dialing
          ? `${label} is on, but this window hasn't connected to it yet. Its settings load once the connection is up.`
          : `${label} is offline. Its settings live on that device and load when it reconnects.`)}
    </p>
  );
}

export function PeerReadOnlyNoteView({ label }: { label: string }) {
  return (
    <p className="rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground select-text">
      {peerReadOnlyNote(label)}
    </p>
  );
}

export function PeerSettingsLoadingView() {
  return <p className="text-sm text-muted-foreground">Loading…</p>;
}

export function PeerVersionLineView({ appVersion }: { appVersion: string }) {
  return appVersion === "" ? (
    <span className="text-muted-foreground">Not reported yet</span>
  ) : (
    `v${appVersion}`
  );
}

// Inert as a whole rather than disabled row by row: a read-only visitor
// still needs them readable.
export function DeviceTogglesView({
  readOnly,
  note,
  saveError,
  children,
}: {
  readOnly: boolean;
  note: ReactNode;
  saveError: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      {note}
      <div inert={readOnly} className={cn(readOnly && "opacity-60")}>
        {children}
      </div>
      {saveError}
    </>
  );
}
