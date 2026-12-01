import { useSetDeviceName } from "@/hooks/account/useAccount";
import { DeviceNameFieldView } from "@shigomori/ui/views/remote/DeviceNameFieldView.tsx";

export function DeviceNameField({
  deviceId,
  onEditingChange,
  ...props
}: {
  deviceId: string;
  deviceName: string;
  label: string;
  editing: boolean;
  onEditingChange: (next: boolean) => void;
  className?: string;
}) {
  const setDeviceName = useSetDeviceName();
  return (
    <DeviceNameFieldView
      {...props}
      onEditingChange={onEditingChange}
      pending={setDeviceName.isPending}
      onRename={(name) =>
        setDeviceName.mutate(
          { deviceId, name },
          { onSuccess: () => onEditingChange(false) },
        )
      }
    />
  );
}
