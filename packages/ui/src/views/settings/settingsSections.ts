import {
  BookHeart,
  CircleUserRound,
  GitBranch,
  Keyboard,
  Palette,
  Plug,
  Rocket,
  SlidersHorizontal,
  Trees,
  type LucideIcon,
} from "lucide-react";

export const APPEARANCE_TAB = "appearance";
export const LAUNCH_TAB = "launch";
export const KEYBOARD_TAB = "keyboard";
export const VISITORS_TAB = "visitors";

export const GENERAL_TAB = "general";
const WORKTREES_TAB = "worktrees";
const INTEGRATIONS_TAB = "integrations";
export const HOST_TABS = [
  GENERAL_TAB,
  WORKTREES_TAB,
  INTEGRATIONS_TAB,
] as const;
export type HostTab = (typeof HOST_TABS)[number];

export function isHostTab(tab: string): tab is HostTab {
  return (HOST_TABS as readonly string[]).includes(tab);
}

export type SettingsTab =
  | typeof APPEARANCE_TAB
  | typeof LAUNCH_TAB
  | typeof KEYBOARD_TAB
  | typeof VISITORS_TAB
  | HostTab;

export function settingsPanelId(tab: string, deviceId?: string): string {
  const id = deviceId === undefined ? tab : `${tab}:${deviceId}`;
  return `settings-panel-${id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

export interface SettingsSection {
  id: string;
  label: string;
  icon: LucideIcon;
  update?: boolean;
}

export type SettingsSectionLists = {
  client: SettingsSection[];
  host: SettingsSection[];
};

// "client" is what this window shows, "host" is what each machine stores,
// edited one machine at a time.
export function settingsSections(
  // Any device holds a staged update this window could install.
  update: boolean,
  villageLife: boolean,
  desktop: boolean,
): SettingsSectionLists {
  const section = (id: SettingsTab, icon: LucideIcon): SettingsSection => ({
    id,
    label: SECTION_LABELS[id],
    icon,
  });
  const client = [section(APPEARANCE_TAB, Palette)];
  if (desktop) client.push(section(LAUNCH_TAB, Rocket));
  client.push(section(KEYBOARD_TAB, Keyboard));
  if (villageLife) client.push(section(VISITORS_TAB, BookHeart));
  const host = [
    { ...section(GENERAL_TAB, SlidersHorizontal), update },
    section(WORKTREES_TAB, GitBranch),
    section(INTEGRATIONS_TAB, Plug),
  ];
  return { client, host };
}

export const SECTION_LABELS: Readonly<Record<SettingsTab, string>> = {
  [APPEARANCE_TAB]: "Appearance",
  [LAUNCH_TAB]: "Launch tools",
  [KEYBOARD_TAB]: "Keyboard",
  [VISITORS_TAB]: "Visitors",
  [GENERAL_TAB]: "General",
  [WORKTREES_TAB]: "Worktrees",
  [INTEGRATIONS_TAB]: "Integrations",
};

export const TIDY_SECTION: SettingsSection = {
  id: "tidy",
  label: "Tidy the forest",
  icon: Trees,
};

export const ACCOUNT_SECTION: SettingsSection = {
  id: "account",
  label: "Account",
  icon: CircleUserRound,
};
