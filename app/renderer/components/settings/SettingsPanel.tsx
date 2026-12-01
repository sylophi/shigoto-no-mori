import type { ReactNode } from "react";
import { SettingsPanelView } from "@shigomori/ui/views/settings/SettingsPanelView.tsx";
import {
  HOST_TABS,
  type HostTab,
  settingsPanelId,
} from "@shigomori/ui/views/settings/settingsSections.ts";

export type HostSections = Record<HostTab, ReactNode>;

export function onEveryHostTab(node: ReactNode): HostSections {
  return { general: node, worktrees: node, integrations: node };
}

export function HostPanels({
  deviceId,
  active,
  sections,
}: {
  deviceId: string;
  active: HostTab | undefined;
  sections: HostSections;
}) {
  return HOST_TABS.map((tab) => (
    <SettingsPanelView
      key={tab}
      id={settingsPanelId(tab, deviceId)}
      active={active === tab}
    >
      {sections[tab]}
    </SettingsPanelView>
  ));
}
