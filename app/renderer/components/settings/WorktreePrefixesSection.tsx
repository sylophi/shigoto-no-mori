import { useState } from "react";
import { normalizeWorktreePrefixes } from "@shigomori/contracts/sharedSettings";
import {
  useSaveWorktreePrefixes,
  useWorktreePrefixes,
} from "@/hooks/sharedSettings/useWorktreePrefixes";
import { useSharedSettingsSettled } from "@/hooks/sharedSettings/useSharedSettings";
import {
  type WorktreePrefixList,
  WorktreePrefixesSectionView,
} from "@shigomori/ui/views/settings/WorktreePrefixesSectionView.tsx";

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((prefix, i) => prefix === b[i]);

export function WorktreePrefixesSection({
  list,
}: {
  list: WorktreePrefixList;
}) {
  const stored = useWorktreePrefixes(list);
  const save = useSaveWorktreePrefixes(list);
  const settled = useSharedSettingsSettled();
  // The draft shows at once, so two edits in a row build on each other.
  const [draft, setDraft] = useState<string[] | null>(null);
  if (draft !== null && sameList(draft, stored)) setDraft(null);
  const prefixes = draft ?? stored;
  return (
    <WorktreePrefixesSectionView
      list={list}
      prefixes={prefixes}
      settled={settled}
      commit={(next) => {
        if (sameList(normalizeWorktreePrefixes(next), prefixes)) return true;
        const saved = save(next, () => setDraft(null));
        if (saved === null) return false;
        setDraft(saved);
        return true;
      }}
    />
  );
}
