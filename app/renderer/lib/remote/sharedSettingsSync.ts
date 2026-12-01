import type {
  SharedSettingsDoc,
  SharedSettingValue,
} from "@shigomori/contracts/schemas";
import { sharedSettingsContract } from "@shigomori/contracts/modules/sharedSettings";
import { exchangeSharedSettings } from "@shigomori/contracts/sharedSettings";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { deviceStatusView } from "@shigomori/ui/lib/deviceStatus.ts";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { remoteDevicesAtom } from "./devices";
import type { PeerFollower } from "./remoteDeviceSync";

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
  api: Pick<RendererApi, "sharedSettings" | "run" | "peerApi">,
  registry: AtomRegistry.AtomRegistry,
  key: string,
  value: SharedSettingValue,
): Promise<SharedSettingsDoc> {
  const doc = await api.run(api.sharedSettings.set({ key, value }));
  const entry = doc.entries[key];
  if (entry !== undefined) {
    offerToPeers(api, registry, { entries: { [key]: entry } });
  }
  return doc;
}

// Always merge rather than filtering echoes so a reset local copy can refill.
function mergePeerSharedSettings(
  api: Pick<RendererApi, "sharedSettings" | "run">,
  doc: SharedSettingsDoc,
): void {
  api.run(api.sharedSettings.merge({ doc })).catch(() => undefined);
}

export function startSharedSettingsSync(api: RendererApi): PeerFollower {
  const followed = new Map<string, () => void>();
  return {
    accountLeft: () => {
      for (const unfollow of followed.values()) unfollow();
      followed.clear();
    },
    sessionLanded: (deviceId) => {
      const peer = api.peerApi(deviceId);
      if (!followed.has(deviceId)) {
        followed.set(
          deviceId,
          peer.listen(peer.pushes(sharedSettingsContract, "changed"), (doc) =>
            mergePeerSharedSettings(api, doc),
          ),
        );
      }
      exchangeSharedSettings(
        { merge: (input) => api.run(api.sharedSettings.merge(input)) },
        {
          read: () => peer.run(peer.sharedSettings.read()),
          merge: (input) => peer.run(peer.sharedSettings.merge(input)),
        },
      ).catch(() => undefined);
    },
  };
}
