import { ToggleRowView } from "../shared/ToggleRowView.tsx";

export function KeepReachableToggleView({
  on,
  pending,
  onChange,
}: {
  on: boolean;
  pending: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <ToggleRowView
      checked={on}
      onCheckedChange={onChange}
      disabled={pending}
      label="Keep this device reachable"
      description="Starts Shigoto no Mori when you log in and relaunches it after a recoverable crash, so this device stays available to your account."
    />
  );
}
