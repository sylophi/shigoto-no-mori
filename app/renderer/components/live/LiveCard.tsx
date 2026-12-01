import { capitalized } from "@shigomori/contracts/words";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import type { Worktree } from "@shigomori/contracts/schemas";
import { ProjectIcon } from "@/components/shared/ProjectIcon";
import { PortsDialog } from "@/components/worktreeDetail/ports/PortsDialog";
import { useWorktreePorts } from "@/hooks/ports/useWorktreePorts";
import {
  pullRequestsKey,
  somePullRequestsAtom,
} from "@/hooks/projects/useProjectPullRequests";
import { useDeviceProjects } from "@/hooks/projects/useProjects";
import { useCommandAccess } from "@/hooks/remote/useCommandAccess";
import { DeviceScope, useHostScope } from "@/hooks/remote/useHostScope";
import { usePortForwardControl } from "@/hooks/remote/usePortForwards";
import {
  useDevice,
  useDeviceIcon,
  useDeviceProperName,
} from "@/hooks/remote/useDevices";
import { isLive, statusViewOf } from "@/lib/remote/devices";
import { useViewsWanted } from "@/hooks/remote/useRemoteForests";
import { useDeviceWorktrees } from "@/hooks/worktrees/useWorktrees";
import {
  deviceStatusView,
  THIS_DEVICE_VIEW,
} from "@shigomori/ui/lib/deviceStatus.ts";
import { WORKTREE_ROUTE_PATHS } from "@/lib/routePaths";
import {
  mappedPullRequest,
  worktreeTitle,
} from "@shigomori/ui/lib/worktreeTitle.ts";
import { ForwardItem, MirrorItem, ScriptItem, TerminalItem } from "./LiveItems";
import { AgentItemView } from "@shigomori/ui/views/live/LiveItemsView.tsx";
import {
  DeviceHeadingView,
  LiveCardView,
  LivePortsHeaderView,
  LiveWorktreeHeaderView,
  LocalhostPortView,
  PeerPortView,
  PortReadoutView,
  PortsStripView,
} from "@shigomori/ui/views/live/LiveCardView.tsx";
import type { LiveCard as LiveCardModel } from "./liveModel";
import { useViews } from "@/lib/runtime/viewHooks";
import { useHasLocalHost } from "@/lib/localHost";

export function DeviceHeading({
  deviceId,
  summary,
}: {
  deviceId: string;
  summary: string;
}) {
  const icon = useDeviceIcon(deviceId);
  const name = useDeviceProperName(deviceId);
  const device = useDevice(deviceId);
  const status =
    device === undefined
      ? deviceStatusView({ phase: "stopped" })
      : (statusViewOf(device) ?? THIS_DEVICE_VIEW);
  return (
    <DeviceHeadingView
      icon={icon}
      tone={status.tone}
      name={name}
      status={status.label}
      summary={summary}
    />
  );
}

export function LiveCard({ card }: { card: LiveCardModel }) {
  return (
    <DeviceScope deviceId={card.deviceId}>
      <CardBody card={card} reachable={useHostReachable(card.deviceId)} />
    </DeviceScope>
  );
}

function CardBody({
  card,
  reachable,
}: {
  card: LiveCardModel;
  reachable: boolean;
}) {
  const cardWorktree = useCardWorktree(card);
  const { worktree } = cardWorktree;
  const forwarded = card.items.flatMap((item) =>
    item.kind === "forward" ? [item.forward.remotePort] : [],
  );
  const scripts = card.items.some((item) => item.kind === "script");
  const terminals = card.items.filter(
    (item) => item.kind === "terminal",
  ).length;
  return (
    <LiveCardView
      header={
        card.worktree ? (
          <WorktreeHeader
            deviceId={card.deviceId}
            {...card.worktree}
            state={cardWorktree}
          />
        ) : (
          <LivePortsHeaderView />
        )
      }
      ports={
        worktree &&
        reachable &&
        scripts && (
          <PortsStrip
            deviceId={card.deviceId}
            worktree={worktree}
            forwarded={forwarded}
          />
        )
      }
    >
      {card.items.map((item) =>
        item.kind === "agent" ? (
          <AgentItemView
            key={`${item.session.harness}:${item.session.session}`}
            session={item.session}
          />
        ) : item.kind === "script" ? (
          <ScriptItem
            key={item.run.runId}
            deviceId={card.deviceId}
            run={item.run}
          />
        ) : item.kind === "terminal" ? (
          <TerminalItem
            key={item.terminal.terminalId}
            deviceId={card.deviceId}
            terminal={item.terminal}
            index={item.index}
            last={terminals === 1}
          />
        ) : item.kind === "mirror" ? (
          <MirrorItem
            key={
              item.mirror.kind === "session"
                ? item.mirror.session.session
                : item.mirror.stream.channelId
            }
            mirror={item.mirror}
          />
        ) : (
          <ForwardItem
            key={item.forward.forwardId}
            forward={item.forward}
            worktree={reachable ? worktree : undefined}
          />
        ),
      )}
    </LiveCardView>
  );
}

