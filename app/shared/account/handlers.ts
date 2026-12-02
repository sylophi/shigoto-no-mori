import * as Colibrii from "@colibrii/sdk";
import type { AccountServiceConfig } from "@shigomori/contracts/accountServiceConfig";
import { isConfigured } from "@shigomori/contracts/accountServiceConfig";
import { RemoteCallError } from "@shigomori/contracts/errors";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import type {
  AccountStatus,
  accountContract,
} from "@shigomori/contracts/modules/account";
import type { LoginCode } from "@shigomori/contracts/modules/login";
import type { DeviceAccount } from "@shigomori/contracts/modules/session";
import type { Handlers } from "@shigomori/contracts/types";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Predicate from "effect/Predicate";
import { joinInFlight } from "@shared/inFlight";
import { log } from "@shared/log";
import type { Profile, ProfileStore } from "./profile";

type DeviceData = {
  // os.platform(), or "web".
  readonly platform: string;
  readonly icon: string;
};

export type DevicePort = {
  readonly account: () => Promise<DeviceAccount>;
  readonly enroll: (input: {
    readonly loginToken: string;
    readonly name: string;
    readonly data: DeviceData;
  }) => Promise<void>;
  readonly signOut: () => Promise<boolean>;
  readonly listDevices: () => Promise<readonly DeviceInfo[]>;
  readonly renameDevice: (input: {
    readonly deviceId: string;
    readonly name: string;
  }) => Promise<void>;
  readonly setDeviceData: (input: {
    readonly deviceId: string;
    readonly data: DeviceData;
  }) => Promise<void>;
  readonly removeDevice: (deviceId: string) => Promise<void>;
};

export type AccountShell = {
  readonly config: () => AccountServiceConfig;
  readonly device: DevicePort;
  readonly profile: () => ProfileStore;
  readonly deviceId: () => Promise<string>;
  readonly defaultName: () => Promise<{
    readonly name: string;
    readonly provisional: boolean;
  }>;
  readonly detectedIcon: () => Promise<DeviceIcon>;
  readonly platform: string;
  readonly sharedSignIn: () => boolean;
  readonly codeSignIn: boolean;
  readonly changed: () => Promise<void> | void;
  // After the profile holds the switch's new answer.
  readonly acceptsCommandsChanged: () => Promise<void> | void;
};

export const accountIdOf = (state: DeviceAccount): string | null =>
  Predicate.isTagged(state, "SignedOut") ? null : state.accountId;

const switchFor = (profile: Profile, state: DeviceAccount): string | null => {
  const accountId = accountIdOf(state);
  return accountId !== null && profile.acceptsCommandsFor === accountId
    ? accountId
    : null;
};

const codeOptionsOf = (
  config: AccountServiceConfig,
): Effect.Effect<Colibrii.CodeSignInOptions, RemoteCallError> =>
  config.oauthClientId === ""
    ? Effect.fail(
        new RemoteCallError({
          text: "This build has no OAuth client to sign in with a code.",
        }),
      )
    : Effect.succeed({
        publishableKey: config.publishableKey,
        clientId: config.oauthClientId,
      });

export const startCodeSignIn = (config: AccountServiceConfig) =>
  codeOptionsOf(config).pipe(
    Effect.flatMap(Colibrii.startCodeSignIn),
    Effect.map(({ verificationUriComplete, ...code }): LoginCode =>
      verificationUriComplete === undefined
        ? code
        : { ...code, verificationUriComplete },
    ),
    Effect.provide(FetchHttpClient.layer),
  );

export const accessTokenFor = (config: AccountServiceConfig, code: LoginCode) =>
  codeOptionsOf(config).pipe(
    Effect.flatMap((options) =>
      Colibrii.finishCodeSignIn(options, {
        ...code,
        verificationUriComplete: code.verificationUriComplete,
      }),
    ),
    Effect.provide(FetchHttpClient.layer),
  );

class EnrollToken extends Context.Service<EnrollToken, string>()(
  "sm/account/EnrollToken",
) {}

