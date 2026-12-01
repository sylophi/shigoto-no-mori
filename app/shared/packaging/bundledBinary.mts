import { existsSync } from "node:fs";
import path from "node:path";
import { programFile } from "@shigomori/engine/executables";
import { NATIVEFS_BINARY_NAME, NATIVEFS_DIST_DIR } from "./goHelpersDist.mts";

export type AppPlace = {
  readonly packaged: boolean;
  readonly appPath: string;
  readonly resourcesPath: string;
};

export function bundledBinaryPath(
  place: AppPlace,
  devDistDir: string,
  name: string,
): string {
  const file = programFile(name);
  return place.packaged
    ? path.join(place.resourcesPath, file)
    : path.join(place.appPath, devDistDir, file);
}

// Cache hits only so a dev binary built after launch is picked up on re-probe.
export function bundledBinaryResolver(
  place: () => AppPlace,
  devDistDir: string,
  name: string,
): () => string | null {
  let cached: string | null = null;
  return () => {
    if (cached !== null) return cached;
    const candidate = bundledBinaryPath(place(), devDistDir, name);
    if (!existsSync(candidate)) return null;
    cached = candidate;
    return candidate;
  };
}

export const nativefsPath = (place: AppPlace): string =>
  bundledBinaryPath(place, NATIVEFS_DIST_DIR, NATIVEFS_BINARY_NAME);
