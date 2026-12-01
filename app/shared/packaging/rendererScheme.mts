import { type Flavor, flavorNames } from "@shigomori/engine/flavor";

export const RENDERER_SCHEME_HOST = "app";

// Separate from RENDERER_SCHEME_HOST so Clerk OAuth callbacks stay isolated on
// <scheme>://app/.
export const DEEP_LINK_HOST = "open";

export function rendererSchemeName(flavor: Flavor): string {
  return flavorNames(flavor).scheme;
}

export function rendererSchemeOrigin(flavor: Flavor): string {
  return `${rendererSchemeName(flavor)}://${RENDERER_SCHEME_HOST}`;
}
