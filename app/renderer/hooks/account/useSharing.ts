import { sharingContract } from "@shigomori/contracts/modules/sharing";
import { useMutation } from "@tanstack/react-query";
import * as Atom from "effect/reactivity/Atom";
import { hostViewAtom, shown } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { showing, useRegistry, useView } from "@/lib/runtime/viewHooks";

const sharingAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(sharingContract, "watch", undefined),
  }),
);

export function useSharing() {
  const api = useApi();
  return useView(api.isElectron ? shown(sharingAtom(api.deviceId)) : null);
}

export function useSetSharing() {
  const api = useApi();
  const registry = useRegistry();
  return useMutation<void, Error, boolean>({
    mutationFn: (on) =>
      showing(
        registry,
        sharingAtom(api.deviceId),
        () => on,
        () => api.run(api.sharing.set(on)),
      ),
    meta: { errorTitle: "Couldn't change sharing" },
  });
}
