import * as Schema from "effect/Schema";
import { push, defineContract, invoke } from "../contract.ts";
import { VoidSchema } from "../schemas/index.ts";
import { GuideStartSchema } from "./guide.ts";

export const navContract = defineContract(
  "nav",
  "client",
  push("openSettings", VoidSchema),
  push("addProject", VoidSchema),
  push("launchById", Schema.String),
  push("showAround", GuideStartSchema),
  // Only a nudge: main holds the link until the renderer takes it, so a link
  // that launched the app is not lost.
  push("deepLink", VoidSchema),
  // The part after `<scheme>://open`. Taking clears it.
  invoke("takeDeepLink", VoidSchema, Schema.NullOr(Schema.String)),
);
