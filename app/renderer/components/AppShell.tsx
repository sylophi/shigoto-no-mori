import { useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { AddProjectModal } from "@/components/AddProjectModal";
import { AddToDeviceDialog } from "@/components/sidebar/AddToDeviceSubmenu";
import { FolderNameDialog } from "@/components/sidebar/ProjectFolder";
import { GuideBand } from "@/components/guide/GuideBand";
import { HostBand } from "@/components/HostBand";
import { GuideMenu } from "@/components/guide/GuideMenu";
import { GuideCallout } from "@/components/guide/GuideCallout";
import { WorktreePalette } from "@/components/palette/WorktreePalette";
import { PhoneTabBar } from "@/components/PhoneTabBar";
import {
  forestTabFor,
  isTabRoute,
} from "@shigomori/ui/views/PhoneTabBarView.tsx";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { InstallFailedToast } from "@/components/InstallFailedToast";
import { UpdateReadyToast } from "@/components/UpdateReadyToast";
import { QueuedMoveToasts } from "@/components/QueuedMoveToasts";
import { useWatchAccountChanges } from "@/hooks/account/useAccount";
import { useDoctorWatch } from "@/hooks/cli/useDoctor";
import { useSidebarView } from "@/hooks/projects/useSidebarView";
import { useOpenProject } from "@/components/sidebar/openProject";
import { useForestSources } from "@/components/sidebar/forestSources";
import { useDeepLinks } from "@/hooks/ui/useDeepLinks";
import { useEscapeGoesBack } from "@/hooks/ui/useEscapeGoesBack";
import { usePageBack } from "@/hooks/ui/usePageBack";
import { useKeymapListener } from "@/hooks/ui/useKeymap";
import { startSidebarResize } from "@/lib/sidebarResize";
import { useSidebarWidth } from "@/store/layout";
import { usePaletteVariantHotkey } from "@/hooks/ui/usePaletteVariantHotkey";
import { usePhoneLayout } from "@/hooks/ui/useViewport";
import { useHasLocalHost } from "@/lib/localHost";
import {
  AppShellView,
  PhoneBackBarView,
} from "@shigomori/ui/views/AppShellView.tsx";
import { isTerminalsWindow } from "@shigomori/contracts/worktreePage";
import { MIGRATION_PATH } from "@/lib/routePaths";
import { useWindowRoot } from "@/lib/themeRoot";
import { watchTheme } from "@shigomori/ui/root.tsx";
import { useMigration } from "@/hooks/useMigration";
import { migrationShows } from "@shigomori/contracts/schemas/migration";
import { navContract } from "@shigomori/contracts/modules/nav";
import { useApi } from "@/lib/runtime/pageApi";

export function AppShell() {
  const api = useApi();
  const hasLocalHost = useHasLocalHost();
  useWatchAccountChanges();
  useDoctorWatch();
  const phone = usePhoneLayout();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useKeymapListener();
  usePaletteVariantHotkey(!pathname.startsWith("/settings"));
  useEscapeGoesBack();
  const forestTab = forestTabFor(useSidebarView());
  const back = usePageBack() ?? {
    label: forestTab.label,
    onClick: () => void navigate(forestTab.to),
  };
  const sidebarWidth = useSidebarWidth();

  usePageCanvas(phone);

  useEffect(
    () =>
      api.listen(api.pushes(navContract, "openSettings"), () => {
        void navigate({ to: "/settings" });
      }),
    [navigate, api],
  );
  const migration = useMigration();
  const migrating = migration != null && migrationShows(migration);
  useEffect(() => {
    if (migrating && pathname !== MIGRATION_PATH) {
      void navigate({ to: MIGRATION_PATH, replace: true });
    }
  }, [migrating, pathname, navigate]);

  useDeepLinks();

  if (pathname === MIGRATION_PATH || isTerminalsWindow(pathname)) {
    return (
      <AppShellView phone={phone} hasLocalHost={hasLocalHost} sidebar={null}>
        <Outlet />
      </AppShellView>
    );
  }

  return (
    <AppShellView
      phone={phone}
      hasLocalHost={hasLocalHost}
      sidebar={<Sidebar />}
      sidebarWidth={sidebarWidth}
      onResizeStart={startSidebarResize}
      toasts={
        <>
          <UpdateReadyToast />
          <InstallFailedToast />
          <QueuedMoveToasts />
        </>
      }
      backBar={
        !isTabRoute(pathname) && (
          <PhoneBackBarView label={back.label} onBack={back.onClick} />
        )
      }
      tabBar={<PhoneTabBar />}
      statusBarEdge={phone && isTabRoute(pathname)}
      band={
        hasLocalHost && (
          <>
            <HostBand />
            <GuideBand />
          </>
        )
      }
      overlays={
        <>
          {phone && <ForestKeepalive />}
          <WorktreePalette />
          <AddProjectModal />
          <FolderNameDialog />
          <AddToDeviceDialog />
          {hasLocalHost && <GuideCallout />}
          {hasLocalHost && <GuideMenu />}
        </>
      }
    >
      <Outlet />
    </AppShellView>
  );
}

// Keep forest queries subscribed and openProject synced on phone, where
// ForestPage unmounts between tabs.
function ForestKeepalive() {
  useOpenProject(useForestSources().items);
  return null;
}

// Match html/body background to the theme root for web rubber-banding and iOS
// Safari toolbar tinting.
function usePageCanvas(phone: boolean): void {
  const root = useWindowRoot();
  useEffect(() => {
    if (root.dataset["shell"] !== "web") return;
    const page = document.documentElement;
    page.style.overscrollBehaviorY = phone ? "none" : "";
    const paint = () => {
      const style = getComputedStyle(root);
      const color = phone
        ? style.getPropertyValue("--card")
        : style.backgroundColor;
      page.style.backgroundColor = color;
      document.body.style.backgroundColor = color;
    };
    paint();
    return watchTheme(root, paint);
  }, [root, phone]);
}
