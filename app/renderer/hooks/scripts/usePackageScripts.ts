import { packageScriptsContract } from "@shigomori/contracts/modules/packageScripts";
import * as Atom from "effect/reactivity/Atom";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostViewAtom, optimisticView } from "@/lib/runtime/atoms";
import { useView, useViewErrorToast } from "@/lib/runtime/viewHooks";

export const scriptsKey = (
  deviceId: string,
  projectId: string,
  worktreeId: string,
) => `${deviceId}\n${projectId}\n${worktreeId}`;

export const scriptsAtom = Atom.family((key: string) => {
  const [deviceId = "", projectId = "", worktreeId = ""] = key.split("\n");
  return hostViewAtom({
    deviceId,
    view: (api) =>
      api.view(packageScriptsContract, "watch", { projectId, worktreeId }),
  });
});

export const shownScriptsAtom = Atom.family((key: string) =>
  optimisticView(scriptsAtom(key)),
);

export function usePackageScripts(projectId: string, worktreeId: string) {
  const { deviceId, hasHost } = useHostScope();
  const state = useView(
    hasHost
      ? shownScriptsAtom(scriptsKey(deviceId, projectId, worktreeId))
      : null,
  );
  useViewErrorToast(state, "Couldn't read scripts");
  return state;
}
