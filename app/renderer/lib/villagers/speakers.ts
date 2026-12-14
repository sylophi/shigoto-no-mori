import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { throughCancel } from "@/lib/queryClientOptions";
import type { QueryClient } from "@tanstack/react-query";
import type { VillagerProfiles } from "@shigomori/contracts/schemas";
import { clientSetting } from "@shigomori/contracts/schemas/config";
import { villageLifeShows } from "@shigomori/ui/lib/villageLife.ts";
import { clientConfigNow } from "@/hooks/config/useClientConfig";
import { villagerDataStatusQueryOptions } from "@/hooks/villagers/useVillagerData";
import {
  faceUrl,
  villagerFaceQueryOptions,
  villagerProfilesQueryOptions,
} from "@/hooks/villagers/useVillagers";
import { type Speaker, speakerFor } from "@shigomori/ui/lib/villagerVoice.ts";
import { faceColor } from "@shigomori/ui/lib/villagers/faceColor.ts";
import type { RendererApi } from "@/lib/runtime/pageApi";

// The visit log records under the same gate.
export async function villageProfiles(
  api: RendererApi,
  queryClient: QueryClient,
  registry?: AtomRegistry.AtomRegistry,
): Promise<VillagerProfiles | null> {
  // Prefer the live config atom over an IPC round-trip per worktree list.
  const config =
    (registry && clientConfigNow(registry)) ??
    (await api.run(api.clientConfig.read()));
  if (!clientSetting(config, "villageLife")) return null;
  const status = await throughCancel(() =>
    queryClient.ensureQueryData({
      ...villagerDataStatusQueryOptions(api),
      retry: false,
    }),
  );
  if (!villageLifeShows(config, status)) return null;
  return throughCancel(() =>
    queryClient.ensureQueryData({
      ...villagerProfilesQueryOptions(api),
      retry: false,
    }),
  );
}

// Empty when Village life doesn't show or a read fails: the toast then
// stays plain rather than not showing.
export async function speakersFor(
  api: RendererApi,
  queryClient: QueryClient,
  worktrees: readonly { id: string; name: string }[],
  { withColor = false }: { withColor?: boolean } = {},
): Promise<Map<string, Speaker>> {
  const speakers = new Map<string, Speaker>();
  const profiles = await villageProfiles(api, queryClient).catch(() => null);
  if (profiles === null) return speakers;
  await Promise.all(
    worktrees.map(async ({ id, name }) => {
      const speaker = speakerFor(name, profiles);
      if (speaker === null) return;
      const base64 = await throughCancel(() =>
        queryClient.ensureQueryData(
          villagerFaceQueryOptions(api, speaker.slug),
        ),
      ).catch(() => null);
      const face = base64 ? faceUrl(base64) : null;
      // Only a rare one wears their color. A legendary one's letter takes its
      // stationery's.
      const color =
        withColor && face !== null && speaker.rarity === "rare"
          ? await faceColor(face)
          : null;
      speakers.set(id, { ...speaker, face, color });
    }),
  );
  return speakers;
}
