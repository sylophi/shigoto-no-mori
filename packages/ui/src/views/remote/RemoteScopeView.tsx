import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { CenteredMessage } from "../../primitives/centered-message.tsx";
import { ConfirmDestructiveButton } from "../../primitives/confirm-destructive-button.tsx";

export function RemoteScopeFrameView({
  banner,
  children,
}: {
  banner: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {banner}
      {/* Kept mounted whether or not the banner is up, so a blip doesn't
          remount the page. */}
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

export function UnreachableDeviceView({
  label,
  action,
}: {
  label: string;
  action: ReactNode;
}) {
  return (
    <CenteredMessage className="flex-col gap-3">
      {label}
      {action}
    </CenteredMessage>
  );
}

export function UnreachableBannerView({
  label,
  action,
}: {
  label: string;
  action: ReactNode;
}) {
  return (
    <ScopeBannerView action={action}>
      {label} Showing the last state it sent.
    </ScopeBannerView>
  );
}

export function ScopeBannerView({
  action,
  children,
}: {
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-6 py-2 text-xs text-amber-700 dark:text-amber-300 phone:px-4">
      <span className="min-w-0 flex-1 select-text">{children}</span>
      {action}
    </div>
  );
}

export function UpdateDeviceButtonView({
  armed,
  updating,
  onClick,
}: {
  armed: boolean;
  updating: boolean;
  onClick: () => void;
}) {
  return (
    <ConfirmDestructiveButton
      variant="outline"
      armed={armed}
      pending={updating}
      pendingLabel="Updating…"
      idleLabel="Update"
      icon={<RefreshCw aria-hidden />}
      onClick={onClick}
    />
  );
}

export function OpenDevicesButtonView({
  desktop,
  onClick,
}: {
  desktop: boolean;
  onClick: () => void;
}) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      {desktop ? "Open account page" : "Open Devices"}
    </Button>
  );
}
