import { useAccountStatus } from "@/hooks/account/useAccount";
import { useHasLocalHost } from "@/lib/localHost";
import { ClerkSignInButton } from "@/components/account/ClerkSignInButton";
import {
  AccountLoadingView,
  NotConfiguredPanelView,
  SignedOutPanelView,
} from "@shigomori/ui/views/remote/AccountPanelsView.tsx";
import { DeviceRegistry } from "./DeviceRegistry";
import { useApi } from "@/lib/runtime/pageApi";

export function AccountSection() {
  const api = useApi();
  const hasLocalHost = useHasLocalHost();
  const { data: status } = useAccountStatus();
  if (status === undefined) return <AccountLoadingView />;
  if (!status.configured) {
    return <NotConfiguredPanelView isDev={api.isDev} desktop={hasLocalHost} />;
  }
  if (!status.signedIn) {
    return (
      <SignedOutPanelView
        desktop={hasLocalHost}
        signIn={<ClerkSignInButton />}
      />
    );
  }
  return <DeviceRegistry accountId={status.accountId} />;
}
