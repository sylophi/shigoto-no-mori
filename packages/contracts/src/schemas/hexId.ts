import * as Schema from "effect/Schema";

// Pinning the exact shape means a caller can only replay an id it was
// given, never probe with crafted ones. Minting lives host-side because
// contracts must stay free of node builtins.
export const HexId32Schema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{32}$/),
);
