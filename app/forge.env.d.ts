/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />

// oxlint-disable no-underscore-dangle -- standard Vite `define` naming convention.
declare const __SM_ACCOUNT_BAKED_ENV__: Record<string, string>;
declare const __SM_SIGNED_MAC_BUILD__: boolean;
declare const __SM_PACKAGED_FLAVOR__: import("@shigomori/engine/flavor").Flavor;
