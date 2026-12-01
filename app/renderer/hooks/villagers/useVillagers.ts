import { queryOptions, useQuery } from "@tanstack/react-query";
import type { VillagerProfiles } from "@shigomori/contracts/schemas";
import { useVillageLife } from "@/hooks/config/useVillageLife";
import { queryKeysFor } from "@/lib/queryKeys";
import { type RendererApi, useApi } from "@/lib/runtime/pageApi";

export function useVillagerFace(slug: string | null): string | null {
  const shown = useVillageLife();
  const { data } = useQuery({
    ...villagerFaceQueryOptions(useApi(), slug ?? ""),
    enabled: shown && slug !== null,
  });
  return shown && slug !== null && data ? faceUrl(data) : null;
}

export function useVillagerProfiles(): VillagerProfiles | undefined {
  const shown = useVillageLife();
  const { data } = useQuery({
    ...villagerProfilesQueryOptions(useApi()),
    enabled: shown,
  });
  return shown ? (data ?? undefined) : undefined;
}

// Shared with callers outside React, so both use one cache entry.
export function villagerFaceQueryOptions(api: RendererApi, slug: string) {
  return queryOptions({
    queryKey: queryKeysFor(api.deviceId).villagerFace(slug),
    queryFn: ({ signal }) => api.run(api.villagers.face({ slug }), { signal }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    meta: { silentError: true },
  });
}

export function villagerProfilesQueryOptions(api: RendererApi) {
  return queryOptions({
    queryKey: queryKeysFor(api.deviceId).villagerProfiles(),
    queryFn: ({ signal }) => api.run(api.villagers.profiles(), { signal }),
    staleTime: Number.POSITIVE_INFINITY,
    meta: { silentError: true },
  });
}

export function faceUrl(base64: string): string {
  return `data:image/png;base64,${base64}`;
}
