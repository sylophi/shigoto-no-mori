// On a wide viewport the forest is the sidebar, so the page has nothing to
// show but a pointer to it.
import type { ReactNode } from "react";
import { CenteredMessage } from "../primitives/centered-message.tsx";

export function ForestPageView({
  phone,
  sidebar,
}: {
  phone: boolean;
  sidebar: ReactNode;
}) {
  if (!phone) {
    return <CenteredMessage>Pick a worktree from the sidebar.</CenteredMessage>;
  }
  return (
    <div data-doubutsu-page="forest" className="flex h-full flex-col">
      {sidebar}
    </div>
  );
}
