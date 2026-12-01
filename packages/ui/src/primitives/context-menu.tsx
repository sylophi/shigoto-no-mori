import type { ComponentProps } from "react";
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";

import { MenuPopupSurface } from "./dropdown-menu.tsx";
import type { WithoutTitle } from "./tooltip.tsx";

function ContextMenu({ ...props }: ContextMenuPrimitive.Root.Props) {
  return <ContextMenuPrimitive.Root {...props} />;
}

// No data-slot: it would replace the wrapped row's own.
function ContextMenuTrigger({
  ...props
}: WithoutTitle<ContextMenuPrimitive.Trigger.Props>) {
  return <ContextMenuPrimitive.Trigger {...props} />;
}

// No placement props: left unset, Base UI anchors at the pointer.
function ContextMenuContent(props: ComponentProps<typeof MenuPopupSurface>) {
  return <MenuPopupSurface {...props} />;
}

export { ContextMenu, ContextMenuTrigger, ContextMenuContent };
