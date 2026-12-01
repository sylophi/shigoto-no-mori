import { type DeviceIcon, isDeviceIcon } from "@shigomori/contracts/deviceIcon";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export type Profile = {
  readonly deviceName?: string;
  readonly deviceIcon?: DeviceIcon;
  readonly acceptsCommandsFor?: string;
};

export type ProfileStore = {
  readonly read: () => Profile;
  readonly write: (profile: Profile) => void;
  // True if account.json still has pre-Colibrii enrollment fields. Cleared on
  // next write.
  readonly enrolledBefore: () => boolean;
};

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      deviceName: Schema.optional(Schema.String),
      deviceIcon: Schema.optional(Schema.Unknown),
      acceptsCommandsFor: Schema.optional(Schema.String),
    }),
  ),
);

const decodeEnrolledBefore = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ credential: Schema.String, accountId: Schema.String }),
  ),
);

export const profileStore = (storage: {
  readonly readRaw: () => string | null;
  readonly writeRaw: (text: string) => void;
}): ProfileStore => ({
  read: () => {
    const raw = storage.readRaw();
    const doc = raw === null ? undefined : Option.getOrUndefined(decode(raw));
    return {
      ...(doc?.deviceName === undefined || doc.deviceName === ""
        ? {}
        : { deviceName: doc.deviceName }),
      ...(isDeviceIcon(doc?.deviceIcon) ? { deviceIcon: doc.deviceIcon } : {}),
      ...(doc?.acceptsCommandsFor === undefined
        ? {}
        : { acceptsCommandsFor: doc.acceptsCommandsFor }),
    };
  },
  write: (profile) => storage.writeRaw(JSON.stringify(profile)),
  enrolledBefore: () => {
    const raw = storage.readRaw();
    return raw !== null && Option.isSome(decodeEnrolledBefore(raw));
  },
});
