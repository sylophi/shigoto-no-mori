import { ProjectIcon } from "@/components/shared/ProjectIcon";
import {
  type HostChip,
  DeviceHostsView,
} from "@shigomori/ui/views/remote/DeviceHostsView.tsx";

export function DeviceHosts({
  deviceId,
  chips,
  ...props
}: {
  deviceId: string;
  chips: readonly HostChip[];
  loading: boolean;
  cached: boolean;
}) {
  return (
    <DeviceHostsView
      {...props}
      chips={chips.map((chip) => ({
        ...chip,
        icon: (
          <ProjectIcon
            projectId={chip.projectId}
            name={chip.name}
            deviceId={deviceId}
            className="size-3"
          />
        ),
      }))}
    />
  );
}
