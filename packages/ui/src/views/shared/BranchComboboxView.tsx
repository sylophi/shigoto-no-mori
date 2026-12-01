import { noMatch } from "@shigomori/contracts/words";
import { useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { ChevronsUpDown } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { rankByScore } from "../../lib/fuzzyMatch.ts";
import { localBranchOf } from "@shigomori/contracts/git/branches";
import type { BranchList } from "@shigomori/contracts/schemas";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import {
  ComboboxEmpty,
  ComboboxItem,
  ComboboxPopup,
} from "../../primitives/combobox.tsx";

export const INLINE_BRANCH_PICKER =
  "w-auto max-w-56 shrink-0 gap-1 px-1.5 py-0.5 text-xs";

export interface BranchComboboxProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
  // Free-text "Use as ref" entries are not filtered.
  excludeBranches?: readonly string[];
  // Opt-in: the project-settings picker chooses which branch the default
  // *is*, so pinning the current answer there would beg the question.
  pinnedBranch?: string;
  // Only the branches a remote has, by their name there ("main" for
  // origin/main), and nothing typed.
  remoteNames?: boolean;
}

interface BranchComboboxViewProps extends BranchComboboxProps {
  branches: BranchList | undefined;
  fetching: boolean;
  onOpen?: () => void;
}

export interface BranchEntry {
  name: string;
  kind: "local" | "remote";
}

function toBranchEntries(
  branches: BranchList | undefined,
  exclude: ReadonlySet<string>,
  remoteNames: boolean,
): BranchEntry[] {
  if (remoteNames) {
    const remote = new Set(branches?.remote);
    const names = new Set([...remote].map((ref) => localBranchOf(ref, remote)));
    return [...names]
      .filter((name) => !exclude.has(name))
      .map((name) => ({ name, kind: "local" }));
  }
  const out: BranchEntry[] = [];
  for (const name of branches?.local ?? []) {
    if (!exclude.has(name)) out.push({ name, kind: "local" });
  }
  for (const name of branches?.remote ?? []) {
    if (!exclude.has(name)) out.push({ name, kind: "remote" });
  }
  return out;
}

// Browse list only: with a query, a pinned branch that doesn't match sitting
// above one that does would look broken. Mutates a list built for it.
function pinFirst(entries: BranchEntry[], name: string | undefined) {
  if (!name) return entries;
  const at = entries.findIndex((b) => b.name === name);
  if (at > 0) entries.unshift(...entries.splice(at, 1));
  return entries;
}

export function BranchComboboxView({
  branches,
  fetching,
  onOpen,
  value,
  onChange,
  placeholder,
  id,
  disabled,
  className,
  excludeBranches,
  pinnedBranch,
  remoteNames = false,
}: BranchComboboxViewProps) {
  const [query, setQuery] = useState("");

  const all = pinFirst(
    toBranchEntries(branches, new Set(excludeBranches ?? []), remoteNames),
    pinnedBranch,
  );
  const sorted = rankByScore(query, all, (b) => b.name);

  const trimmedQuery = query.trim();
  const showCustom =
    !remoteNames &&
    trimmedQuery.length > 0 &&
    !all.some((b) => b.name === trimmedQuery);

  return (
    <Combobox.Root
      // Base UI shows the placeholder for null only, not for "".
      value={value || null}
      onValueChange={(v) => onChange((v as string) ?? "")}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChange={(open) => {
        if (open) {
          setQuery("");
          onOpen?.();
        }
      }}
      disabled={disabled}
      autoHighlight
    >
      <Combobox.Trigger
        id={id}
        data-slot="combobox-trigger"
        className={cn(
          "group flex w-full cursor-pointer items-center gap-2 rounded-md border border-transparent bg-muted/40 px-3 py-2 font-mono text-sm transition-colors outline-none",
          "hover:bg-muted/60",
          "data-[popup-open]:border-input data-[popup-open]:bg-background data-[popup-open]:ring-2 data-[popup-open]:ring-ring/30",
          "focus-visible:border-input focus-visible:ring-2 focus-visible:ring-ring/30",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      >
        <SimpleTooltip whenTruncated tip={value}>
          <span
            className={cn(
              "flex-1 truncate text-left",
              !value && "text-muted-foreground/70",
            )}
          >
            <Combobox.Value placeholder={placeholder ?? "Select a branch…"} />
          </span>
        </SimpleTooltip>
        <ChevronsUpDown
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground/60"
        />
      </Combobox.Trigger>
      <ComboboxPopup
        placeholder="Search branches…"
        mono
        busy={fetching ? "Syncing branches" : undefined}
        className="w-(--anchor-width) min-w-56"
      >
        {sorted.length === 0 && !showCustom && !fetching && (
          <ComboboxEmpty>{noMatch("branches")}</ComboboxEmpty>
        )}
        {sorted.map((entry) => (
          <ComboboxItem key={`${entry.kind}:${entry.name}`} value={entry.name}>
            <SimpleTooltip whenTruncated lazy tip={entry.name}>
              <span className="flex-1 truncate font-mono">{entry.name}</span>
            </SimpleTooltip>
            {entry.kind === "remote" && (
              <span className="text-3xs text-muted-foreground">remote</span>
            )}
          </ComboboxItem>
        ))}
        {showCustom && (
          <ComboboxItem value={trimmedQuery}>
            <span className="text-muted-foreground">Use as ref:</span>
            <span className="flex-1 truncate font-mono">{trimmedQuery}</span>
          </ComboboxItem>
        )}
      </ComboboxPopup>
    </Combobox.Root>
  );
}
