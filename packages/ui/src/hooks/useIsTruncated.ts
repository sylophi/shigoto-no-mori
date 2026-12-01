import { useLayoutEffect, useRef, useState } from "react";

// A pixel of slack on height: a fractional line box rounds the two heights
// apart without overflow.
export function isTruncated(el: Element): boolean {
  return (
    el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1
  );
}

// Re-checks on `content` changes too, which can overflow a box that keeps its
// size.
export function useIsTruncated<T extends HTMLElement>(
  content?: unknown,
): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [truncated, setTruncated] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setTruncated(isTruncated(el));
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [content]);

  return [ref, truncated];
}
