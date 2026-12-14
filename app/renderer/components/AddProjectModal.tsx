import { lazy, Suspense, useEffect } from "react";
import { useOverlays } from "@/hooks/ui/useOverlays";
import { navContract } from "@shigomori/contracts/modules/nav";
import { useApi } from "@/lib/runtime/pageApi";

const AddProjectDialog = lazy(() =>
  import("./addProject/AddProjectDialog").then((m) => ({
    default: m.AddProjectDialog,
  })),
);

export function AddProjectModal() {
  const api = useApi();
  const { addProjectOpen, openAddProject } = useOverlays();

  useEffect(
    () =>
      api.listen(api.pushes(navContract, "addProject"), () => openAddProject()),
    [openAddProject, api],
  );

  if (!addProjectOpen) return null;
  return (
    <Suspense fallback={null}>
      <AddProjectDialog />
    </Suspense>
  );
}
