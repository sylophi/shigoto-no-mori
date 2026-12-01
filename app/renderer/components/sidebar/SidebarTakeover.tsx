import { useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePhoneLayout } from "@/hooks/ui/useViewport";
import {
  createExternalStore,
  useExternalStore,
} from "@shigomori/ui/lib/externalStore.ts";
import {
  SidebarTakeoverSlotView,
  SidebarTakeoverView,
} from "@shigomori/ui/views/sidebar/SidebarTakeoverView.tsx";

// The page portals its list in, so the list keeps the page's context (the
// device scope). Claims are a count, so one page's cleanup can't drop the next
// page's claim. They're taken in a layout effect, so the tree never paints
// beside the page's list.
const claims = createExternalStore(0);
const slot = createExternalStore<HTMLElement | null>(null);

export function useSidebarTakenOver(): boolean {
  return useExternalStore(claims) > 0;
}

// Shown by its own content rather than by the claim, so the list is laid out
// from its first commit and a reveal on mount has a box to scroll.
export function SidebarTakeoverSlot() {
  return <SidebarTakeoverSlotView slotRef={slot.publish} />;
}

export function SidebarTakeover({
  back,
  actions,
  children,
}: {
  back: { label: string; onClick: () => void };
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const phone = usePhoneLayout();
  useLayoutEffect(() => {
    if (phone) return;
    claims.publish(claims.get() + 1);
    return () => claims.publish(claims.get() - 1);
  }, [phone]);
  const target = useExternalStore(slot);
  if (phone || !target) return null;
  return createPortal(
    <SidebarTakeoverView back={back} actions={actions}>
      {children}
    </SidebarTakeoverView>,
    target,
  );
}
