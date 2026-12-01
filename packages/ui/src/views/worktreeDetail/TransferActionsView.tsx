// Drawn twice, the footer part with the open dialog and the option part, so
// the dialog outlives the popover that opened it.
import type { ReactNode } from "react";
import { RefreshCw, Shovel } from "lucide-react";
import { FooterActionButtonView } from "./FooterActionButtonView.tsx";
import { LABEL_RANK } from "./FooterVerbView.tsx";
import { OptionActionView } from "./WorktreeOptionsView.tsx";

export type TransferDialog = "mirror" | "transplant" | null;

export function TransferActionsView({
  part,
  here,
  mirror,
  transplant,
  dialog,
  onOpen,
}: {
  part: "footer" | "option";
  // A peer's worktree, coming to this device.
  here: boolean;
  mirror: { blocker: string | undefined } | null;
  transplant: boolean;
  dialog: ReactNode;
  onOpen: (dialog: "mirror" | "transplant") => void;
}) {
  const where = here ? "this device" : "another device";
  if (part === "option") {
    return (
      transplant && (
        <OptionActionView
          icon={<Shovel />}
          label="Transplant"
          description={`Move this worktree to ${where}.`}
          onClick={() => onOpen("transplant")}
        />
      )
    );
  }
  return (
    <>
      {mirror && (
        <FooterActionButtonView
          rank={LABEL_RANK.mirrorTo}
          icon={<RefreshCw />}
          label="Mirror"
          tip={`Keep a live copy of this worktree on ${where}`}
          disabledReason={mirror.blocker}
          onClick={() => onOpen("mirror")}
        />
      )}
      {dialog}
    </>
  );
}
