import { CORE_VERSION } from "../protocol.ts";
import * as Schema from "effect/Schema";
import { push, defineContract, invoke } from "../contract.ts";
import { DeviceIdSchema, DeviceInfoSchema } from "../hubProtocol.ts";
import { VoidSchema } from "../schemas/index.ts";
import { DeviceIconSchema } from "../deviceIcon.ts";
import { LoginCodeSchema } from "./login.ts";

// Client-scoped on purpose: the account belongs to the machine showing the
// window. A desktop window asks its host, a web tab serves its own.

const AccountStatusSchema = Schema.Struct({
  configured: Schema.Boolean,
  signedIn: Schema.Boolean,
  accountId: Schema.String,
  deviceName: Schema.String,
  deviceIcon: DeviceIconSchema,
  detectedDeviceIcon: DeviceIconSchema,
  // A dev profile's --clone-login copy: ending the Clerk session here ends it
  // there too.
  sharedSignIn: Schema.Boolean,
  codeSignIn: Schema.Boolean,
});
export type AccountStatus = typeof AccountStatusSchema.Type;

export const accountContract = defineContract(
  "account",
  { scope: "client", version: CORE_VERSION },
  invoke("status", VoidSchema, AccountStatusSchema),
  invoke("enroll", Schema.NonEmptyString, AccountStatusSchema),
  invoke("startCodeSignIn", VoidSchema, LoginCodeSchema),
  invoke("finishCodeSignIn", LoginCodeSchema, Schema.String),
  // Succeeds offline: the removal from the account is delivered later.
  invoke("signOut", VoidSchema, VoidSchema),
  // Not deferred like signOut: nothing local stands in for "still enrolled".
  invoke("revokeDevice", DeviceIdSchema, VoidSchema),
  invoke("listDevices", VoidSchema, Schema.Array(DeviceInfoSchema)),
  // Without asking the hub, so a window loaded while the hub is away can list
  // its peers.
  invoke("lastListedDevices", VoidSchema, Schema.Array(DeviceInfoSchema)),
  invoke(
    "setDeviceName",
    Schema.Struct({
      deviceId: DeviceIdSchema,
      // Colibrii's bound, so a stored name never fails an enrollment.
      name: Schema.String.check(Schema.isBetweenLength(1, 256)),
    }),
    AccountStatusSchema,
  ),
  invoke(
    "setDeviceIcon",
    Schema.Struct({ deviceId: DeviceIdSchema, icon: DeviceIconSchema }),
    AccountStatusSchema,
  ),
  invoke("acceptsCommands", VoidSchema, Schema.Boolean),
  invoke("setAcceptsCommands", Schema.Boolean, VoidSchema),
  // Carries the account, so a listener tells a rename from a sign-out or switch
  // without a status read.
  push("changed", Schema.Struct({ accountId: Schema.NullOr(Schema.String) })),
  // Apart from `changed` so the toggle doesn't thrash status queries. Tagged
  // remote because the switch is this host's answer to its peers.
  push("commandAccessChanged", Schema.Boolean, {
    remote: true,
  }),
);
