import {
  compareAppVersions,
  isPrereleaseVersion,
  releaseVersionOf,
} from "@shigomori/contracts/releaseVersions";
import { isUpdating, type UpdaterState } from "@shigomori/contracts/schemas";
import type { updaterContract } from "@shigomori/contracts/modules/updater";
import type { EffectClient } from "@shigomori/contracts/types";
import type * as Effect from "effect/Effect";
import { isOwnAppDrop } from "@shared/remote/rpcTransport";

export interface OutdatedDevice {
  updating: boolean;
}

export interface KnownUpdates {
  // null while none has found one.
  latest: string | null;
  // The oldest build among the devices behind it, for the toast to say what
  // the update brings. null while none is behind or none named its build.
  oldest: string | null;
  outdated: Readonly<Record<string, OutdatedDevice>>;
}

// `running` is "" while unknown.
export interface DeviceUpdater {
  deviceId: string;
  running: string;
  state: UpdaterState | undefined;
}

// One device finding a release is word enough that it is out, so a device
// whose own check hasn't come round yet counts as behind too. Not a full
// build behind a prerelease: its own check stays on full releases, so it
// would never find it.
export function findOutdated(devices: readonly DeviceUpdater[]): KnownUpdates {
  let latest: string | null = null;
  for (const { state } of devices) {
    const found =
      state?.kind === "ready" || state?.kind === "downloading"
        ? state.version
        : undefined;
    if (
      found !== undefined &&
      (latest === null || compareAppVersions(found, latest) === 1)
    ) {
      latest = found;
    }
  }
  const outdated: Record<string, OutdatedDevice> = {};
  let oldest: string | null = null;
  for (const { deviceId, running, state } of devices) {
    const behind =
      state?.kind === "ready" ||
      state?.kind === "downloading" ||
      (latest !== null &&
        state !== undefined &&
        state.kind !== "unsupported" &&
        (!isPrereleaseVersion(latest) || isPrereleaseVersion(running)) &&
        compareAppVersions(running, latest) === -1);
    if (!behind) continue;
    outdated[deviceId] = { updating: isUpdating(state) };
    if (
      releaseVersionOf(running) !== "" &&
      (oldest === null || compareAppVersions(running, oldest) === -1)
    ) {
      oldest = running;
    }
  }
  return { latest, oldest, outdated };
}

export function allUpdating(
  outdated: Readonly<Record<string, OutdatedDevice>>,
): boolean {
  return Object.values(outdated).every((device) => device.updating);
}

// This machine's own app going away under the call is the restart under
// way, not a failure. The updater's state reports a failed install.
export async function restartIntoUpdate(
  api: {
    readonly updater: Pick<
      EffectClient<typeof updaterContract>,
      "install" | "update"
    >;
    readonly run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
  },
  how: "install" | "update" = "install",
): Promise<void> {
  try {
    await api.run(api.updater[how]());
  } catch (error) {
    if (isOwnAppDrop(error)) return;
    throw error;
  }
}
