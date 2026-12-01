import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { VillagerDataStatus } from "@shigomori/contracts/schemas";
import { useHasLocalHost } from "@/lib/localHost";
import { queryKeysFor } from "@/lib/queryKeys";
import { type RendererApi, useApi } from "@/lib/runtime/pageApi";

// Nothing else moves the status while a download runs.
const DOWNLOADING_POLL_MS = 500;

// Never asked on a web client, which has no device of its own.
export function useVillagerDataStatus({ enabled = true } = {}) {
  const hasLocalHost = useHasLocalHost();
  return useQuery({
    ...villagerDataStatusQueryOptions(useApi()),
    enabled: enabled && hasLocalHost,
    refetchInterval: (query) =>
      query.state.data?.kind === "downloading" ? DOWNLOADING_POLL_MS : false,
  });
}

export function villagerDataStatusQueryOptions(api: RendererApi) {
  return queryOptions<VillagerDataStatus>({
    queryKey: queryKeysFor(api.deviceId).villagerData(),
    queryFn: ({ signal }) => api.run(api.villagers.status(), { signal }),
    meta: { silentError: true },
  });
}

export function useVillagerData() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: status } = useVillagerDataStatus();
  const apply = (next: VillagerDataStatus) =>
    queryClient.setQueryData(queryKeysFor(api.deviceId).villagerData(), next);

  const download = useMutation({
    mutationFn: () => api.run(api.villagers.download()),
    onSuccess: apply,
    meta: { errorTitle: "Couldn't start the download" },
  });
  const cancel = useMutation({
    mutationFn: () => api.run(api.villagers.cancel()),
    onSuccess: apply,
    meta: { errorTitle: "Couldn't cancel the download" },
  });
  const remove = useMutation({
    mutationFn: () => api.run(api.villagers.remove()),
    onSuccess: apply,
    meta: { errorTitle: "Couldn't remove the villager data" },
  });
  return { status, download, cancel, remove };
}
