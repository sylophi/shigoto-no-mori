import { KEYS } from "../../lib/keys.ts";
import type { KeyboardEvent, ReactNode, Ref } from "react";
import { Command } from "cmdk";
import { Folder, HardDrive, House } from "lucide-react";
import { isAnchoredPath } from "@shigomori/contracts/projectPaths";
import type { BrowseListing } from "../../lib/browseListing.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../primitives/button.tsx";
import { ChipButton } from "../../primitives/chip-button.tsx";
import {
  keepFocusInInput,
  MODAL_COMMAND_CLASS,
} from "../../primitives/cmdk-classes.ts";
import {
  FILE_MANAGER_NAME,
  FileManagerIcon,
} from "../../primitives/file-manager.tsx";
import { FooterRow } from "../../primitives/footer-row.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import {
  BrowseKeyHintsView,
  BrowseListView,
  isBrowseRow,
} from "./BrowseListPartsView.tsx";

type BrowseEntry = BrowseListing["filtered"][number];

export function PathBrowserView({
  label,
  placeholder,
  query,
  onQuery,
  inputRef,
  onInputKeyDown,
  highlighted,
  onHighlight,
  browse,
  browsable = true,
  canBrowseUp,
  primary,
  confirmKeys,
  onPickFolder,
  hint,
  renderIcon,
  renderTrailing,
}: {
  label: string;
  placeholder: string;
  query: string;
  onQuery: (query: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  highlighted: string;
  onHighlight: (value: string) => void;
  browse: BrowseListing;
  browsable?: boolean;
  canBrowseUp: boolean;
  primary: { label: ReactNode; disabled: boolean; onClick: () => void };
  // With no row highlighted, ↩ does.
  confirmKeys: string;
  onPickFolder?: () => void;
  hint?: string;
  renderIcon?: (entry: BrowseEntry) => ReactNode;
  renderTrailing?: (entry: BrowseEntry, path: string) => ReactNode;
}) {
  const { paths, browseDir, leafFilter, listing, isLoading, error, filtered } =
    browse;
  const hasHighlighted = isBrowseRow(highlighted);

  return (
    <Command
      label={label}
      loop
      shouldFilter={false}
      value={highlighted}
      onValueChange={onHighlight}
      className={cn(MODAL_COMMAND_CLASS, "flex-1")}
    >
      <div
        data-slot="search-row"
        className="relative flex items-center gap-2 border-b border-border px-3 py-2"
      >
        <Command.Input
          ref={inputRef}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the input is the path, and the flow starts there
          autoFocus
          // A half-typed clone URL is no path to respell.
          value={isAnchoredPath(query) ? paths.show(query) : query}
          onValueChange={(typed) => onQuery(paths.read(typed))}
          onKeyDown={onInputKeyDown}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent py-1 font-mono text-sm outline-none placeholder:font-sans placeholder:text-muted-foreground"
        />
        {onPickFolder && (
          <SimpleTooltip tip={`Choose in ${FILE_MANAGER_NAME}`}>
            <IconButton
              aria-label={`Choose in ${FILE_MANAGER_NAME}`}
              onMouseDown={keepFocusInInput}
              onClick={onPickFolder}
            >
              <FileManagerIcon />
            </IconButton>
          </SimpleTooltip>
        )}
      </div>
      {hint && (
        <p className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
          {hint}
        </p>
      )}

      {browsable && (
        <>
          {browse.volumes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-b border-border px-3 py-2">
              <ChipButton
                onMouseDown={keepFocusInInput}
                onClick={() => browse.jumpTo("~/")}
              >
                <House className="size-3.5" />
                Home
              </ChipButton>
              {browse.volumes.map((volume) => (
                <ChipButton
                  key={volume.path}
                  onMouseDown={keepFocusInInput}
                  onClick={() => browse.jumpTo(volume.path)}
                >
                  <HardDrive className="size-3.5" />
                  {volume.name}
                </ChipButton>
              ))}
            </div>
          )}
          <BrowseListView
            entries={filtered}
            pathOf={(entry) => `${browseDir}${entry.name}`}
            highlighted={highlighted}
            onUp={canBrowseUp ? browse.browseUp : undefined}
            onOpen={(entry) => browse.browseTo(entry.name)}
            renderIcon={(entry) =>
              renderIcon?.(entry) ?? (
                <Folder className="size-4 text-muted-foreground/80" />
              )
            }
            renderTrailing={renderTrailing}
            loading={isLoading && !listing}
            error={error !== null}
            noMatch={
              leafFilter.length > 0
                ? `No folders matching “${leafFilter}”.`
                : undefined
            }
            className="min-h-0 flex-1 p-2"
          />
        </>
      )}

      <FooterRow>
        {browsable && (
          <BrowseKeyHintsView enterFolder={hasHighlighted} goUp={canBrowseUp} />
        )}
        <Button
          size="xs"
          className="ml-auto"
          keys={hasHighlighted ? confirmKeys : KEYS.enter}
          onMouseDown={keepFocusInInput}
          onClick={primary.onClick}
          disabled={primary.disabled}
        >
          {primary.label}
        </Button>
      </FooterRow>
    </Command>
  );
}
