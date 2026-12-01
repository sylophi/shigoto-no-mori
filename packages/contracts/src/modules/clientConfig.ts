import * as Schema from "effect/Schema";
import { defineContract, invoke, view } from "../contract.ts";
import {
  PatchClientConfigPayloadSchema,
  RotatePalettePayloadSchema,
  StoredClientConfigSchema,
  VoidSchema,
} from "../schemas/index.ts";

// Client-scoped because the store must stay on the machine showing the window
// even once the host goes remote.
export const clientConfigContract = defineContract(
  "clientConfig",
  "client",
  invoke("read", VoidSchema, StoredClientConfigSchema),
  view("watch", VoidSchema, StoredClientConfigSchema),
  // Pure persistence. The renderer applies the theme to native chrome through
  // previewTheme.
  invoke("patch", PatchClientConfigPayloadSchema, VoidSchema),
  // Made by the store's owner, so windows checking at once turn it once.
  // Answers the turn's stamp, or null with none made.
  invoke("rotate", RotatePalettePayloadSchema, Schema.NullOr(Schema.Number)),
);
