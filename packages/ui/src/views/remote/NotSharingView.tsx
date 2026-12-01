import type { ReactNode } from "react";
import { CenteredMessage } from "../../primitives/centered-message.tsx";

export function NotSharingView({
  label,
  action,
}: {
  label: string;
  action: ReactNode;
}) {
  return (
    <CenteredMessage className="flex-col gap-3">
      {`${label} isn't sharing with other devices.`}
      {action}
    </CenteredMessage>
  );
}
