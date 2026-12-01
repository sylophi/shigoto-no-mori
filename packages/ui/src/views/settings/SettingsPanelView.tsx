import { type ReactNode, useState } from "react";
import { PAGE_BODY } from "../shared/PageShellView.tsx";

// Kept mounted after the first visit so a form keeps its state, while a
// peer's form never visited costs no round trip for its config.
export function MountOnceVisited({
  visited,
  children,
}: {
  visited: boolean;
  children: ReactNode;
}) {
  const [shown, setShown] = useState(visited);
  if (visited && !shown) setShown(true);
  return shown ? children : null;
}

// Its own scroll region, so each section keeps its scroll position.
export function SettingsPanelView({
  id,
  active,
  children,
}: {
  id: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div id={id} hidden={!active} className={PAGE_BODY}>
      <MountOnceVisited visited={active}>
        <div className="flex flex-col gap-10">{children}</div>
      </MountOnceVisited>
    </div>
  );
}
