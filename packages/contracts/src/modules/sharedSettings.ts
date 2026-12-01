import {
  push,
  defineContract,
  invoke,
  view,
  gatedBy,
  ungated,
} from "../contract.ts";
import {
  MergeSharedSettingsPayloadSchema,
  SetSharedSettingPayloadSchema,
  SharedSettingsDocSchema,
  VoidSchema,
} from "../schemas/index.ts";

// Host-scoped because the copy lives in the device's data dir and its peers
// read it.
export const sharedSettingsContract = defineContract(
  "sharedSettings",
  { scope: "host", version: 1 },
  // Served to any account peer: it holds nothing a project list does not
  // already say.
  invoke("read", VoidSchema, SharedSettingsDocSchema, ungated),
  view("watch", VoidSchema, SharedSettingsDocSchema, ungated),
  // The handler stamps it, so the stamp and the device id are never the
  // caller's to claim. A peer's write arrives through merge.
  invoke("set", SetSharedSettingPayloadSchema, SharedSettingsDocSchema, {
    remote: false,
    gated: true,
  }),
  // Mutating, so a peer needs the command grant to push. A device that
  // grants none still converges, because its own window pulls.
  invoke(
    "merge",
    MergeSharedSettingsPayloadSchema,
    SharedSettingsDocSchema,
    gatedBy("changeApp"),
  ),
  // A set or a merge that changes nothing commits nothing, which is what
  // ends the exchange.
  push("changed", SharedSettingsDocSchema, {
    remote: true,
  }),
);
