import type { KeyboardEvent } from "react";
import { isBrowseRow } from "@shigomori/ui/views/shared/BrowseListPartsView.tsx";
import { useBinding } from "@/hooks/ui/useKeymap";
import { useApi } from "@/lib/runtime/pageApi";
import { notifyError } from "@/lib/toast";

// A path picker's input keys. The input owns Escape so it can also exit
// typeahead.
export function usePathPickerKeys({
  query,
  highlighted,
  canBrowseUp,
  leafFilter,
  browseUp,
  onConfirm,
  onClose,
}: {
  query: string;
  highlighted: string;
  canBrowseUp: boolean;
  leafFilter: string;
  browseUp: () => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const confirmKeys = useBinding("confirm");
  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (
      confirmKeys.matches(e) ||
      (e.key === "Enter" && !isBrowseRow(highlighted))
    ) {
      e.preventDefault();
      e.stopPropagation();
      onConfirm();
      return;
    }
    if (e.key === "ArrowLeft" && canBrowseUp && !leafFilter) {
      e.preventDefault();
      e.stopPropagation();
      browseUp();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "Backspace" && query === "") {
      e.preventDefault();
      onClose();
    }
  };
  return { onInputKeyDown, confirmKeys: confirmKeys.label };
}

// The native dialog, on this machine only. Null when cancelled or failed.
export function usePickFolderNatively() {
  const api = useApi();
  return async (options: {
    title: string;
    buttonLabel: string;
    message?: string | undefined;
    defaultPath?: string | undefined;
  }): Promise<string | null> => {
    try {
      return await api.run(api.dialog.pickFolder(options));
    } catch (err) {
      // Cancelling resolves to null, so a rejection is a real failure.
      notifyError("Couldn't open the folder picker", err);
      return null;
    }
  };
}
