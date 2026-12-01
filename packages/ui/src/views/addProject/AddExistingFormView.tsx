import type { KeyboardEvent, Ref } from "react";
import { FolderGit2, FolderSearch } from "lucide-react";
import type { BrowseListing } from "../../lib/browseListing.ts";
import { Button } from "../../primitives/button.tsx";
import { PathBrowserView } from "../shared/PathBrowserView.tsx";

export function AddExistingFormView({
  query,
  onQuery,
  inputRef,
  onInputKeyDown,
  highlighted,
  onHighlight,
  browse,
  registeredNames,
  targetIsGitRepo,
  canPrimary,
  pending,
  onPrimary,
  canBrowseUp,
  onAdd,
  onPickFolder,
  confirmKeys,
}: {
  query: string;
  onQuery: (query: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  highlighted: string;
  onHighlight: (value: string) => void;
  browse: BrowseListing;
  registeredNames: ReadonlySet<string>;
  // ↩ adds the repo typed, else scans the folder for repos.
  targetIsGitRepo: boolean;
  canPrimary: boolean;
  pending: boolean;
  onPrimary: () => void;
  canBrowseUp: boolean;
  onAdd: (path: string) => void;
  // This machine's alone: absent on a peer.
  onPickFolder?: () => void;
  // Adds what is typed past a highlighted row.
  confirmKeys: string;
}) {
  const submitLabel = targetIsGitRepo ? "Add" : "Scan for repos in folder";

  return (
    <PathBrowserView
      label="Add project"
      placeholder="Folder path"
      query={query}
      onQuery={onQuery}
      inputRef={inputRef}
      onInputKeyDown={onInputKeyDown}
      highlighted={highlighted}
      onHighlight={onHighlight}
      browse={browse}
      canBrowseUp={canBrowseUp}
      primary={{
        label: (
          <>
            {targetIsGitRepo ? (
              <FolderGit2 className="size-3.5" />
            ) : (
              <FolderSearch className="size-3.5" />
            )}
            {pending && targetIsGitRepo ? "Adding…" : submitLabel}
          </>
        ),
        disabled: !canPrimary || pending,
        onClick: onPrimary,
      }}
      confirmKeys={confirmKeys}
      onPickFolder={onPickFolder}
      renderIcon={(entry) =>
        entry.isGitRepo ? (
          <FolderGit2 className="size-4 text-foreground" />
        ) : undefined
      }
      renderTrailing={(entry, path) =>
        entry.isGitRepo &&
        (registeredNames.has(entry.name) ? (
          <span className="text-xs text-muted-foreground/80">Added</span>
        ) : (
          <div
            className="inline-flex items-center"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            role="presentation"
          >
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onAdd(path)}
            >
              Add
            </Button>
          </div>
        ))
      }
    />
  );
}
