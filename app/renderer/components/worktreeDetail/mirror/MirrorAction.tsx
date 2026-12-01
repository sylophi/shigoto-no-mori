// The dialog mounts under the runner's scope, so its reads and controls go to
// the device running the session whichever page this is.
import { useEffect, useState, useEffectEvent } from "react";
import { RefreshCw } from "lucide-react";
import type { MirrorSession } from "@shigomori/contracts/modules/mirror";
import type { Worktree } from "@shigomori/contracts/schemas";
import { DeviceScope, useHostScope } from "@/hooks/remote/useHostScope";
import {
  useWorktreeMirrorLinks,
  type WorktreeMirrorLink,
} from "@/hooks/remote/useMirrors";
import { useWorktreeNav } from "@/hooks/worktrees/useWorktreeNav";
import { FooterActionButtonView } from "@shigomori/ui/views/worktreeDetail/FooterActionButtonView.tsx";
import { LABEL_RANK } from "@shigomori/ui/views/worktreeDetail/FooterVerbView.tsx";
import { TONE_TEXT } from "@shigomori/ui/primitives/status-dot.tsx";
import { cn } from "@shigomori/ui/lib/utils.ts";
import { MirrorManageDialog } from "./MirrorManageDialog";
import { useMirrorView } from "./useMirrorView";

export function MirrorAction({
  worktree,
  asked,
  onOpened,
}: {
  worktree: Worktree;
  asked: boolean;
  onOpened: () => void;
}) {
  const links = useWorktreeMirrorLinks(worktree);
  const first = links.find(
    (link) => link.session !== undefined && link.runnerApi !== undefined,
  );
  return links.map((link) =>
    link.session === undefined ? null : (
      <MirrorLinkAction
        key={link.runnerDeviceId}
        worktree={worktree}
        link={link}
        session={link.session}
        asked={asked && link === first}
        onOpened={onOpened}
      />
    ),
  );
}

function MirrorLinkAction({
  worktree,
  link,
  session,
  asked,
  onOpened,
}: {
  worktree: Worktree;
  link: WorktreeMirrorLink;
  session: MirrorSession;
  asked: boolean;
  onOpened: () => void;
}) {
  const { deviceId: pageDeviceId } = useHostScope();
  const nav = useWorktreeNav();
  // Open for this link, whatever its session id: an ignore change re-opens the
  // session under a new one, and the dialog stays.
  const [open, setOpen] = useState(false);
  const opened = useEffectEvent(onOpened);
  useEffect(() => {
    if (!asked) return;
    setOpen(true);
    opened();
  }, [asked]);
  // Closed rather than derived, so it stays closed when the runner is back.
  if (open && link.runnerApi === undefined) setOpen(false);
  const mirror = useMirrorView(link, session);
  const { view, names } = mirror;
  const pageIsCopy =
    session.deviceId === pageDeviceId && session.worktreeId === worktree.id;
  const runnerApi = link.runnerApi;
  return (
    <>
      <FooterActionButtonView
        rank={LABEL_RANK.mirror}
        icon={
          <RefreshCw
            className={cn(
              TONE_TEXT[view.tone],
              view.spinning && "animate-spin",
            )}
          />
        }
        label={
          view.tone === "emerald" || view.tone === "sky"
            ? "Mirroring"
            : view.label
        }
        tip={`${view.label} with ${names.other}${view.detail === "" ? "" : `: ${view.detail}`}`}
        disabledReason={runnerApi === undefined ? view.detail : undefined}
        onClick={() => setOpen(true)}
      />
      {open && runnerApi !== undefined && (
        <DeviceScope deviceId={link.runnerDeviceId}>
          <MirrorManageDialog
            session={session}
            {...mirror}
            onClose={() => setOpen(false)}
            onStopped={(removedCopy) => {
              if (pageIsCopy && removedCopy) {
                nav.toFallback([worktree.id], true);
              }
            }}
          />
        </DeviceScope>
      )}
    </>
  );
}
