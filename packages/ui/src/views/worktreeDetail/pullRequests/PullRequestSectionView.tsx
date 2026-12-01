import type { ReactNode } from "react";
import { SectionHeading } from "../../../primitives/section-heading.tsx";

export function PullRequestSectionView({
  identity,
  stackList,
  body,
}: {
  identity?: ReactNode;
  stackList?: ReactNode;
  body?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <SectionHeading>Pull request</SectionHeading>
      {identity && (
        <div className="space-y-4">
          {identity}
          {stackList}
          {body}
        </div>
      )}
    </section>
  );
}
