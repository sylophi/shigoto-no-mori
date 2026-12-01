import type { ReactNode } from "react";
import { ArrowUpDown, Check } from "lucide-react";
import type {
  ProjectSortMode,
  WorktreeSortMode,
} from "@shigomori/contracts/schemas";
import { BackButton } from "../../primitives/back-button.tsx";
import { cn } from "../../lib/utils.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../primitives/dropdown-menu.tsx";
import { PROJECT_ACTION_HOOKS, SIDEBAR_ICON_BUTTON } from "./sidebarChrome.ts";

type SortOption<T> = { value: T; label: string };

const PROJECT_SORT_OPTIONS: ReadonlyArray<SortOption<ProjectSortMode>> = [
  { value: "alphabetical", label: "Alphabetical" },
  { value: "recent", label: "Most recently used" },
  { value: "frequent", label: "Most used" },
  { value: "manual", label: "Manual order" },
];

const WORKTREE_SORT_OPTIONS: ReadonlyArray<SortOption<WorktreeSortMode>> = [
  { value: "name", label: "Name" },
  { value: "recent", label: "Most recently active" },
  { value: "created", label: "Most recently created" },
];

export function SidebarToolbarView({
  onBack,
  projectSort,
  worktreeSort,
  addProject,
}: {
  onBack?: () => void;
  projectSort?: ReactNode;
  worktreeSort?: ReactNode;
  addProject: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1 px-2 pb-1">
      {onBack ? (
        <BackButton
          label="Projects"
          onClick={onBack}
          className="ml-0 w-auto flex-1 justify-start"
        />
      ) : (
        <>
          {projectSort}
          <div className="flex-1" />
        </>
      )}
      {worktreeSort}
      {addProject}
    </div>
  );
}

export function ProjectSortMenuView({
  hasLocalHost,
  sortMode,
  onSort,
  groupByOwner,
  onGroupByOwner,
  onArrange,
}: {
  hasLocalHost: boolean;
  sortMode: ProjectSortMode;
  onSort: (mode: ProjectSortMode) => void;
  groupByOwner: boolean;
  onGroupByOwner: (group: boolean) => void;
  onArrange: () => void;
}) {
  return (
    <ListMenuView label={hasLocalHost ? "Sort projects" : "Group projects"}>
      {hasLocalHost && (
        <>
          <SortOptionsView
            options={PROJECT_SORT_OPTIONS}
            value={sortMode}
            onPick={onSort}
          />
          <DropdownMenuSeparator />
        </>
      )}
      <CheckItemView
        checked={groupByOwner}
        onClick={() => onGroupByOwner(!groupByOwner)}
      >
        Group by owner
      </CheckItemView>
      {hasLocalHost && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onArrange}>
            Set manual order
          </DropdownMenuItem>
        </>
      )}
    </ListMenuView>
  );
}

export function WorktreeSortMenuView({
  sort,
  onPick,
}: {
  sort: WorktreeSortMode;
  onPick: (sort: WorktreeSortMode) => void;
}) {
  return (
    <ListMenuView label="Sort worktrees">
      <SortOptionsView
        options={WORKTREE_SORT_OPTIONS}
        value={sort}
        onPick={onPick}
      />
    </ListMenuView>
  );
}

export function WorktreeSortSubmenuView({
  sort,
  onPick,
}: {
  sort: WorktreeSortMode;
  onPick: (sort: WorktreeSortMode) => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>Sort worktrees</DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <SortOptionsView
          options={WORKTREE_SORT_OPTIONS}
          value={sort}
          onPick={onPick}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function ListMenuView({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={SIDEBAR_ICON_BUTTON}
            {...PROJECT_ACTION_HOOKS}
          >
            <ArrowUpDown className="size-3.5" />
          </button>
        }
      />
      <DropdownMenuContent align="end" side="bottom" sideOffset={2}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SortOptionsView<T extends string>({
  options,
  value,
  onPick,
}: {
  options: ReadonlyArray<SortOption<T>>;
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Sort by</DropdownMenuLabel>
      {options.map((option) => (
        <CheckItemView
          key={option.value}
          checked={value === option.value}
          onClick={() => onPick(option.value)}
        >
          {option.label}
        </CheckItemView>
      ))}
    </DropdownMenuGroup>
  );
}

export function CheckItemView({
  checked,
  onClick,
  children,
}: {
  checked: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenuItem onClick={onClick}>
      <Check
        className={cn("size-3.5", checked ? "opacity-100" : "opacity-0")}
      />
      {children}
    </DropdownMenuItem>
  );
}