export function makeAccountHandlers(
  shell: AccountShell,
): Handlers<typeof accountContract> {
  let lastListed: {
    readonly accountId: string;
    readonly devices: readonly DeviceInfo[];
  } | null = null;

  const iconOf = async (profile: Profile) =>
    profile.deviceIcon ?? (await shell.detectedIcon());
  const nameOf = async (profile: Profile) =>
    profile.deviceName ?? (await shell.defaultName()).name;

  const status = async (): Promise<AccountStatus> => {
    const state = await shell.device.account();
    const profile = shell.profile().read();
    return {
      configured: isConfigured(shell.config()),
      signedIn: accountIdOf(state) !== null,
      accountId: accountIdOf(state) ?? "",
      deviceName: await nameOf(profile),
      deviceIcon: await iconOf(profile),
      detectedDeviceIcon: await shell.detectedIcon(),
      sharedSignIn: shell.sharedSignIn(),
      codeSignIn: shell.codeSignIn,
    };
  };

  const signedInAs = async () => {
    const accountId = accountIdOf(await shell.device.account());
    if (accountId === null) {
      throw new Error("cannot change a device while signed out");
    }
    return accountId;
  };

  const keep = async (change: {
    readonly deviceName?: string;
    readonly deviceIcon?: DeviceIcon | undefined;
  }) => {
    const { deviceIcon, ...rest } = { ...shell.profile().read(), ...change };
    shell
      .profile()
      .write(deviceIcon === undefined ? rest : { ...rest, deviceIcon });
    await shell.changed();
  };

  const pickOf = async (icon: DeviceIcon) =>
    icon === (await shell.detectedIcon()) ? undefined : icon;

  const enroll = async (token: string): Promise<AccountStatus> => {
    // An enrollment starts with the command switch off, however the last one
    // ended.
    const { acceptsCommandsFor, ...profile } = shell.profile().read();
    if (acceptsCommandsFor !== undefined) {
      shell.profile().write(profile);
      await shell.acceptsCommandsChanged();
    }
    let name = profile.deviceName;
    if (name === undefined) {
      let fallback = await shell.defaultName();
      if (fallback.provisional) fallback = await shell.defaultName();
      name = fallback.name;
    }
    await shell.device.enroll({
      loginToken: token,
      name,
      data: { platform: shell.platform, icon: await iconOf(profile) },
    });
    shell.profile().write({ ...shell.profile().read(), deviceName: name });
    return status();
  };

  // Commands are refused from the first moment, ahead of the sign-out.
  const signOut = async (): Promise<void> => {
    const store = shell.profile();
    const { acceptsCommandsFor: _, ...rest } = store.read();
    store.write(rest);
    await shell.acceptsCommandsChanged();
    if (!(await shell.device.signOut())) {
      log.warn(
        "[account] the account service couldn't be told of this sign-out, so the device owes it until it next reaches the service",
      );
    }
  };

  // Concurrent enrolls join the in-flight run, ignoring their own tokens.
  const enrollOnce = joinInFlight(
    Effect.flatMap(EnrollToken, (token) => Effect.promise(() => enroll(token))),
  );
  const signOutOnce = joinInFlight(Effect.promise(signOut));

  return {
    status,
    enroll: (token) =>
      Effect.runPromise(Effect.provideService(enrollOnce, EnrollToken, token)),
    signOut: () => Effect.runPromise(signOutOnce),

    startCodeSignIn: () => Effect.runPromise(startCodeSignIn(shell.config())),
    finishCodeSignIn: (code) => {
      const config = shell.config();
      return Effect.runPromise(
        accessTokenFor(config, code).pipe(
          Effect.flatMap((accessToken) =>
            Colibrii.signInToken({
              hub: config.hubUrl,
              app: config.app,
              accessToken,
            }),
          ),
          Effect.provide(FetchHttpClient.layer),
        ),
      );
    },

    // Revoking an offline peer changes no roster, so notify listeners
    // explicitly.
    revokeDevice: async (deviceId) => {
      await shell.device.removeDevice(deviceId);
      await shell.changed();
    },

    listDevices: async () => {
      const state = await shell.device.account();
      const accountId = accountIdOf(state);
      if (accountId === null) return [];
      const askedWith = shell.profile().read();
      const devices = await shell.device.listDevices();
      lastListed = { accountId, devices };
      // Adopt peer-made name or icon changes unless a local write happened
      // during the fetch.
      const self = await shell.deviceId();
      const listed = devices.find((device) => device.deviceId === self);
      if (listed === undefined) return [...devices];
      const detected = await shell.detectedIcon();
      const unnamed =
        askedWith.deviceName === undefined
          ? (await shell.defaultName()).name
          : undefined;
      // Must stay synchronous from this read through keep()'s write.
      const now = shell.profile().read();
      const takeName =
        now.deviceName === askedWith.deviceName &&
        listed.name !== (now.deviceName ?? unnamed);
      const takeIcon =
        now.deviceIcon === askedWith.deviceIcon &&
        listed.icon !== (now.deviceIcon ?? detected);
      if (takeName || takeIcon) {
        await keep({
          ...(takeName ? { deviceName: listed.name } : {}),
          ...(takeIcon
            ? { deviceIcon: listed.icon === detected ? undefined : listed.icon }
            : {}),
        });
      }
      return [...devices];
    },

    lastListedDevices: async () => {
      const accountId = accountIdOf(await shell.device.account());
      return lastListed !== null && lastListed.accountId === accountId
        ? [...lastListed.devices]
        : [];
    },

    setDeviceName: async ({ deviceId, name }) => {
      await signedInAs();
      await shell.device.renameDevice({ deviceId, name });
      if (deviceId === (await shell.deviceId())) {
        await keep({ deviceName: name });
      }
      return status();
    },

    setDeviceIcon: async ({ deviceId, icon }) => {
      await signedInAs();
      const self = deviceId === (await shell.deviceId());
      const platform = self
        ? shell.platform
        : (lastListed?.devices.find((device) => device.deviceId === deviceId)
            ?.platform ?? "");
      await shell.device.setDeviceData({
        deviceId,
        data: { platform, icon },
      });
      if (self) await keep({ deviceIcon: await pickOf(icon) });
      return status();
    },

    acceptsCommands: async () =>
      switchFor(shell.profile().read(), await shell.device.account()) !== null,
    setAcceptsCommands: async (enabled) => {
      const accountId = await signedInAs().catch(() => {
        throw new Error("cannot change command access while signed out");
      });
      const store = shell.profile();
      const { acceptsCommandsFor: _, ...rest } = store.read();
      store.write(enabled ? { ...rest, acceptsCommandsFor: accountId } : rest);
      await shell.acceptsCommandsChanged();
    },
  };
}
