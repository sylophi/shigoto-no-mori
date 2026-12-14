import { type RefObject, useLayoutEffect, useState } from "react";
import { useThemeRoot, watchTheme } from "../../root.tsx";

const rankOf = (label: HTMLElement) => Number(label.dataset.labelRank);
// A pixel of slack: the leading row shrinks to a fractional width, and the
// two widths round apart without visibly overflowing.
const overflows = (el: HTMLElement | null) =>
  el !== null && el.scrollWidth > el.clientWidth + 1;

// The collapse is a DOM attribute set here, so every step lands in one pass
// before paint. Fonts loading and root theme or layout switches change label
// widths without a resize or mutation, so those re-fit too.
export function useFittedLabels(
  footerRef: RefObject<HTMLElement | null>,
  leadingRef: RefObject<HTMLElement | null>,
): number {
  const [through, setThrough] = useState(0);
  const root = useThemeRoot();
  useLayoutEffect(() => {
    const footer = footerRef.current;
    if (!footer) return;
    const fits = () => !overflows(footer) && !overflows(leadingRef.current);
    let lastWidth = -1;
    const fit = () => {
      lastWidth = footer.clientWidth;
      // Cleared outright: a verb that stops collapsing (an armed delete) drops
      // its rank.
      for (const label of footer.querySelectorAll("[data-collapsed]")) {
        label.removeAttribute("data-collapsed");
      }
      const labels = Array.from(
        footer.querySelectorAll<HTMLElement>("[data-label-rank]"),
      );
      const ranks = [0, ...new Set(labels.map(rankOf))].toSorted(
        (a, b) => a - b,
      );
      let reached = 0;
      for (const rank of ranks) {
        reached = rank;
        for (const label of labels) {
          label.toggleAttribute("data-collapsed", rankOf(label) <= rank);
        }
        if (fits()) break;
      }
      setThrough(reached);
    };
    fit();
    const resize = new ResizeObserver(() => {
      if (footer.clientWidth === lastWidth) return;
      fit();
    });
    resize.observe(footer);
    // Only a rank among the footer's attributes: the collapse is one itself.
    const mutation = new MutationObserver(fit);
    mutation.observe(footer, {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter: ["data-label-rank"],
    });
    const stopTheme = root ? watchTheme(root, fit) : undefined;
    const fonts = footer.ownerDocument.fonts;
    fonts.addEventListener("loadingdone", fit);
    return () => {
      resize.disconnect();
      mutation.disconnect();
      stopTheme?.();
      fonts.removeEventListener("loadingdone", fit);
    };
  }, [root, footerRef, leadingRef]);
  return through;
}
