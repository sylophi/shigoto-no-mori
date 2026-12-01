import { useState, type KeyboardEvent } from "react";
import { FolderPickerView } from "@shigomori/ui/views/shared/FolderPickerView.tsx";
import { isBrowseRow } from "@shigomori/ui/views/shared/BrowseListPartsView.tsx";
import { ModalShell } from "@shigomori/ui/primitives/modal-shell.tsx";
import { useBrowseListing } from "@/hooks/fs/useBrowseListing";
import { useDeviceReach } from "@/hooks/remote/useDevices";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useBinding } from "@/hooks/ui/useKeymap";
import { notifyError } from "@/lib/toast";
import {
  ensureTrailingSep,
  normalizeForSubmit,
} from "@shigomori/contracts/projectPaths";
import { useApi } from "@/lib/runtime/pageApi";

export function FolderPickerModal({
  initialPath,
  title = "Pick a folder",
  confirmLabel = "Use this folder",
  hint,
  onPick,
  onClose,
}: {
  initialPath?: string;
  title?: string;
  confirmLabel?: string;
  hint?: string;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const confirmKeys = useBinding("confirm");
  // The trailing separator makes the listing fire at once rather than treat the
  // basename as a leaf filter.
  const seed = initialPath ? ensureTrailingSep(initialPath) : "~/";
  const [query, setQuery] = useState<string>(seed);
  // The native dialog can only pick a path on this machine.
  const { deviceId, remote } = useHostScope();
  const reach = useDeviceReach(deviceId).kind;
  const browsable = reach === "this" || reach === "live";
  const [highlighted, setHighlighted] = useState<string>("");
  const browse = useBrowseListing({
    query,
    setQuery,
    setHighlighted,
    enabled: browsable,
  });
  const { paths, listingEnabled, listing, leafFilter, error, canBrowseUp } =
    browse;

  // With the input ending in "/" it's the listed folder, otherwise the typed name
  // under it, whose parent is what's listed.
  const confirmTarget =
    listingEnabled && listing
      ? `${leafFilter ? ensureTrailingSep(listing.path) : listing.path}${leafFilter}`
      : normalizeForSubmit(query);
  const canConfirm = paths.isFolder(confirmTarget) && !(browsable && error);

  const confirm = () => {
    if (!canConfirm) return;
    onPick(confirmTarget);
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (
      confirmKeys.matches(e) ||
      (e.key === "Enter" && !isBrowseRow(highlighted))
    ) {
      e.preventDefault();
      e.stopPropagation();
      confirm();
      return;
    }
    if (e.key === "ArrowLeft" && canBrowseUp && !leafFilter) {
      e.preventDefault();
      e.stopPropagation();
      browse.browseUp();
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

  const pickViaDialog = async () => {
    const defaultPath = listing?.path;
    let picked: string | null;
    try {
      picked = await api.run(
        api.dialog.pickFolder({
          title,
          buttonLabel: confirmLabel,
          message: hint,
          defaultPath,
        }),
      );
    } catch (err) {
      // Cancelling resolves to null, so a rejection is a real failure.
      notifyError("Couldn't open the folder picker", err);
      return;
    }
    if (picked) onPick(picked);
  };

  return (
    // The input's handler owns Escape so it can also exit typeahead.
    <ModalShell label={title} onClose={onClose} closeOnEscape={false}>
      <FolderPickerView
        title={title}
        confirmLabel={confirmLabel}
        hint={hint}
        query={query}
        setQuery={setQuery}
        onInputKeyDown={onInputKeyDown}
        highlighted={highlighted}
        setHighlighted={setHighlighted}
        browse={browse}
        browsable={browsable}
        canBrowseUp={canBrowseUp}
        canConfirm={canConfirm}
        onConfirm={confirm}
        onPickFolder={remote ? undefined : () => void pickViaDialog()}
        confirmKeys={confirmKeys.label}
      />
    </ModalShell>
  );
}
