// Scope-less on purpose: the destination is this machine whatever
// DeviceScope surrounds it. This is UX, not the wall: the handlers re-verify.
import type { Project } from "@shigomori/contracts/schemas";
import { useDeviceProjects } from "@/hooks/projects/useProjects";
import { useHasLocalHost } from "@/lib/localHost";
import { useApi } from "@/lib/runtime/pageApi";

// A null identity never matches, not even another null one.
export function useLocalProjectForIdentity(
  identity: string | null | undefined,
): Project | undefined {
  const localDeviceId = useApi().deviceId;
  const hasLocalHost = useHasLocalHost();
  const { data: localProjects = [] } = useDeviceProjects(
    localDeviceId,
    hasLocalHost,
  );
  if (identity == null) return undefined;
  return localProjects.find((local) => local.identity === identity);
}
