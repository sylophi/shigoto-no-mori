import * as Schema from "effect/Schema";
import { defineContract, invoke } from "../contract.ts";
import { DeviceIconSchema } from "../deviceIcon.ts";
import { VoidSchema } from "../schemas/index.ts";
import { strict } from "../schemas/strict.ts";

// Only the headless host serves it: an app with windows has the page.
// Loopback only, and kept out of allContractModules, so no window's api
// carries it.

export const LoginCodeSchema = strict(
  Schema.Struct({
    // The complete URI has it in already.
    userCode: Schema.String,
    verificationUri: Schema.String,
    verificationUriComplete: Schema.optional(Schema.String),
    // What the host asks Clerk with, handed back to finish.
    deviceCode: Schema.String,
    intervalSeconds: Schema.Finite,
    // Milliseconds since the epoch.
    expiresAt: Schema.Finite,
  }),
);
export type LoginCode = typeof LoginCodeSchema.Type;

const LoginStatusSchema = strict(
  Schema.Struct({
    signedIn: Schema.Boolean,
    deviceName: Schema.String,
    deviceIcon: DeviceIconSchema,
  }),
);
export type LoginStatus = typeof LoginStatusSchema.Type;

export const loginContract = defineContract(
  "login",
  { scope: "host", remote: false, version: 2 },
  invoke("status", VoidSchema, LoginStatusSchema),
  // Refused while signed in.
  invoke("start", VoidSchema, LoginCodeSchema),
  // Answers once the person approved and this device enrolled. Refused
  // when they denied it or the code expired.
  invoke("finish", LoginCodeSchema, LoginStatusSchema),
  invoke("signOut", VoidSchema, VoidSchema),
  invoke(
    "rename",
    Schema.String.check(Schema.isBetweenLength(1, 256)),
    LoginStatusSchema,
  ),
  invoke("setIcon", DeviceIconSchema, LoginStatusSchema),
  // Refused when the query picks no device or several.
  invoke("removeDevice", Schema.String, Schema.String),
);
