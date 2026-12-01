import { sharingContract } from "@shigomori/contracts/modules/sharing";
import { useMutation } from "@tanstack/react-query";
import * as Atom from "effect/reactivity/Atom";
import { hostViewAtom } from "@/lib/runtime/atoms";
import { useApi } from "@/lib/runtime/pageApi";
import { useView } from "@/lib/runtime/viewHooks";

const sharingAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(sharingContract, "watch", undefined),
  }),
);

export function useSharing() {
  const api = useApi();
  return useView(api.isElectron ? sharingAtom(api.deviceId) : null);
}

export function useSetSharing() {
  const api = useApi();
  return useMutation<void, Error, boolean>({
    mutationFn: (on) => api.run(api.sharing.set(on)),
    meta: { errorTitle: "Couldn't change sharing" },
  });
}
