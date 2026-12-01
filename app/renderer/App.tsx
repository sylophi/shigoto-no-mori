import { RouterProvider } from "@tanstack/react-router";
import { ErrorBoundary } from "react-error-boundary";
import { AppErrorFallback } from "@/components/AppChrome";
import { DevThemeHotkeys } from "@/components/DevThemeHotkeys";
import { OverlaysProvider } from "@/hooks/ui/useOverlays";
import { LookProvider } from "@/hooks/ui/useLook";
import type { AppRouter } from "./router";

export function App({
  router,
  themeFromRoot,
}: {
  router: AppRouter;
  // Use the root's theme in place of the settings'.
  themeFromRoot: boolean;
}) {
  return (
    <LookProvider fromRoot={themeFromRoot}>
      <ErrorBoundary FallbackComponent={AppErrorFallback}>
        <OverlaysProvider>
          <RouterProvider router={router} />
          <DevThemeHotkeys />
        </OverlaysProvider>
      </ErrorBoundary>
    </LookProvider>
  );
}
