import type { Flavor } from "@shigomori/engine/flavor";

// Defined by build.mts.
declare const SM_FLAVOR: Flavor | undefined;
declare const SM_VERSION: string | undefined;

export const flavor = typeof SM_FLAVOR === "undefined" ? "dev" : SM_FLAVOR;

export const version = typeof SM_VERSION === "undefined" ? "dev" : SM_VERSION;
