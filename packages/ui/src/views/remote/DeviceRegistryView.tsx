import type { ReactNode } from "react";
import { ErrorBanner } from "../../primitives/error-banner.tsx";
import { abbreviateId } from "../../lib/abbreviateId.ts";

export type RegistryList =
  | { state: "loading" }
  | { state: "failed"; message: string | null }
  | { state: "ready"; rows: ReactNode[] };

export function DeviceRegistryView({
  account,
  signOut,
  banner,
  self,
  list,
}: {
  account: ReactNode;
  signOut: ReactNode;
  banner: ReactNode;
  // Drawn from what the window knows, so its switches stay usable while
  // the hub is away.
  self: ReactNode;
  list: RegistryList;
}) {
  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {account}
        {signOut}
      </div>

      {banner}

      <ul className="divide-y divide-border">
        {self}
        {list.state === "ready" && list.rows}
      </ul>

      {list.state === "loading" ? (
        <p className="text-xs text-muted-foreground/70">
          Loading other devices&hellip;
        </p>
      ) : (
        list.state === "failed" &&
        list.message !== null && <ErrorBanner>{list.message}</ErrorBanner>
      )}
    </section>
  );
}

// A leaf, so Clerk's session churn re-renders one span and not the registry.
export function AccountIdentityView({
  person,
  accountId,
}: {
  person: string | null;
  accountId: string;
}) {
  return (
    <p className="text-xs text-muted-foreground">
      {person === null ? "Account" : "Signed in as"}{" "}
      <span className="font-medium text-foreground select-text">
        {person ?? abbreviateId(accountId)}
      </span>
    </p>
  );
}

export function SignInBannerView({
  children,
  signIn,
}: {
  children: ReactNode;
  signIn: ReactNode;
}) {
  return (
    <ErrorBanner className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <span className="min-w-0 flex-1 basis-64">{children}</span>
      {signIn}
    </ErrorBanner>
  );
}
