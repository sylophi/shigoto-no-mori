import type { ReactNode } from "react";

export function PullRequestBodyView({
  mergeBox,
  closedBox,
  mergedPrimaryBox,
}: {
  mergeBox?: ReactNode;
  closedBox?: ReactNode;
  mergedPrimaryBox?: ReactNode;
}) {
  return (
    <div className="space-y-4">
      {mergeBox}
      {closedBox}
      {mergedPrimaryBox}
    </div>
  );
}
