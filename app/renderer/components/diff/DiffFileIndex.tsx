import {
  useEffect,
  useEffectEvent,
  // oxlint-disable-next-line no-restricted-imports -- DiffFileIndex bails out of React Compiler due to useVirtualizer
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  DiffFileIndexView,
  matchingEntries,
} from "@shigomori/ui/views/diff/DiffFileIndexView.tsx";
import { usePhoneLayout } from "@/hooks/ui/useViewport";

// A line of text-xs plus the jump button's padding, or a phone's touch target.
const ROW_HEIGHT_HINT = 24;
const PHONE_ROW_HEIGHT_HINT = 44;
// The list's p-1 sets every row 4px below where the window counts it.
const LIST_PADDING = 4;

type Props = Omit<
  ComponentProps<typeof DiffFileIndexView>,
  "query" | "onQueryChange" | "listRef" | "rowWindow"
>;

// Virtualized: a changes list runs to tens of thousands of rows when a build
// folder or node_modules isn't ignored.
export function DiffFileIndex(props: Props) {
  const { entries, activeKey } = props;
  const [query, setQuery] = useState("");
  const matches = useMemo(
    () => matchingEntries(entries, query),
    [entries, query],
  );
  const listRef = useRef<HTMLDivElement>(null);
  const phone = usePhoneLayout();
  const virtualizer = useVirtualizer({
    count: matches.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => (phone ? PHONE_ROW_HEIGHT_HINT : ROW_HEIGHT_HINT),
    scrollPaddingEnd: LIST_PADDING,
    overscan: 12,
    getItemKey: (index) => matches[index]?.key ?? index,
  });

  // Find can move the pane to a file whose row is out of view. "auto" is
  // the least scroll, so a row in view stays put.
  const reveal = useEffectEvent(() => {
    const index = matches.findIndex((entry) => entry.key === activeKey);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" });
  });
  useEffect(() => {
    reveal();
  }, [activeKey]);

  return (
    <DiffFileIndexView
      {...props}
      query={query}
      onQueryChange={setQuery}
      listRef={listRef}
      rowWindow={{
        height: virtualizer.getTotalSize(),
        rows: virtualizer.getVirtualItems(),
        measureRef: virtualizer.measureElement,
      }}
    />
  );
}
