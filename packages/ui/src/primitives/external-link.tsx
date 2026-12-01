import { cn } from "../lib/utils.ts";
import { useOutside } from "../outside.tsx";

export function ExternalLink({
  href,
  errorTitle = "Couldn't open link",
  className,
  children,
}: {
  href: string;
  errorTitle?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const { openUrl } = useOutside();
  return (
    <button
      type="button"
      // In running text the phone's 44px hit area would cover nearby lines.
      data-no-hit-area
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openUrl(href, errorTitle);
      }}
      className={cn(
        "underline underline-offset-2 hover:text-foreground",
        className,
      )}
    >
      {children ?? "Learn more"}
    </button>
  );
}
