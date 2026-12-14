import type {
  SharedSettingsDoc,
  SharedSettingValue,
} from "@shigomori/contracts/schemas";
import { sharedSettingsAtom } from "@/hooks/sharedSettings/useSharedSettings";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { showing } from "@/lib/runtime/viewHooks";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { remoteDevicesAtom } from "./devices";

// Best-effort push for browser clients nobody can pull from. Peers without
// command access reject and catch up via pull.
function offerToPeers(
  api: Pick<RendererApi, "peerApi">,
  registry: AtomRegistry.AtomRegistry,
  doc: SharedSettingsDoc,
): void {
  if (Object.keys(doc.entries).length === 0) return;
  for (const device of registry.get(remoteDevicesAtom)) {
    if (!deviceStatusView(device.status).reachable) continue;
    const peer = api.peerApi(device.deviceId);
    peer.run(peer.sharedSettings.merge({ doc })).catch(() => undefined);
  }
}

export async function writeSharedSetting(
  api: Pick<RendererApi, "deviceId" | "sharedSettings" | "run" | "peerApi">,
  registry: AtomRegistry.AtomRegistry,
  key: string,
  value: SharedSettingValue,
): Promise<SharedSettingsDoc> {
  const doc = await showing(
    registry,
    sharedSettingsAtom(api.deviceId),
    (current) => {
      const existing = current.entries[key];
      if (existing !== undefined && existing.value === value) return current;
      return {
        entries: {
          ...current.entries,
          [key]: { value, at: (existing?.at ?? 0) + 1, by: api.deviceId },
        },
      };
    },
    () => api.run(api.sharedSettings.set({ key, value })),
  );
  const entry = doc.entries[key];
  if (entry !== undefined) {
    offerToPeers(api, registry, { entries: { [key]: entry } });
  }
  return doc;
}
