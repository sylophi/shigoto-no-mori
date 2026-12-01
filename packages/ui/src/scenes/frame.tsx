import type { ReactNode } from "react";
import { AppShellView } from "../views/AppShellView.tsx";
import { PhoneTabBarView } from "../views/PhoneTabBarView.tsx";
import { MODAL_BACKDROP, ModalBox } from "../primitives/modal-shell.tsx";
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
  backBar,
  pathname = "/forest/inbox",
  overlays,
  children,
}: {
  window?: SceneWindow;
  sidebar?: ReactNode;
  backBar?: ReactNode;
  pathname?: string;
  // Where the live app portals its menus and dialogs.
  overlays?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <AppShellView
      phone={window === "phone"}
      hasLocalHost={window === "desktop"}
      sidebar={sidebar}
      backBar={backBar}
      tabBar={
        <PhoneTabBarView
          pathname={pathname}
          view="inbox"
          updateReady={false}
          onNavigate={() => {}}
        />
      }
      overlays={overlays}
    >
      {children}
    </AppShellView>
  );
}

// Drawn in place, since a portal draws nothing on a server.
export function SceneDialog({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("absolute", MODAL_BACKDROP)}>
      <ModalBox className={className}>{children}</ModalBox>
    </div>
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
