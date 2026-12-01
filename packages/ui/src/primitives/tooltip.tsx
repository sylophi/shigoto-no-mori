import {
  cloneElement,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useRef,
  useState,
} from "react";
import { mergeProps } from "@base-ui/react/merge-props";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import type { HTMLProps } from "@base-ui/react/types";
import { isTruncated } from "../hooks/useIsTruncated.ts";

import { useThemeRoot } from "../root.tsx";

// Native tooltips are banned, and the lint rule can't see through a
// wrapper component, so wrappers drop `title` from their props type.
type WithoutTitle<Props> = Omit<Props, "title">;

type TooltipChild = ReactElement<
  HTMLProps & { ref?: Ref<HTMLElement>; disabled?: boolean }
>;

function TooltipPopup({
  anchor,
  children,
}: {
  anchor?: TooltipPrimitive.Positioner.Props["anchor"];
  children: ReactNode;
}) {
  return (
    <TooltipPrimitive.Portal container={useThemeRoot()}>
      <TooltipPrimitive.Positioner
        anchor={anchor}
        sideOffset={4}
        className="isolate z-50"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className="z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background has-data-[slot=kbd]:pr-1.5 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95"
        >
          {children}
          <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground data-[side=bottom]:top-1 data-[side=inline-end]:top-1/2! data-[side=inline-end]:-left-1 data-[side=inline-end]:-translate-y-1/2 data-[side=inline-start]:top-1/2! data-[side=inline-start]:-right-1 data-[side=inline-start]:-translate-y-1/2 data-[side=left]:top-1/2! data-[side=left]:-right-1 data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2! data-[side=right]:-left-1 data-[side=right]:-translate-y-1/2 data-[side=top]:-bottom-2.5" />
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

// The child must accept ref and event props on its root. A falsy tip
// keeps the same tree, so a tip that comes and goes doesn't remount the
// child and take its focus. A disabled child gets a `display: contents`
// span around it, since React drops mouse handlers on disabled elements.
// `whenTruncated` opens only while the text is cut off. `lazy` defers
// building the tooltip until then, which remounts the child once, so keep
// it to plain text that nothing anchors to or focuses.
function SimpleTooltip({
  tip,
  delay = 500,
  whenTruncated,
  lazy,
  children,
}: {
  tip: ReactNode;
  delay?: number;
  whenTruncated?: boolean;
  lazy?: boolean;
  children: TooltipChild;
}) {
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const [armed, setArmed] = useState(false);
  const childDisabled = Boolean(children.props.disabled);
  // Destructured: a `.ref` member read in render is a ref read to the compiler.
  const { ref: childRef } = children.props;
  if (lazy && whenTruncated && !armed && !childDisabled) {
    return cloneElement(children, {
      onPointerEnter: (event: PointerEvent<HTMLElement>) => {
        children.props.onPointerEnter?.(event);
        if (overflows(event.currentTarget)) setArmed(true);
      },
    });
  }
  return (
    <TooltipPrimitive.Root
      disabled={!tip}
      onOpenChange={(open, details) => {
        if (open && whenTruncated && !overflows(details.trigger)) {
          details.cancel();
        }
      }}
    >
      {/* No data-slot on the trigger: it would replace the child's own.
          No Tooltip.Provider: its grouping pops up every hint the pointer
          sweeps past. */}
      {childDisabled ? (
        <TooltipPrimitive.Trigger
          render={
            <span ref={wrapperRef} className="contents">
              {children}
            </span>
          }
          delay={delay}
        />
      ) : (
        <TooltipPrimitive.Trigger
          ref={childRef}
          render={withoutOpenState(children)}
          delay={delay}
        />
      )}
      {/* A contents span has no box to place the tip against. */}
      <TooltipPopup
        anchor={
          childDisabled
            ? () => wrapperRef.current?.firstElementChild ?? null
            : undefined
        }
      >
        {/* One flex item, or the popup's gap spaces out every text run. */}
        <span className="whitespace-pre-line">{tip}</span>
      </TooltipPopup>
    </TooltipPrimitive.Root>
  );
}

// Drops the tooltip's data-popup-open, which menus and popovers also set
// on their triggers, so a hint over one would show it open.
function withoutOpenState(child: TooltipChild) {
  return ({
    "data-popup-open": _open,
    ...props
  }: HTMLProps & { "data-popup-open"?: string }) =>
    cloneElement(child, { ...mergeProps(props, child.props), ref: props.ref });
}

// Overflow that isn't clipped (a rotated icon's corners) is still on screen.
function overflows(trigger: Element | undefined): boolean {
  if (!trigger) return false;
  return [trigger, ...trigger.querySelectorAll("*")].some(
    (el) =>
      isTruncated(el) &&
      el.ownerDocument.defaultView?.getComputedStyle(el).overflow !== "visible",
  );
}

export type { WithoutTitle };
export { SimpleTooltip };
