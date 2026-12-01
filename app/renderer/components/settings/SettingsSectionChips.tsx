import { usePhoneLayout } from "@/hooks/ui/useViewport";
import { useHasLocalHost } from "@/lib/localHost";
import { SettingsSectionChipsView } from "@shigomori/ui/views/settings/SettingsNavView.tsx";
import { selectSettingsTab, useSettingsPanelControls } from "./settingsNav";
import { settingsSections } from "@shigomori/ui/views/settings/settingsSections.ts";
import { useVillageLife } from "@/hooks/config/useVillageLife";

export function SettingsSectionChips({
  activeTab,
  update,
}: {
  activeTab: string;
  update: boolean;
}) {
  const hasLocalHost = useHasLocalHost();
  const phone = usePhoneLayout();
  const villageLife = useVillageLife();
  const controls = useSettingsPanelControls();
  if (!phone) return null;
  return (
    <SettingsSectionChipsView
      sections={settingsSections(update, villageLife, hasLocalHost)}
      activeId={activeTab}
      controls={controls}
      onSelect={selectSettingsTab}
    />
  );
}
