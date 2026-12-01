import { useNavigate } from "@tanstack/react-router";
import {
  LayoutGrid,
  MonitorSmartphone,
  Radio,
  Settings as SettingsIcon,
} from "lucide-react";
import { selectSettingsTab } from "@/components/settings/settingsNav";
import {
  ACCOUNT_SECTION,
  settingsSections,
  TIDY_SECTION,
} from "@shigomori/ui/views/settings/settingsSections.ts";
import { useVillageLife } from "@/hooks/config/useVillageLife";
import { useKeymap } from "@/hooks/ui/useKeymap";
import { useHasLocalHost } from "@/lib/localHost";
import type { PalettePage } from "@shigomori/ui/views/palette/paletteEntries.ts";

export function usePalettePages(): PalettePage[] {
  const hasLocalHost = useHasLocalHost();
  const navigate = useNavigate();
  const settingsKeys = useKeymap().get("settings");
  const villageLife = useVillageLife();
  const { client, host } = settingsSections(false, villageLife, hasLocalHost);
  const pages: PalettePage[] = [
    {
      key: "page:live",
      label: "Live",
      icon: Radio,
      open: () => void navigate({ to: "/live" }),
    },
    // A hostless client's account page is its home.
    {
      key: "page:account",
      label: hasLocalHost ? ACCOUNT_SECTION.label : "Devices",
      icon: hasLocalHost ? ACCOUNT_SECTION.icon : MonitorSmartphone,
      aliases: [hasLocalHost ? "Devices" : ACCOUNT_SECTION.label],
      open: () => void navigate({ to: "/account" }),
    },
  ];
  if (hasLocalHost) {
    pages.push(
      {
        key: "page:projects",
        label: "Projects",
        icon: LayoutGrid,
        open: () => void navigate({ to: "/" }),
      },
      {
        key: "page:tidy",
        label: TIDY_SECTION.label,
        icon: TIDY_SECTION.icon,
        open: () => void navigate({ to: "/tidy" }),
      },
    );
  }
  pages.push({
    key: "page:settings",
    label: "Settings",
    icon: SettingsIcon,
    keys: settingsKeys?.label,
    open: () => void navigate({ to: "/settings" }),
  });
  for (const section of [...client, ...host]) {
    pages.push({
      key: `page:settings:${section.id}`,
      label: section.label,
      icon: section.icon,
      parent: "Settings",
      open: () => {
        selectSettingsTab(section.id);
        void navigate({ to: "/settings" });
      },
    });
  }
  return pages;
}
