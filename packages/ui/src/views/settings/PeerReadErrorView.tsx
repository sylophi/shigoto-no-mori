import { SectionHeading } from "../../primitives/section-heading.tsx";

// Said here since the toast layer stays silent for a peer (gatedHostReadMeta).
export function PeerReadErrorView({
  what,
  device,
  message,
  heading,
}: {
  what: string;
  device: string;
  message: string;
  heading?: string;
}) {
  const note = (
    <p className="text-xs text-muted-foreground select-text">
      Couldn&apos;t check {what} on {device}: {message}
    </p>
  );
  if (heading === undefined) return note;
  return (
    <section className="space-y-3">
      <SectionHeading className="mb-1">{heading}</SectionHeading>
      {note}
    </section>
  );
}
