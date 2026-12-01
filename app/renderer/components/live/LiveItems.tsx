import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { PortForwardSummary } from "@shigomori/contracts/modules/portForward";
import type {
  RunningScript,
  Terminal,
  Worktree,
} from "@shigomori/contracts/schemas";
import { MirrorManageDialog } from "@/components/worktreeDetail/mirror/MirrorManageDialog";
import { useMirrorView } from "@/components/worktreeDetail/mirror/useMirrorView";
import { PortsDialog } from "@/components/worktreeDetail/ports/PortsDialog";
import type { LiveMirror } from "@/hooks/live/useLiveActivity";
import { DeviceScope, useHostScope } from "@/hooks/remote/useHostScope";
import { usePortForwardStop } from "@/hooks/remote/usePortForwards";
import { useDeviceIcon, useDeviceProperName } from "@/hooks/remote/useDevices";
import { useScriptRunner } from "@/hooks/scripts/useScriptRunner";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { peerReadOnlyNote } from "@shigomori/ui/lib/commandAccessCopy.ts";
import { slotLabel } from "@/store/scriptSlot";
import { hideEmptyDrawer, terminalTabLabel } from "@/store/terminalDrawer";
import {
  DeviceNameView,
  ForwardItemView,
  MirrorSessionItemView,
  MirrorStreamItemView,
  ScriptItemView,
  TerminalItemView,
} from "@shigomori/ui/views/live/LiveItemsView.tsx";

function DeviceName({ deviceId }: { deviceId: string }) {
  const icon = useDeviceIcon(deviceId);
  const name = useDeviceProperName(deviceId);
  return <DeviceNameView icon={icon} name={name} />;
}

// Under the card's scope, so the runner drives the run on its own device.
export function ScriptItem({
  deviceId,
  run,
}: {
  deviceId: string;
  run: RunningScript;
}) {
  const { toScriptOn } = useWorktreeNav();
  const { state, canRun, start, stop } = useScriptRunner(
    { projectId: run.projectId, id: run.worktreeId },
    run.slot,
  );
  const deviceName = useDeviceProperName(deviceId);
  // Only once the run is stopped, or it starts a second dev server on the same
  // port.
  const restart = useMutation({
    mutationFn: async () => {
      if (!(await stop())) throw new Error("The running script didn't stop.");
      await start();
    },
    meta: { errorTitle: "Couldn't restart the script" },
  });
  return (
    <ScriptItemView
      label={slotLabel(run.slot)}
      mono={run.slot.kind === "package"}
      since={run.startedAt}
      readOnlyNote={canRun ? null : peerReadOnlyNote(deviceName)}
      onOutput={() =>
        toScriptOn(deviceId, run.projectId, run.worktreeId, run.slot)
      }
      restart={
        run.slot.kind === "package"
          ? { pending: restart.isPending, onClick: () => restart.mutate() }
          : null
      }
      stopping={state.cancelling}
      onStop={() => void stop()}
    />
  );
}

export function TerminalItem({
  deviceId,
  terminal,
  index,
  last,
}: {
  deviceId: string;
  terminal: Terminal;
  index: number;
  last: boolean;
}) {
  const { toTerminalOn } = useWorktreeNav();
  const { api } = useHostScope();
  const close = useMutation({
    mutationFn: () =>
      api.run(api.terminals.close({ terminalId: terminal.terminalId })),
    onSuccess: () => {
      if (last)
        hideEmptyDrawer({
          deviceId,
          projectId: terminal.projectId,
          worktreeId: terminal.worktreeId,
        });
    },
    meta: { errorTitle: "Couldn't close the terminal" },
  });
  return (
    <TerminalItemView
      label={terminalTabLabel(index)}
      since={terminal.openedAt}
      onOpen={() =>
        toTerminalOn(
          deviceId,
          terminal.projectId,
          terminal.worktreeId,
          terminal.terminalId,
        )
      }
      closing={close.isPending}
      onClose={() => close.mutate()}
    />
  );
}

export function MirrorItem({ mirror }: { mirror: LiveMirror }) {
  return mirror.kind === "session" ? (
    <SessionItem mirror={mirror} />
  ) : (
    <MirrorStreamItemView
      peer={<DeviceName deviceId={mirror.stream.peerDeviceId} />}
      since={mirror.stream.since}
    />
  );
}

function SessionItem({
  mirror,
}: {
  mirror: Extract<LiveMirror, { kind: "session" }>;
}) {
  const { session, runnerDeviceId, runnerApi, engine, engineFailure } = mirror;
  const [open, setOpen] = useState(false);
  if (open && runnerApi === undefined) setOpen(false);
  const managed = useMirrorView(
    {
      runnerDeviceId,
      runnerApi,
      otherDeviceId: session.deviceId,
      otherCopy: {
        projectId: session.projectId,
        worktreeId: session.worktreeId,
      },
      session,
      engine,
      engineFailure,
    },
    session,
  );
  const { view } = managed;
  return (
    <MirrorSessionItemView
      peer={<DeviceName deviceId={session.deviceId} />}
      tone={view.tone}
      spinning={view.spinning}
      label={view.label}
      detail={view.detail}
      onManage={runnerApi === undefined ? undefined : () => setOpen(true)}
      dialog={
        open &&
        runnerApi !== undefined && (
          <DeviceScope deviceId={runnerDeviceId}>
            <MirrorManageDialog
              session={session}
              {...managed}
              onClose={() => setOpen(false)}
              onStopped={() => setOpen(false)}
            />
          </DeviceScope>
        )
      }
    />
  );
}

export function ForwardItem({
  forward,
  worktree,
}: {
  forward: PortForwardSummary;
  worktree: Worktree | undefined;
}) {
  const [open, setOpen] = useState(false);
  const stop = usePortForwardStop();
  return (
    <ForwardItemView
      localPort={forward.localPort}
      remotePort={forward.remotePort}
      connCount={forward.connCount}
      onChangePort={worktree ? () => setOpen(true) : null}
      stopping={stop.isPending}
      onStop={() => stop.mutate(forward.forwardId)}
      dialog={
        open &&
        worktree && (
          <PortsDialog worktree={worktree} onClose={() => setOpen(false)} />
        )
      }
    />
  );
}
