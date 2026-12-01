import type { WithoutTitle } from "./tooltip.tsx";
import { cn } from "../lib/utils.ts";

// The rest of the props land on the h2, so a SimpleTooltip can wrap it.
export function SectionHeading({
  children,
  className,
  ...props
}: WithoutTitle<React.ComponentProps<"h2">>) {
  return (
    <h2
      className={cn(
        "text-xs font-semibold tracking-wide text-muted-foreground uppercase",
        className,
      )}
      {...props}
    >
      {children}
    </h2>
  );
}

export function SectionIntro({
  title,
  action,
  children,
}: {
  title: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-[1_1_16rem]">
        <SectionHeading className="mb-1">{title}</SectionHeading>
        <p className="text-xs text-muted-foreground">{children}</p>
      </div>
      {action && <div className="-mr-2 shrink-0 phone:mr-0">{action}</div>}
    </div>
  );
}
