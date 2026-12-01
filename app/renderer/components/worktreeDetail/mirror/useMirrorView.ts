import type { MirrorSession } from "@shigomori/contracts/modules/mirror";
import { useCopyOff, type WorktreeMirrorLink } from "@/hooks/remote/useMirrors";
import { useDeviceProperName } from "@/hooks/remote/useDevices";
import { describeMirror } from "@shigomori/ui/views/worktreeDetail/mirror/mirrorStatus.ts";
import { useApi } from "@/lib/runtime/pageApi";

export function useMirrorView(
  link: WorktreeMirrorLink,
  session: MirrorSession,
) {
  const localDeviceId = useApi().deviceId;
  const runner = useDeviceProperName(link.runnerDeviceId);
  const copy = useDeviceProperName(session.deviceId);
  const other = useDeviceProperName(link.otherDeviceId);
  const copyOff = useCopyOff(session.deviceId);
  const view = describeMirror(session, {
    runnerAway: link.runnerApi === undefined ? runner : undefined,
    engine: link.engine,
    engineFailure: link.engineFailure,
    copyOff,
  });
  const revealUnder =
    link.runnerDeviceId === localDeviceId
      ? session.localRoot
      : session.deviceId === localDeviceId
        ? session.remoteRoot
        : undefined;
  return {
    view,
    names: { runner, copy, other },
    revealUnder,
  };
}
