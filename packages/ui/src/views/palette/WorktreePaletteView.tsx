import { KEYS } from "../../lib/keys.ts";
import { noMatch } from "@shigomori/contracts/words";
import type { KeyboardEvent, ReactNode } from "react";
import { Command, useCommandState } from "cmdk";
import { ArrowDown, ArrowUp } from "lucide-react";
import { KbdHint } from "../../primitives/kbd.tsx";
import {
  EMPTY_CLASS,
  INPUT_CLASS,
  keepFocusInInput,
  MODAL_COMMAND_CLASS,
} from "../../primitives/cmdk-classes.ts";
import { BranchLabel } from "../../primitives/branch-label.tsx";
import { DeviceBadgeView } from "../sidebar/DeviceBadgeView.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { PaneKeysProvider } from "./PaletteItemView.tsx";
import type { PaletteRow } from "./paletteEntries.ts";
import { FooterRow } from "../../primitives/footer-row.tsx";

const ENTER_LABELS: Record<PaletteRow["kind"], string> = {
  worktree: "Open",
  project: "Open",
  page: "Open",
  create: "Create",
};

export function PaletteDialogView({
  picked,
  highlighted,
  onHighlight,
  chip,
  query,
  onQueryChange,
  onInputKeyDown,
  list,
  emptyList,
  verbs,
  current,
  changesKeys,
}: {
  // The verbs hold the keys, not the list.
  picked: boolean;
  highlighted: string;
  onHighlight: (value: string) => void;
  chip: ReactNode;
  query: string;
  onQueryChange: (query: string) => void;
  onInputKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  list: ReactNode;
  emptyList: string;
  verbs: ReactNode;
  current: PaletteRow["kind"] | undefined;
  changesKeys: string;
}) {
  // Keyed by stage: the pane holding the keys changes, and a fresh
  // mount keeps the highlight it is handed.
  return (
    <Command
      key={picked ? "verbs" : "list"}
      label="Worktrees"
      loop
      shouldFilter={false}
      value={highlighted}
      onValueChange={onHighlight}
      className={cn(MODAL_COMMAND_CLASS, "flex-1")}
    >
      <div
        data-slot="search-row"
        className="flex items-center gap-2 border-b border-border px-3 py-2"
      >
        {chip}
        {picked ? (
          <Command.Input
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the verbs just took the keys
            autoFocus
            value={query}
            onValueChange={onQueryChange}
            onKeyDown={onInputKeyDown}
            placeholder="Search actions…"
            className={INPUT_CLASS}
          />
        ) : (
          <ListInput
            value={query}
            onValueChange={onQueryChange}
            onKeyDown={onInputKeyDown}
          />
        )}
      </div>

      {/* The panes scroll, not the list: cmdk's sizer (the list's one
          child) is the row that holds them, filling what's left. */}
      <Command.List
        onMouseDown={keepFocusInInput}
        className="flex min-h-0 flex-1 flex-col [&>[cmdk-list-sizer]]:flex [&>[cmdk-list-sizer]]:min-h-0 [&>[cmdk-list-sizer]]:flex-1"
      >
        <div
          className={cn(
            "min-w-0 flex-1 overflow-y-auto p-2",
            picked && "opacity-60 phone:hidden",
          )}
        >
          <PaneKeysProvider value={!picked}>{list}</PaneKeysProvider>
          {!picked && (
            <Command.Empty className={EMPTY_CLASS}>{emptyList}</Command.Empty>
          )}
        </div>
        <div
          data-slot="palette-verbs"
          className={cn(
            "w-64 shrink-0 overflow-y-auto border-l border-border bg-muted/30 p-2 phone:w-auto phone:flex-1 phone:border-l-0",
            !picked && "phone:hidden",
          )}
        >
          <PaneKeysProvider value={picked}>{verbs}</PaneKeysProvider>
          {picked && (
            <Command.Empty className={EMPTY_CLASS}>
              {noMatch("actions")}
            </Command.Empty>
          )}
        </div>
      </Command.List>

      <FooterRow>
        <KbdHint
          keys={[<ArrowUp key="up" />, <ArrowDown key="down" />]}
          label="Navigate"
        />
        <KbdHint
          keys={[KEYS.enter]}
          label={picked ? "Run" : ENTER_LABELS[current ?? "worktree"]}
        />
        {picked ? (
          <KbdHint keys={[KEYS.backspace]} label="Back" />
        ) : (
          <>
            {current === "worktree" && (
              <KbdHint keys={[changesKeys]} label="Changes" />
            )}
            <KbdHint keys={[KEYS.tab]} label="Actions" />
          </>
        )}
      </FooterRow>
    </Command>
  );
}

// Not cmdk's own input: cmdk moves the highlight to the first row on every
// query change, including putting the list's query back after the verbs,
// which would lose the row they were for.
function ListInput({
  value,
  onValueChange,
  onKeyDown,
}: {
  value: string;
  onValueChange: (value: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const activeId = useCommandState((state) => state.selectedItemId);
  return (
    <input
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- the palette just opened
      autoFocus
      type="text"
      aria-activedescendant={activeId}
      aria-label="Search worktrees"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
      onKeyDown={onKeyDown}
      placeholder="Search worktrees, projects, devices, PRs…"
      className={INPUT_CLASS}
    />
  );
}

export function PickedChipView({
  row,
  icon,
  onBack,
}: {
  row: PaletteRow;
  icon: ReactNode;
  onBack: () => void;
}) {
  return (
    <SimpleTooltip tip={`Back (${KEYS.backspace})`}>
      <button
        type="button"
        onClick={onBack}
        onMouseDown={keepFocusInInput}
        className="flex max-w-[50%] shrink-0 items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 text-xs"
      >
        <PickedLabel row={row} icon={icon} />
      </button>
    </SimpleTooltip>
  );
}

function PickedLabel({ row, icon }: { row: PaletteRow; icon: ReactNode }) {
  switch (row.kind) {
    case "worktree": {
      const { worktree, device } = row.entry;
      return (
        <>
          {icon}
          <span className="truncate font-mono">
            <BranchLabel
              branch={worktree.branch}
              detached={worktree.detached}
              rebasing={worktree.rebasing}
            />
          </span>
          {device && <DeviceBadgeView badge={device} />}
        </>
      );
    }
    case "project":
      return <span className="truncate">{row.item.project.name}</span>;
    case "page":
      return <span className="truncate">{row.page.label}</span>;
    case "create":
      return <span className="truncate font-mono">{row.branch}</span>;
  }
}
