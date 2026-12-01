// Shared by main and the sandboxed preload bundle, so keep this file
// import-free.

export const APP_VERSION_FLAG = "--sm-app-version=";

export const CLERK_PK_FLAG = "--sm-clerk-publishable-key=";

export const ROUTE_FLAG = "--sm-route=";

export const DEV_BUILD_FLAG = "--sm-dev-build";

export const SIDEBAR_RIGHT_FLAG = "--sm-sidebar-right";

export const LAB_FLAG = "--sm-lab";

export function startedForLab(
  argv: readonly string[],
  build: { readonly packaged: boolean; readonly debuggable: boolean },
): boolean {
  return (!build.packaged || build.debuggable) && argv.includes(LAB_FLAG);
}

export function requireArgFlag(flag: string): string {
  const value = optionalArgFlag(flag);
  if (!value) {
    throw new Error(`preload started without ${flag.slice(0, -1)}`);
  }
  return value;
}

export function optionalArgFlag(flag: string): string {
  const arg = process.argv.find((entry) => entry.startsWith(flag));
  return arg?.slice(flag.length) ?? "";
}
