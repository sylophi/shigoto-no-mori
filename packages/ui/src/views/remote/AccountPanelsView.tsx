import type { ReactNode } from "react";
import { CloudOff, MonitorSmartphone, type LucideIcon } from "lucide-react";
import { ACCOUNT_ENV } from "@shigomori/contracts/accountServiceConfig";
import { EmptyPanel } from "../../primitives/empty-panel.tsx";
import { viewerOs } from "../../lib/platform.ts";

const CREDENTIAL_STORE =
  viewerOs === "windows"
    ? "Enrollment stores a device credential only your Windows account can read."
    : "Enrollment stores a device credential in your OS keychain.";

export function AccountLoadingView() {
  return <p className="text-xs text-muted-foreground/70">Loading&hellip;</p>;
}

export function SignedOutPanelView({
  desktop,
  signIn,
}: {
  desktop: boolean;
  signIn: ReactNode;
}) {
  return (
    <StatePanel
      icon={MonitorSmartphone}
      title="Your other devices go here."
      action={signIn}
    >
      <p className="max-w-sm text-xs">
        Sign in and every device on the account shows up in your sidebar,
        worktrees and all.{" "}
        {desktop
          ? CREDENTIAL_STORE
          : "This browser enrolls as a device of its own."}
      </p>
    </StatePanel>
  );
}

function StatePanel({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <EmptyPanel>
      <div className="flex flex-col items-center gap-3">
        <Icon aria-hidden className="size-6 text-muted-foreground/60" />
        <div className="flex flex-col gap-1">
          <p className="font-medium text-foreground">{title}</p>
          {children}
        </div>
        {action}
      </div>
    </EmptyPanel>
  );
}

// The .env.local hint is dev only: a packaged build reads the account
// service from its build environment alone.
export function NotConfiguredPanelView({
  isDev,
  desktop,
}: {
  isDev: boolean;
  desktop: boolean;
}) {
  return (
    <StatePanel icon={CloudOff} title="Device sync isn't set up in this build.">
      <p className="max-w-sm text-xs">
        The account service settings{" "}
        <code className="font-mono">{ACCOUNT_ENV.hubUrl}</code>,{" "}
        <code className="font-mono">{ACCOUNT_ENV.app}</code> and{" "}
        <code className="font-mono">{ACCOUNT_ENV.publishableKey}</code> are
        missing, so sign-in is unavailable and other devices can't appear here.
      </p>
      {isDev && (
        <p className="max-w-sm text-xs">
          Dev builds read them from a{" "}
          <code className="font-mono">.env.local</code> in the checkout the app
          was started from (or the launch environment). Add the file and restart{" "}
          {desktop ? "the app" : "the dev server"}.
        </p>
      )}
    </StatePanel>
  );
}
