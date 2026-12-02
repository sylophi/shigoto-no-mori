import type { ComponentType } from "react";
import type { SceneWindow } from "./frame.tsx";
import { MarksScene } from "./shared.tsx";
import { CrashScene, PhoneInboxScene } from "./shell.tsx";
import { DevicesPageScene, DevicesPartsScene } from "./devices.tsx";
import {
  SettingsDialogsScene,
  SettingsKeyboardStatesScene,
  SettingsPartsScene,
} from "./settings.tsx";
import { VillagersPartsScene, VisitorsScene } from "./villagers.tsx";
import {
  FlowPartsScene,
  FlowStepsScene,
  MirrorManageScene,
  MirrorReviewScene,
  TransplantReviewScene,
} from "./flows.tsx";
import { HomeEmptyScene, ProjectPagesPartsScene } from "./projectPages.tsx";
import {
  AddProjectPartsScene,
  NewWorktreePartsScene,
  NewWorktreeScene,
} from "./newCheckouts.tsx";
import { ChangesPageScene, DiffPartsScene } from "./diffPages.tsx";
import { FilesPartsScene } from "./files.tsx";
import { LivePageScene } from "./live.tsx";
import { GuidePartsScene } from "./guide.tsx";
import { HostBandScene } from "./hostBand.tsx";
import {
  CreatePullRequestScene,
  PullRequestPartsScene,
} from "./pullRequests.tsx";
import { SidebarPartsScene } from "./sidebarParts.tsx";
import { TerminalPartsScene } from "./terminal.tsx";
import { WorktreePagePartsScene, WorktreePageScene } from "./worktreePage.tsx";
import { WorktreeSectionsScene } from "./worktreeSections.tsx";

export interface Scene {
  Scene: ComponentType;
  size: readonly [width: number, height: number];
  window?: SceneWindow;
}

// Matches the desktop window's default size in main/index.ts.
const DESKTOP = { size: [920, 720], window: "desktop" } as const;
const PHONE = { size: [390, 844], window: "phone" } as const;

export const scenes = {
  phoneInbox: { Scene: PhoneInboxScene, ...PHONE },
  sidebarParts: { Scene: SidebarPartsScene, size: [920, 560] },
  worktreePage: { Scene: WorktreePageScene, ...DESKTOP },
  worktreePageParts: { Scene: WorktreePagePartsScene, size: [1100, 900] },
  worktreeSections: { Scene: WorktreeSectionsScene, size: [1400, 1200] },
  pullRequestParts: { Scene: PullRequestPartsScene, size: [1100, 1300] },
  createPullRequest: { Scene: CreatePullRequestScene, size: [960, 900] },
  transplantReview: { Scene: TransplantReviewScene, size: [960, 780] },
  mirrorReview: { Scene: MirrorReviewScene, size: [960, 640] },
  flowSteps: { Scene: FlowStepsScene, size: [1800, 1300] },
  mirrorManage: { Scene: MirrorManageScene, size: [1600, 720] },
  flowParts: { Scene: FlowPartsScene, size: [1100, 800] },
  devicesPage: { Scene: DevicesPageScene, ...DESKTOP },
  devicesParts: { Scene: DevicesPartsScene, size: [1200, 1500] },
  settingsParts: { Scene: SettingsPartsScene, size: [1200, 2050] },
  settingsKeyboardStates: {
    Scene: SettingsKeyboardStatesScene,
    size: [1500, 1250],
  },
  settingsDialogs: { Scene: SettingsDialogsScene, size: [1500, 1040] },
  visitors: { Scene: VisitorsScene, ...DESKTOP },
  villagersParts: { Scene: VillagersPartsScene, size: [1200, 1100] },
  projectPagesParts: { Scene: ProjectPagesPartsScene, size: [1300, 1820] },
  homeEmpty: { Scene: HomeEmptyScene, size: [700, 300] },
  newWorktree: { Scene: NewWorktreeScene, ...DESKTOP },
  newWorktreeParts: { Scene: NewWorktreePartsScene, size: [760, 600] },
  addProjectParts: { Scene: AddProjectPartsScene, size: [1300, 1500] },
  changesPage: { Scene: ChangesPageScene, ...DESKTOP },
  diffParts: { Scene: DiffPartsScene, size: [1300, 900] },
  filesParts: { Scene: FilesPartsScene, size: [900, 700] },
  livePage: { Scene: LivePageScene, size: [1300, 900], window: "desktop" },
  guideParts: { Scene: GuidePartsScene, size: [720, 620] },
  hostBand: { Scene: HostBandScene, size: [720, 200] },
  crash: { Scene: CrashScene, size: [480, 360] },
  marks: { Scene: MarksScene, size: [640, 480] },
  terminalParts: { Scene: TerminalPartsScene, size: [900, 960] },
} satisfies Record<string, Scene>;
