import {
  DestinationScope,
  useDestinationScope,
  useHostScope,
} from "@/hooks/remote/useHostScope";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { useDeviceIcon } from "@/hooks/remote/useDevices";
import { useCreatePlan } from "./createPlan";
import {
  type PullProgressProps,
  PullProgressView,
} from "@shigomori/ui/views/worktreeDetail/flow/PullProgressView.tsx";

// The create's rows read the destination's project while the dialog sits under
// the source's scope, so the view re-pins itself.
export function PullProgress(props: PullProgressProps) {
  const sourceIcon = useDeviceIcon(useHostScope().deviceId);
  return (
    <DestinationScope>
      <Progress {...props} sourceIcon={sourceIcon} />
    </DestinationScope>
  );
}

function Progress({
  sourceIcon,
  ...props
}: PullProgressProps & { sourceIcon: DeviceIcon }) {
  const destinationIcon = useDeviceIcon(useDestinationScope().deviceId);
  const plan = useCreatePlan(props.target.project);
  return (
    <PullProgressView
      {...props}
      sourceIcon={sourceIcon}
      destinationIcon={destinationIcon}
      plan={plan}
    />
  );
}
