import { useUpdateAll } from "@/hooks/system/useUpdater";
import type { OutdatedDevice } from "@/lib/updates";
import { CONFIRM_QUICK_MS, useConfirmTwice } from "@/hooks/ui/useConfirmTwice";
import { UpdateAllButtonView } from "@shigomori/ui/views/settings/UpdateAllButtonView.tsx";

export function UpdateAllButton({ outdated }: { outdated: Outdated }) {
  const { update, updating } = useUpdateAll(outdated);
  const confirm = useConfirmTwice(CONFIRM_QUICK_MS);
  return (
    <UpdateAllButtonView
      armed={confirm.armed}
      updating={updating}
      onClick={() => confirm.trigger(update)}
    />
  );
}

type Outdated = Readonly<Record<string, OutdatedDevice>>;

// One device behind is its own Restart to update.
export function offersUpdateAll(outdated: Outdated): boolean {
  return Object.keys(outdated).length >= 2;
}