type CardWorktree =
  | { kind: "found"; worktree: Worktree }
  | { kind: "loading" | "missing" | "unreachable"; worktree: undefined };

function useHostReachable(deviceId: string): boolean {
  const device = useDevice(deviceId);
  return device !== undefined && device.hostsProjects && isLive(device);
}

function useCardWorktree(card: LiveCardModel): CardWorktree {
  const reachable = useHostReachable(card.deviceId);
  const list = useDeviceWorktrees(
    card.deviceId,
    card.worktree?.projectId ?? null,
    reachable,
  );
  const worktree = list.data?.find(
    (entry) => entry.id === card.worktree?.worktreeId,
  );
  if (worktree) return { kind: "found", worktree };
  if (list.data !== undefined) return { kind: "missing", worktree: undefined };
  return {
    kind: reachable ? "loading" : "unreachable",
    worktree: undefined,
  };
}

function WorktreeHeader({
  deviceId,
  projectId,
  worktreeId,
  state,
}: {
  deviceId: string;
  projectId: string;
  worktreeId: string;
  state: CardWorktree;
}) {
  const { worktree } = state;
  const deviceName = useDeviceProperName(deviceId);
  const project = useDeviceProjects(
    deviceId,
    useHostReachable(deviceId),
  ).data?.find((entry) => entry.id === projectId);
  const [prs] = useViews(somePullRequestsAtom, [
    useViewsWanted([deviceId])(deviceId)
      ? pullRequestsKey(deviceId, projectId)
      : null,
  ]);
  const workTitle = worktree
    ? worktreeTitle(worktree, mappedPullRequest(prs?.data, worktree))
    : null;
  const pending = state.kind === "loading";
  const unreachable = state.kind === "unreachable";
  return (
    <LiveWorktreeHeaderView
      icon={
        project ? (
          <ProjectIcon
            projectId={projectId}
            name={project.name}
            deviceId={deviceId}
            className="size-8"
          />
        ) : unreachable ? (
          "unreachable"
        ) : (
          "pending"
        )
      }
      heading={
        worktree
          ? {
              title: workTitle,
              branch: worktree.branch,
              detached: worktree.detached,
              rebasing: worktree.rebasing,
            }
          : pending
            ? "pending"
            : {
                note: unreachable
                  ? `A worktree on ${deviceName}`
                  : "Deleted worktree",
              }
      }
      subline={
        pending
          ? null
          : unreachable
            ? `${capitalized(deviceName)} is out of reach`
            : [worktree?.name, project?.name].filter(Boolean).join(" in ")
      }
      renderLink={
        worktree
          ? (props) => (
              <Link
                to={WORKTREE_ROUTE_PATHS.detail}
                params={{ deviceId, projectId, worktreeId }}
                {...props}
              />
            )
          : null
      }
    />
  );
}

function PortsStrip({
  deviceId,
  worktree,
  forwarded,
}: {
  deviceId: string;
  worktree: Worktree;
  forwarded: readonly number[];
}) {
  const canForwardPorts = useHasLocalHost();
  const { remote } = useHostScope();
  const { canCommand } = useCommandAccess();
  const canForward = canForwardPorts && canCommand;
  const [open, setOpen] = useState(false);
  const ports = useWorktreePorts(worktree).data?.ports ?? [];
  const answering = ports.filter(
    (port) => port.listening && !forwarded.includes(port.port),
  );
  if (answering.length === 0) return null;
  return (
    <PortsStripView
      onAllPorts={() => setOpen(true)}
      dialog={
        open && (
          <PortsDialog worktree={worktree} onClose={() => setOpen(false)} />
        )
      }
    >
      {answering.map((port) =>
        !remote ? (
          <LocalhostPortView
            key={port.port}
            port={port.port}
            label={port.label}
          />
        ) : canForward ? (
          <PeerPort
            key={port.port}
            deviceId={deviceId}
            port={port.port}
            label={port.label}
            worktree={worktree}
          />
        ) : (
          <PortReadoutView
            key={port.port}
            port={port.port}
            label={port.label}
          />
        ),
      )}
    </PortsStripView>
  );
}

function PeerPort({
  deviceId,
  port,
  label,
  worktree,
}: {
  deviceId: string;
  port: number;
  label?: string;
  worktree: Worktree;
}) {
  const control = usePortForwardControl(deviceId, port, {
    projectId: worktree.projectId,
    worktreeId: worktree.id,
  });
  return (
    <PeerPortView
      port={port}
      label={label}
      pending={control.isPending}
      error={control.error}
      onForward={() => control.apply({ on: true, localPort: port })}
    />
  );
}
