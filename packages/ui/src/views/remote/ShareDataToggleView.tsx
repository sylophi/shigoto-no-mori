import { ToggleRowView } from "../shared/ToggleRowView.tsx";

export function ShareDataToggleView({
  on,
  disabled,
  onChange,
}: {
  on: boolean | undefined;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <ToggleRowView
      checked={on === true}
      onCheckedChange={onChange}
      disabled={disabled}
      label="Share with other devices"
      alone="access"
      description={
        on === false
          ? "Your other devices can't see anything on this machine."
          : "Your other devices can see this machine's projects and worktrees."
      }
    />
  );
}
