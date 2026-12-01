import type { ClipboardEvent } from "react";
import { CopyButton } from "./copy-button.tsx";
import { SimpleTooltip } from "./tooltip.tsx";
import { cn } from "../lib/utils.ts";
import { useShortPath } from "../hooks/useShortPath.ts";
import { shownFullPath } from "../lib/devicePaths.ts";

interface PathSpanProps {
  path: string;
  home: string | null | undefined;
  className?: string;
  copyable?: boolean;
}

// Abbreviates middle segments to fit the measured width. Give it truncating
// styles (`min-w-0 truncate`) so the layout still bounds it and CSS truncate
// is the floor. Copying always yields the full path.
export function PathSpan({
  path,
  home,
  className,
  copyable = false,
}: PathSpanProps) {
  const [ref, display, shortened] = useShortPath(path, home);
  const full = shownFullPath(path, home);
  if (copyable) {
    return (
      <SimpleTooltip whenTruncated={!shortened} tip={full}>
        <span
          ref={ref}
          className={cn(
            "group/copy flex min-w-0 items-center gap-1 select-text",
            className,
          )}
        >
          <span className="min-w-0 truncate">{display}</span>
          <CopyButton value={full} label="Copy path" />
        </span>
      </SimpleTooltip>
    );
  }
  const handleCopy = (e: ClipboardEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.clipboardData.setData("text/plain", full);
  };
  return (
    <SimpleTooltip whenTruncated={!shortened} tip={full}>
      <span
        ref={ref}
        className={cn("select-text", className)}
        onCopy={handleCopy}
      >
        {display}
      </span>
    </SimpleTooltip>
  );
}
