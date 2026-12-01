// On a wide viewport the page stays put rather than redirecting: a phone
// turned to landscape crosses the breakpoint, and turning back should find
// the forest where it was.
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { SidebarViewSchema } from "@shigomori/contracts/schemas";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { ForestPageView } from "@shigomori/ui/views/ForestPageView.tsx";
import {
  useSetSidebarView,
  useSidebarView,
  useSidebarViewSettled,
} from "@/hooks/projects/useSidebarView";
import { usePhoneLayout } from "@/hooks/ui/useViewport";

const route = getRouteApi("/forest/$view");

export function ForestPage() {
  const phone = usePhoneLayout();
  const param = route.useParams().view;
  const view = Schema.is(SidebarViewSchema)(param) ? param : "projects";
  // Being on a forest tab makes it the preferred view however it was reached,
  // so the tab bar and back bar agree with the route.
  const preferred = useSidebarView();
  const { mutate: setView } = useSetSidebarView();
  // Not written as the stored view moves: a failed write puts it back, which
  // must not ask for the write again.
  const settled = useSidebarViewSettled();
  const follow = useEffectEvent(() => {
    if (preferred !== view) setView(view);
  });
  useEffect(() => {
    if (phone && settled) follow();
  }, [phone, view, settled]);
  return (
    <ForestPageView
      phone={phone}
      sidebar={<Sidebar footer={false} view={view} />}
    />
  );
}
