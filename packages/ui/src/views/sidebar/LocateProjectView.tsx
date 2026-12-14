import type { KeyboardEvent } from "react";
import { FolderGit2 } from "lucide-react";
import type { BrowseListing } from "../../lib/browseListing.ts";
import { PathBrowserView } from "../shared/PathBrowserView.tsx";
import { RepoRowActionView, repoIconOf } from "../shared/RepoRowPartsView.tsx";

export function LocateProjectView({
  title,
  hint,
  query,
  onQuery,
  onInputKeyDown,
  highlighted,
  onHighlight,
  browse,
  browsable,
  canBrowseUp,
  registeredNames,
  matchNames,
  onLocate,
  onPickFolder,
  confirmKeys,
}: {
  title: string;
  hint: string;
  query: string;
  onQuery: (query: string) => void;
  onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  highlighted: string;
  onHighlight: (value: string) => void;
  browse: BrowseListing & { targetIsGitRepo: boolean; submitTarget: string };
  browsable: boolean;
  canBrowseUp: boolean;
  // Of the listed folder's entries.
  registeredNames: ReadonlySet<string>;
  matchNames: ReadonlySet<string>;
  onLocate: (path: string) => void;
  // This machine's alone: absent on a peer.
  onPickFolder?: () => void;
  confirmKeys: string;
}) {
  return (
    <PathBrowserView
      label={title}
      placeholder="Folder path"
      query={query}
      onQuery={onQuery}
      onInputKeyDown={onInputKeyDown}
      highlighted={highlighted}
      onHighlight={onHighlight}
      browse={browse}
      browsable={browsable}
      canBrowseUp={canBrowseUp}
      hint={hint}
      primary={{
        label: (
          <>
            <FolderGit2 className="size-3.5" />
            Locate
          </>
        ),
        disabled: !browse.targetIsGitRepo,
        onClick: () => onLocate(browse.submitTarget),
      }}
      confirmKeys={confirmKeys}
      onPickFolder={onPickFolder}
      renderIcon={repoIconOf}
      renderTrailing={(entry, path) =>
        entry.isGitRepo && (
          <RepoRowActionView
            added={registeredNames.has(entry.name)}
            match={matchNames.has(entry.name)}
            label="Locate"
            onClick={() => onLocate(path)}
          />
        )
      }
    />
  );
}
