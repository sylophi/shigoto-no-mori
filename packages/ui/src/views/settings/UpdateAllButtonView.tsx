import { RefreshCw } from "lucide-react";
import { ConfirmDestructiveButton } from "../../primitives/confirm-destructive-button.tsx";

// Its count can pass the tabs' update dots, which mark staged updates only:
// a device that hasn't fetched the release yet counts too.
export function UpdateAllButtonView({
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
      // DeviceTabBarView's trailing slot stretches it to the row's height.
      variant="default"
      size="xs"
      className="h-auto rounded-full px-2.5"
      armed={armed}
      pending={updating}
      pendingLabel="Updating…"
      idleLabel="Update all"
      icon={<RefreshCw aria-hidden />}
      onClick={onClick}
    />
  );
}
