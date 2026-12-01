import type { ReactNode } from "react";
import { AppShellView } from "../views/AppShellView.tsx";
import { PhoneTabBarView } from "../views/PhoneTabBarView.tsx";
import { cn } from "../lib/utils.ts";

export type SceneWindow = "desktop" | "phone";

// A part outside a window keeps the desktop's density at any width.
export function windowShell(
  window: SceneWindow | undefined,
): "desktop" | "web" | "part" {
  if (window === "desktop") return "desktop";
  if (window === "phone") return "web";
  return "part";
}

export function SceneWindowFrame({
  window = "desktop",
  sidebar,
  pathname = "/forest/inbox",
  children,
}: {
  window?: SceneWindow;
  sidebar?: ReactNode;
  pathname?: string;
  children?: ReactNode;
}) {
  return (
    <AppShellView
      phone={window === "phone"}
      hasLocalHost={window === "desktop"}
      sidebar={sidebar}
      tabBar={
        <PhoneTabBarView
          pathname={pathname}
          view="inbox"
          updateReady={false}
          onNavigate={() => {}}
        />
      }
    >
      {children}
    </AppShellView>
  );
}

export function ScenePart({
  label,
  gap = 2,
  children,
}: {
  label: string;
  gap?: 2 | 3;
  children: ReactNode;
}) {
  return (
    <section
      className={cn("flex min-w-0 flex-col", gap === 3 ? "gap-3" : "gap-2")}
    >
      <h2 className="text-xs text-muted-foreground">{label}</h2>
      {children}
    </section>
  );
}
