import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
} from "react";
import { Dialog } from "@base-ui/react/dialog";
import { cn } from "../lib/utils.ts";
import { useThemeRoot } from "../root.tsx";

// Escape reaches only the top shell. One with closeOnEscape off still holds
// the top, so the shell under it stays open.
const openShells: symbol[] = [];

// Top-level helper so the cleanup closure only retains the clone, not the React
// tree.
function fadeOut(ghost: HTMLElement) {
  const exits = [ghost, ...ghost.children].flatMap((el) => el.getAnimations());
  void Promise.allSettled(exits.map((a) => a.finished)).then(() =>
    ghost.remove(),
  );
}

export const MODAL_BACKDROP =
  "inset-0 z-50 flex flex-col items-center bg-background/40 p-4 backdrop-blur-[2px] before:h-[calc(10cqh-1rem)]";

interface ModalShellProps {
  label: string;
  onClose: () => void;
  closeOnEscape?: boolean;
  onEscape?: () => void;
  dismissable?: boolean;
  popoverClassName?: string;
  still?: boolean;
  children: ReactNode;
}

export function ModalShell({
  label,
  onClose,
  closeOnEscape = true,
  onEscape,
  dismissable = true,
  popoverClassName,
  still = false,
  children,
}: ModalShellProps) {
  // Document capture listener catches Escape even when focus falls to
  // document.body after a backdrop click.
  const escape = useEffectEvent((e: KeyboardEvent) => {
    if (!(closeOnEscape && dismissable)) return;
    e.preventDefault();
    e.stopPropagation();
    (onEscape ?? onClose)();
  });
  const root = useThemeRoot();
  const [opener] = useState(() => root?.ownerDocument.activeElement ?? null);
  const [backdrop, setBackdrop] = useState<HTMLDivElement | null>(null);
  // Closing unmounts the dialog, so restore focus to the opener before nodes
  // disappear.
  useLayoutEffect(() => {
    if (!backdrop) return;
    return () => {
      const active = backdrop.ownerDocument.activeElement;
      if (
        opener instanceof HTMLElement &&
        (active === null ||
          active === backdrop.ownerDocument.body ||
          backdrop.contains(active))
      ) {
        opener.focus();
      }
    };
  }, [backdrop, opener]);
  useEffect(() => {
    const doc = backdrop?.ownerDocument;
    if (!doc) return;
    const id = Symbol("modal-shell");
    openShells.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || openShells.at(-1) !== id) return;
      // Let nested menus, listboxes, comboboxes, and popovers handle Escape
      // first.
      if (
        e.target instanceof Element &&
        e.target.closest(
          '[role="menu"], [role="listbox"], [data-slot="combobox-popup"], [data-slot="popover-content"]',
        ) !== null
      ) {
        return;
      }
      escape(e);
    };
    doc.addEventListener("keydown", onKey, true);
    return () => {
      doc.removeEventListener("keydown", onKey, true);
      openShells.splice(openShells.indexOf(id), 1);
    };
  }, [backdrop]);
  // Clone on unmount to play exit animations. Track scroll offsets live to
  // avoid forcing layout during commit.
  useLayoutEffect(() => {
    if (!backdrop) return;
    const scrolls = new Map<Element, [number, number]>();
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Element)) return;
      scrolls.set(e.target, [e.target.scrollLeft, e.target.scrollTop]);
    };
    backdrop.addEventListener("scroll", onScroll, true);
    return () => {
      backdrop.removeEventListener("scroll", onScroll, true);
      // Skip exit clone if hidden, reduced-motion, still, or mid-enter
      // animation.
      const doc = backdrop.ownerDocument;
      if (
        still ||
        doc.defaultView?.matchMedia("(prefers-reduced-motion: reduce)")
          .matches ||
        doc.hidden ||
        backdrop.getAnimations().length > 0
      ) {
        return;
      }
      const ghost = backdrop.cloneNode(true) as HTMLElement;
      ghost.inert = true;
      ghost.dataset.closed = "";
      // Insert before the portal so a dialog opening in the same commit stacks
      // above it.
      (backdrop.parentElement ?? backdrop).before(ghost);
      queueMicrotask(() => {
        // StrictMode rehearsal unmount leaves the shell mounted.
        if (backdrop.isConnected) return ghost.remove();
        if (scrolls.size > 0) {
          const originals = [...backdrop.querySelectorAll("*")];
          const copies = ghost.querySelectorAll("*");
          scrolls.forEach(([left, top], el) => {
            copies[originals.indexOf(el)]?.scrollTo(left, top);
          });
        }
        fadeOut(ghost);
      });
    };
  }, [backdrop, still]);
  // Portal to theme root so doubutsu's isolation: isolate on main does not trap
  // the dialog beneath the sidebar.
  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        // Escape is handled by the capture listener above to respect the
        // openShells stack.
        if (!open && dismissable && details.reason === "outside-press") {
          onClose();
        }
      }}
    >
      <Dialog.Portal container={root}>
        <Dialog.Viewport
          ref={setBackdrop}
          className={cn(
            "group/modal fixed",
            !still &&
              "duration-200 ease-(--ease-out-quart) data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0 data-closed:fill-mode-forwards motion-safe:animate-in motion-safe:fade-in-0",
            MODAL_BACKDROP,
          )}
        >
          <Dialog.Popup
            aria-label={label}
            render={
              <ModalBox
                className={cn(
                  "outline-none",
                  !still &&
                    "duration-200 ease-(--ease-out-quart) group-data-closed/modal:duration-150 group-data-closed/modal:fill-mode-forwards motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:slide-in-from-top-2 group-data-closed/modal:animate-out group-data-closed/modal:zoom-out-95",
                  popoverClassName,
                )}
              />
            }
          >
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ModalBox({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      data-slot="modal-shell"
      className={cn(
        "flex max-h-full w-full max-w-xl shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl ring-1 ring-foreground/5",
        className,
      )}
    />
  );
}
