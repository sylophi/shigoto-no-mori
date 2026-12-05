import {
  BranchComboboxView,
  type BranchComboboxProps,
} from "@shigomori/ui/views/shared/BranchComboboxView.tsx";
import { useBranches } from "@/hooks/git/useBranches";

export function BranchCombobox({
  projectId,
  ...props
}: BranchComboboxProps & { projectId: string | null }) {
  const { data: branches, isLoading } = useBranches(projectId);
  return (
    <BranchComboboxView {...props} branches={branches} fetching={isLoading} />
  );
}
