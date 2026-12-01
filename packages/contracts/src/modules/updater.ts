import { push, defineContract, invoke, gatedBy, ungated } from "../contract.ts";
import { UpdaterStateSchema, VoidSchema } from "../schemas/index.ts";

// A HOST module: Settings shows every device of the account, so a peer
// reads this device's update state and may start a check or an update.
export const updaterContract = defineContract(
  "updater",
  { scope: "host", version: 1 },
  invoke("get", VoidSchema, UpdaterStateSchema, ungated),
  invoke("check", VoidSchema, VoidSchema, gatedBy("changeApp")),
  invoke("install", VoidSchema, VoidSchema, gatedBy("changeApp")),
  // For a device that may not have found the release yet. Answers once the
  // update is under way.
  invoke("update", VoidSchema, VoidSchema, gatedBy("changeApp")),
  push("state", UpdaterStateSchema, { remote: true }),
);
