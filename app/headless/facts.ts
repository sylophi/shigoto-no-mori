import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { appFolders } from "@shigomori/engine/footprint";
import type { HostFacts } from "@shared/hostFacts";
import { resolvePaths } from "@shared/paths";

export async function headlessFacts(): Promise<HostFacts> {
  const packaged = __SM_HEADLESS_PACKAGED__;
  const flavor = packaged ? __SM_PACKAGED_FLAVOR__ : "dev";
  const { userData, logs } = appFolders(flavor, await resolvePaths(flavor));
  await mkdir(userData, { recursive: true, mode: 0o700 });
  await mkdir(logs, { recursive: true, mode: 0o700 });
  const appPath = packaged ? __dirname : dirname(__dirname);
  return {
    packaged,
    appPath,
    resourcesPath: appPath,
    appVersion: __SM_APP_VERSION__,
    userDataPath: userData,
    logsPath: logs,
    // No window, so loopback admits only callers without an Origin header.
    rendererOrigin: "",
    flavor,
  };
}
