import type { ReactNode } from "react";
import { SectionHeading } from "../../primitives/section-heading.tsx";
import { Skeleton } from "../../primitives/skeleton.tsx";
import { usersAlone } from "../../lib/usersAlone.ts";

export function LaunchSectionView({
  tools,
  scripts,
  scriptsLoading = false,
}: {
  tools?: ReactNode;
  scripts: ReactNode;
  // Holds the heading on a peer's page so the section doesn't pop in above the
  // rest.
  scriptsLoading?: boolean;
}) {
  return (
    <section className="space-y-3">
      <SectionHeading>Launch</SectionHeading>
      {/* One wrapping group of pills, so the rows sit a pill-gap apart. */}
      <div className="space-y-2" {...usersAlone("run")}>
        {tools}
        {scriptsLoading ? (
          <div className="flex items-center gap-2" aria-label="Loading scripts">
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-20" />
          </div>
        ) : (
          scripts
        )}
      </div>
    </section>
  );
}
