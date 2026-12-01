// For keys that take effect on the spot rather than behind a Save. The patch
// is computed off the config as this window shows it, pending patches
// included.
import { useMutation } from "@tanstack/react-query";
import type { ClientConfig } from "@shigomori/contracts/schemas";
import { useApi } from "@/lib/runtime/pageApi";
import { useRegistry } from "@/lib/runtime/viewHooks";
import { clientConfigNow, patchClientConfig } from "./useClientConfig";

export function useClientConfigPatch<Input>(
  // An undefined value clears its key.
  patchFor: (
    input: Input,
    current: ClientConfig | undefined,
  ) => Partial<ClientConfig>,
  errorTitle: string,
) {
  const api = useApi();
  const registry = useRegistry();
  const mutation = useMutation({
    mutationFn: (patch: Partial<ClientConfig>) =>
      patchClientConfig(api, registry, patch),
    meta: { errorTitle },
  });
  return {
    mutate: (input: Input) =>
      mutation.mutate(patchFor(input, clientConfigNow(registry))),
    isPending: mutation.isPending,
  };
}
