import { PullReviewStep, type PullReviewProps } from "../flow/PullReview";

export function MirrorReview(props: PullReviewProps) {
  return (
    <PullReviewStep
      {...props}
      link="mirror"
      sourceHeading="Original"
      destinationHeading="Copy"
      idleNote=""
      startLabel="Start mirroring"
    />
  );
}
