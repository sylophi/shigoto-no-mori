import type { ReactNode } from "react";
import { Cable } from "lucide-react";
import { Button } from "../../../primitives/button.tsx";
import { TONE_PILL } from "../../../primitives/status-dot.tsx";
import {
  DialogBody,
  DialogFooter,
  DialogHeader,
} from "../../../primitives/dialog.tsx";

export function PortsDialogView({
  remote,
  deviceLabel,
  canForward,
  list,
  actions,
  onClose,
}: {
  remote: boolean;
  deviceLabel: string;
  // The app, not a browser.
  canForward: boolean;
  list: ReactNode;
  actions: ReactNode;
  onClose: () => void;
}) {
  return (
    <>
      <DialogHeader
        tint={TONE_PILL.sky}
        icon={Cable}
        title={remote ? `Ports on ${deviceLabel}` : "Ports"}
        onClose={onClose}
      >
        <p>
          {remote
            ? canForward
              ? "Switch a port on to reach it at localhost here, at a local port of your choosing. A forward stays on while its server is down."
              : `What ${deviceLabel} serves from this worktree. Forwarding needs the app.`
            : "What this worktree serves."}
        </p>
      </DialogHeader>
      <DialogBody>{list}</DialogBody>
      <DialogFooter>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
        {actions}
      </DialogFooter>
    </>
  );
}
