import type { KeyboardEvent } from "react";
import type { BrowseListing } from "../../lib/browseListing.ts";
import { PathBrowserView } from "./PathBrowserView.tsx";

export function FolderPickerView({
  title,
  confirmLabel,
  hint,
  query,
  setQuery,
  onInputKeyDown,
  highlighted,
  setHighlighted,
  browse,
  browsable,
  canBrowseUp,
  canConfirm,
  onConfirm,
  onPickFolder,
  confirmKeys,
}: {
  title: string;
  confirmLabel: string;
  hint?: string;
  query: string;
  setQuery: (value: string) => void;
  onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  highlighted: string;
  setHighlighted: (value: string) => void;
  browse: BrowseListing;
  browsable?: boolean;
  canBrowseUp: boolean;
  canConfirm: boolean;
  onConfirm: () => void;
  onPickFolder?: () => void;
  confirmKeys: string;
}) {
  return (
    <PathBrowserView
      label={title}
      placeholder={`Enter a path (e.g. ${browse.paths.show("~/projects/")})`}
      query={query}
      onQuery={setQuery}
      onInputKeyDown={onInputKeyDown}
      highlighted={highlighted}
      onHighlight={setHighlighted}
      browse={browse}
      browsable={browsable}
      canBrowseUp={canBrowseUp}
      primary={{
        label: confirmLabel,
        disabled: !canConfirm,
        onClick: onConfirm,
      }}
      confirmKeys={confirmKeys}
      onPickFolder={onPickFolder}
      hint={hint}
    />
  );
}
