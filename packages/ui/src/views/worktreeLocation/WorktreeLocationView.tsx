import type { ReactNode } from "react";
import { Skeleton } from "../../primitives/skeleton.tsx";
import { PAGE_BODY } from "../shared/PageShellView.tsx";

export function LocationPaneView({ children }: { children: ReactNode }) {
  return (
    <div className={PAGE_BODY}>
      <div className="flex flex-col gap-6">{children}</div>
    </div>
  );
}

export function LocationSkeletonView() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-12 w-full" />
      <div className="space-y-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    </div>
  );
}
