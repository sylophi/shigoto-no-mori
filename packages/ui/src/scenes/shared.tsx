import type { ReactNode } from "react";
import { DEVICE_ICONS } from "@shigomori/contracts/deviceIcon";
import type { Worktree } from "@shigomori/contracts/schemas";
import {
  DeviceGlyphView,
  DeviceLeadView,
  DeviceMarkView,
} from "../views/shared/DeviceGlyphView.tsx";
import { DeviceTabBarView } from "../views/shared/DeviceTabBarView.tsx";
import { LauncherIconView } from "../views/shared/LauncherIconView.tsx";
import { PinnedMarkView } from "../views/shared/PinnedMarkView.tsx";
import { ProjectDevicePageView } from "../views/shared/ProjectDevicePageView.tsx";
import { ProjectIconView } from "../views/shared/ProjectIconView.tsx";
import { ScriptStatusBadgeView } from "../views/shared/ScriptStatusBadgeView.tsx";
import { TerrierPawView } from "../views/shared/TerrierPawView.tsx";
import {
  VillagerFaceView,
  VillagerSaysView,
} from "../views/shared/VillagerSaysView.tsx";
import { WorktreeKindIconView } from "../views/shared/WorktreeKindIconView.tsx";
import { WorktreeMoveDetailsView } from "../views/shared/WorktreeMoveDetailsView.tsx";
import { THIS_DEVICE_NOT_RESPONDING_VIEW } from "../lib/deviceStatus.ts";
import { LOCAL_DEVICE_ID, MINI_ID, MACBOOK_ID } from "../fixtures/fixtures.ts";
import { SceneWindowFrame } from "./frame.tsx";
import { SceneSidebar } from "./sidebar.tsx";
import {
  deviceById,
  deviceTabs,
  FACE,
  IDLE_RUN,
  noop,
  projectNamed,
  worktreeNamed,
} from "./world.ts";

const NOW = Date.now();
const MINUTE = 60_000;

const SM = projectNamed(LOCAL_DEVICE_ID, "shigoto-no-mori");

export function shigotoProjectPage({
  title,
  body,
  allDevicesTab = false,
}: {
  title: string;
  body: ReactNode;
  allDevicesTab?: boolean;
}) {
  return (
    <SceneWindowFrame
      sidebar={<SceneSidebar view="projects" open />}
      pathname="/projects"
    >
      <ProjectDevicePageView
        projectName={SM.name}
        title={title}
        tabs={
          <DeviceTabBarView
            tabs={deviceTabs([LOCAL_DEVICE_ID, MACBOOK_ID, MINI_ID])}
            selectedId={LOCAL_DEVICE_ID}
            onSelect={noop}
            allDevicesTab={allDevicesTab}
          />
        }
        terrier
        showAllDevices={false}
        body={body}
      />
    </SceneWindowFrame>
  );
}

function Strip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="w-24 text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

const KINDS: Record<string, Partial<Worktree>> = {
  primary: { isPrimary: true },
  external: { isExternal: true },
  agentWorking: { agentWorking: true },
  shelved: { shelved: true },
};

export function MarksScene() {
  const worktree = worktreeNamed(SM, "happy-hummingbird");
  return (
    <div className="flex h-full flex-col gap-4 bg-background p-6 text-sm text-foreground">
      <Strip label="Devices">
        {DEVICE_ICONS.map((icon) => (
          <DeviceGlyphView key={icon} icon={icon} className="size-4" />
        ))}
      </Strip>
      <Strip label="Device leads">
        {[LOCAL_DEVICE_ID, MACBOOK_ID, MINI_ID].map((id) => {
          const device = deviceById(id);
          return (
            <span key={id} className="inline-flex items-center gap-3">
              <DeviceLeadView icon={device.icon} tone={device.status.tone} />
              <DeviceMarkView icon={device.icon} tone={device.status.tone} />
            </span>
          );
        })}
      </Strip>
      <Strip label="Host down">
        {/* This device while its window's host doesn't answer. */}
        <DeviceTabBarView
          tabs={[
            {
              ...deviceById(LOCAL_DEVICE_ID),
              status: THIS_DEVICE_NOT_RESPONDING_VIEW,
            },
            ...deviceTabs([MACBOOK_ID]),
          ]}
          selectedId={LOCAL_DEVICE_ID}
          onSelect={noop}
        />
      </Strip>
      <Strip label="Projects">
        <ProjectIconView src={undefined} name="loading" className="size-5" />
        <ProjectIconView src={null} name="t3code" className="size-5" />
        <ProjectIconView src={null} name="port-pool" className="size-5" />
        <PinnedMarkView />
        <TerrierPawView className="size-4" />
      </Strip>
      <Strip label="Worktrees">
        {Object.entries(KINDS).map(([name, kind]) => (
          <WorktreeKindIconView
            key={name}
            worktree={{ ...worktree, ...kind }}
            allowAgentWorking
          />
        ))}
      </Strip>
      <Strip label="Villagers">
        <VillagerFaceView face={FACE} className="size-7" />
        <span>
          <VillagerSaysView
            line={{ lead: "Committed", tail: ", cardio!", speaker: "Sheldon" }}
          />
        </span>
      </Strip>
      <Strip label="Tools">
        <LauncherIconView
          entry={{
            kind: "detected",
            id: "vscode",
            label: "VS Code",
            available: true,
          }}
        />
        <LauncherIconView
          entry={{ kind: "custom", id: "x", label: "lazygit" }}
        />
      </Strip>
      <Strip label="Scripts">
        <ScriptStatusBadgeView
          state={{ ...IDLE_RUN, status: "running", startedAt: NOW - MINUTE }}
        />
        <ScriptStatusBadgeView
          state={{
            ...IDLE_RUN,
            status: "exited",
            exitCode: 1,
            startedAt: NOW - 3 * MINUTE,
            endedAt: NOW - 2 * MINUTE,
          }}
        />
      </Strip>
      <WorktreeMoveDetailsView
        branch="happy-hummingbird"
        detached={false}
        fromPath="~/dev/sm-hummingbird"
        fromTip="/Users/rin/dev/sm-hummingbird"
        toPath="~/.sm/wt/shigoto-no-mori/happy-hummingbird"
        toTip="/Users/rin/.sm/wt/shigoto-no-mori/happy-hummingbird"
        status={{ kind: "running" }}
        labels={{ running: "Moving", done: "Moved", error: "Couldn't move" }}
      />
    </div>
  );
}
