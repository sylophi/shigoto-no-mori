import { useQueryClient } from "@tanstack/react-query";
import {
  BranchComboboxView,
  type BranchComboboxProps,
} from "@shigomori/ui/views/shared/BranchComboboxView.tsx";
import { useBranches } from "@/hooks/git/useBranches";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostKey } from "@/lib/queryKeys";

export function BranchCombobox({
  projectId,
  ...props
}: BranchComboboxProps & { projectId: string | null }) {
  const { data: branches, isFetching } = useBranches(projectId);
  const queryClient = useQueryClient();
  const { deviceId } = useHostScope();
  return (
    <BranchComboboxView
      {...props}
      branches={branches}
      fetching={isFetching}
      onOpen={() => {
        if (projectId) {
          void queryClient.invalidateQueries({
            queryKey: hostKey(deviceId, "projects", "listBranches", {
              projectId,
            }),
          });
        }
      }}
    />
  );
}
