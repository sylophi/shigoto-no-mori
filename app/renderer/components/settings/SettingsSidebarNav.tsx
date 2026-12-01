import {
  Outlet,
  useLocation,
  useMatches,
  useNavigate,
} from "@tanstack/react-router";
import { SidebarTakeover } from "@/components/sidebar/SidebarTakeover";
import { useGoBack } from "@/hooks/ui/useGoBack";
import { useVillageLife } from "@/hooks/config/useVillageLife";
import { useStagedUpdates } from "@/hooks/system/useUpdater";
import { useHasLocalHost } from "@/lib/localHost";
import {
  selectSettingsTab,
  useActiveSettingsTab,
  useSettingsPanelControls,
} from "./settingsNav";
import {
  ACCOUNT_SECTION,
  settingsSections,
  TIDY_SECTION,
} from "@shigomori/ui/views/settings/settingsSections.ts";
import { SettingsSidebarNavView } from "@shigomori/ui/views/settings/SettingsNavView.tsx";

// One layout route, so stepping between these pages keeps the sidebar list in
// place rather than replaying its arrival.
export function SettingsPages() {
  const back = useGoBack();
  return (
    <>
      <SidebarTakeover back={{ label: "Back", onClick: back }}>
        <SettingsSidebarNav />
      </SidebarTakeover>
      <Outlet />
    </>
  );
}

export function useOnSettingsPages(): boolean {
  return useMatches({
    select: (matches) => matches.some((m) => m.routeId === "/settings-pages"),
  });
}

// Steps replace the entry, so one step back always leaves Settings.
function SettingsSidebarNav() {
  const hasLocalHost = useHasLocalHost();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (l) => l.pathname });
  const onPage = pathname !== SETTINGS_PATH;
  const activeTab = useActiveSettingsTab();
  const controls = useSettingsPanelControls();
  const update = Object.keys(useStagedUpdates()).length > 0;
  const villageLife = useVillageLife();
  const pageRow = (section: typeof ACCOUNT_SECTION, to: PagePath) => ({
    section,
    active: pathname === to,
    onSelect: () => void navigate({ to, replace: true }),
  });
  return (
    <SettingsSidebarNavView
      sections={settingsSections(update, villageLife, hasLocalHost)}
      activeId={onPage ? null : activeTab}
      controls={controls}
      onSelect={(id) => {
        selectSettingsTab(id);
        if (onPage) void navigate({ to: SETTINGS_PATH, replace: true });
      }}
      account={hasLocalHost ? pageRow(ACCOUNT_SECTION, "/account") : null}
      tidy={hasLocalHost ? pageRow(TIDY_SECTION, "/tidy") : null}
    />
  );
}

const SETTINGS_PATH = "/settings";
type PagePath = "/tidy" | "/account";
