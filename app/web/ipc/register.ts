import * as Colibrii from "@colibrii/sdk";
import * as ColibriiBrowser from "@colibrii/sdk/browser";
import { accountIdOf, makeAccountHandlers } from "@shared/account/handlers";
import { devicePortOf } from "@shared/account/deviceInfo";
import { profileStore } from "@shared/account/profile";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { ClientLinks } from "@/lib/runtime/ClientLinks";
import { startClientNow } from "@/lib/runtime/client";
import type { RendererApi } from "@/lib/runtime/pageApi";
import { accountContract } from "@shigomori/contracts/modules/account";
import { clientConfigContract } from "@shigomori/contracts/modules/clientConfig";
import {
  departed,
  withoutPeerState,
} from "@shigomori/contracts/schemas/config";
import { rotationOwner } from "@shigomori/ui/lib/themes.ts";
import { hubContract } from "@shigomori/contracts/modules/hub";
import { sharedSettingsContract } from "@shigomori/contracts/modules/sharedSettings";
import { releasesContract } from "@shigomori/contracts/modules/releases";
import { shellContract } from "@shigomori/contracts/modules/shell";
import type { Handlers } from "@shigomori/contracts/types";
import { servedHub } from "@shared/hub/bridgeHandlers";
import * as DirectPlane from "@shared/hub/directPlane";
import { orInertDevice, unconfiguredDevice } from "@shared/hub/inertDevice";
import { fetchReleases } from "@shared/releases";
import {
  type SharedSettingsDoc,
  SharedSettingsDocSchema,
  StoredClientConfigSchema,
} from "@shigomori/contracts/schemas";
import {
  createSharedSettingsCopy,
  EMPTY_SHARED_SETTINGS,
} from "@shigomori/contracts/sharedSettings";
import { WEB_PLATFORM } from "@shigomori/contracts/platform";
import {
  isConfigured,
  resolveServiceConfig,
} from "@shigomori/contracts/accountServiceConfig";
import {
  getWebDeviceId,
  keepWebDeviceId,
  readWebDeviceId,
} from "../account/deviceId";
import { defaultWebDeviceName, type BrowserHints } from "../account/deviceName";
import { defaultWebDeviceShape } from "../account/deviceIcon";
import {
  readKey,
  readJsonKey,
  writeKey,
  type KeyValueStorage,
} from "../lib/kvStorage";
import { createLocalRegistrar } from "./localRegistrar";

export type WebBridgeDeps = {
  localStorage: KeyValueStorage;
  deviceId: string;
  env: Record<string, string | undefined>;
  userAgent: string;
  browserHints?: BrowserHints;
  openExternal: (url: string) => void;
  isDev: boolean;
  appVersion: string;
};

export type WebBridge = {
  api: RendererApi;
  notifyProfileChanged(): void;
  notifyClientConfigChanged(): void;
  notifySharedSettingsChanged(): void;
  stop(): Promise<void>;
};

export const CLIENT_CONFIG_KEY = "sm.web.clientConfig";
export const PROFILE_KEY = "sm.web.account";
const DEVICE_STORE_KEY = "sm.web.device";
const MINT_WAIT_MS = 30_000;
const MINT_LOCK = "sm.web.accountChange";

export const SHARED_SETTINGS_KEY = "sm.web.sharedSettings";

// Serialize minting across tabs with navigator.locks so fresh tabs share one
// id.
export async function establishWebDeviceId(
  storage: KeyValueStorage,
): Promise<string> {
  const stored = readWebDeviceId(storage);
  if (stored !== null) return stored;
  const mint = () => getWebDeviceId(storage);
  const locks = globalThis.navigator?.locks;
  if (locks === undefined) return mint();
  return locks
    .request(MINT_LOCK, { signal: AbortSignal.timeout(MINT_WAIT_MS) }, mint)
    .catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        return mint();
      }
      throw error;
    });
}

export async function createWebBridge(deps: WebBridgeDeps): Promise<WebBridge> {
  const config = resolveServiceConfig(deps.env);
  const { deviceId } = deps;
  const tab = createLocalRegistrar({ validateOutputs: deps.isDev });

  const deviceScope = Scope.makeUnsafe();
  const device: Colibrii.Device = isConfigured(config)
    ? await Effect.runPromise(
        Colibrii.make({
          hub: config.hubUrl,
          app: config.app,
          connections: "multi",
          deviceId,
        }).pipe(
          Effect.provide(
            Layer.merge(
              ColibriiBrowser.layer,
              ColibriiBrowser.layerLocalStorageStore(DEVICE_STORE_KEY),
            ),
          ),
          Scope.provide(deviceScope),
          orInertDevice,
        ),
      )
    : unconfiguredDevice;

  const hubHandlers = Effect.runSync(
    DirectPlane.make({
      device,
      localDeviceId: deviceId,
      localAppVersion: deps.appVersion,
      broadcastStatus: (status) =>
        tab.push(hubContract, "statusChanged", status),
      broadcastPeerPush: (push) => tab.push(hubContract, "peerPush", push),
    }).pipe(Scope.provide(deviceScope)),
  );

  const detectedIcon = defaultWebDeviceShape(deps.userAgent);
  const profile = profileStore({
    readRaw: () => readKey(deps.localStorage, PROFILE_KEY),
    writeRaw: (text) => writeKey(deps.localStorage, PROFILE_KEY, text),
  });

  let knownAccountId: string | null = null;
  const accountChanged = (state: Colibrii.AccountState) => {
    const before = knownAccountId;
    const after = accountIdOf(state);
    knownAccountId = after;
    if (before === after) return;
    if (departed({ before, after })) {
      // Leaving an account (a sign-out or a switch) clears the shared settings
      // copy and the client config's peer-keyed picks, which would outlive the
      // person on a shared profile.
      sharedSettingsCopy.clear();
      writeClientConfig(withoutPeerState(readClientConfig()));
    }
    tab.push(accountContract, "changed", { accountId: after });
  };
  const announceProfile = () =>
    tab.push(accountContract, "changed", { accountId: knownAccountId });

  const devicePort = devicePortOf((call) => Effect.runPromise(call(device)));
  const accountHandlers = makeAccountHandlers({
    config: () => config,
    device: {
      ...devicePort,
      // Ensure localStorage still holds this tab's id before enrolling.
      enroll: (input) => {
        keepWebDeviceId(deps.localStorage, deviceId);
        return devicePort.enroll(input);
      },
    },
    profile: () => profile,
    deviceId: async () => deviceId,
    defaultName: async () => ({
      name: defaultWebDeviceName(deps.userAgent, deps.browserHints),
      provisional: false,
    }),
    detectedIcon: async () => detectedIcon,
    platform: WEB_PLATFORM,
    sharedSignIn: () => false,
    codeSignIn: false,
    changed: announceProfile,
    acceptsCommandsChanged: () => {},
  });

  const readClientConfig = () =>
    readJsonKey(
      deps.localStorage,
      CLIENT_CONFIG_KEY,
      StoredClientConfigSchema,
      {},
    );
  const clientConfigNow = Effect.runSync(
    SubscriptionRef.make(readClientConfig()),
  );
  const clientConfigChanged = () =>
    Effect.runSync(SubscriptionRef.set(clientConfigNow, readClientConfig()));
  const writeClientConfig = (next: Record<string, unknown>) => {
    writeKey(deps.localStorage, CLIENT_CONFIG_KEY, JSON.stringify(next));
    clientConfigChanged();
  };
  const rotationTurnOf = rotationOwner();
  const clientConfigHandlers: Handlers<typeof clientConfigContract> = {
    read: readClientConfig,
    patch: ({ set, clear }) => {
      const next: Record<string, unknown> = { ...readClientConfig() };
      for (const [key, value] of Object.entries(set)) {
        if (value !== undefined) next[key] = value;
      }
      for (const key of clear) delete next[key];
      writeClientConfig(next);
    },
    rotate: ({ launching }) => {
      const stored = readClientConfig();
      const now = Date.now();
      const turn = rotationTurnOf(stored, now, launching);
      if (turn === null) return null;
      writeClientConfig({ ...stored, ...turn });
      return now;
    },
  };

  const readSharedSettings = () =>
    readJsonKey(
      deps.localStorage,
      SHARED_SETTINGS_KEY,
      SharedSettingsDocSchema,
      EMPTY_SHARED_SETTINGS,
    );
  const sharedSettingsNow = Effect.runSync(
    SubscriptionRef.make<SharedSettingsDoc>(readSharedSettings()),
  );
  const announceSharedSettings = (doc: SharedSettingsDoc) => {
    tab.push(sharedSettingsContract, "changed", doc);
    Effect.runSync(SubscriptionRef.set(sharedSettingsNow, doc));
  };
  const sharedSettingsCopy = createSharedSettingsCopy(
    {
      read: readSharedSettings,
      // Concurrent writes from another tab are resolved on the next peer merge.
      transact: (next) => {
        const result = next(readSharedSettings());
        if (result !== undefined) {
          writeKey(
            deps.localStorage,
            SHARED_SETTINGS_KEY,
            JSON.stringify(result),
          );
        }
      },
    },
    {
      deviceId: () => deviceId,
      announce: announceSharedSettings,
    },
  );

  const sharedSettingsHandlers: Handlers<typeof sharedSettingsContract> = {
    read: () => sharedSettingsCopy.read(),
    set: ({ key, value }) => sharedSettingsCopy.set(key, value),
    merge: ({ doc }) => sharedSettingsCopy.merge(doc),
  };

  const shellHandlers: Handlers<typeof shellContract> = {
    openExternal: ({ url }) => {
      deps.openExternal(url);
    },
    showItemInFolder: () => {},
  };

  tab.served.serve(accountContract, {
    ...accountHandlers,
    acceptsCommands: () => false,
    setAcceptsCommands: () => {
      throw new Error("a web client cannot change command access");
    },
  });
  tab.served.serve(clientConfigContract, clientConfigHandlers);
  tab.served.view(clientConfigContract, {
    watch: () => SubscriptionRef.changes(clientConfigNow),
  });
  const hubServed = servedHub(() => hubHandlers);
  tab.served.serve(hubContract, hubServed.handlers);
  tab.served.view(hubContract, hubServed.views);
  tab.served.serve(sharedSettingsContract, sharedSettingsHandlers);
  tab.served.view(sharedSettingsContract, {
    watch: () => SubscriptionRef.changes(sharedSettingsNow),
  });
  tab.served.serve(shellContract, shellHandlers);
  tab.served.serve(releasesContract, {
    list: () => fetchReleases(),
  });

  const client = startClientNow(
    Layer.succeed(ClientLinks, ClientLinks.of({ linkOf: () => tab.link })),
  );
  const api = {
    deviceId,
    appVersion: deps.appVersion,
    clerkPublishableKey: config.publishableKey,
    isDev: deps.isDev,
    isExperimental: false,
    isElectron: false,
    platform: WEB_PLATFORM,
    pathOfFile: undefined,
    ...client.api,
  };

  // Subscribe after sharedSettingsCopy and clientConfig exist so the
  // account-leave cleanup can clear them.
  Effect.runSync(
    device.account.pipe(
      Stream.runForEach((state) => Effect.sync(() => accountChanged(state))),
      Effect.forkIn(deviceScope),
    ),
  );

  return {
    api,

    notifyProfileChanged: announceProfile,
    notifyClientConfigChanged: clientConfigChanged,
    notifySharedSettingsChanged: () =>
      announceSharedSettings(sharedSettingsCopy.read()),

    stop: async () => {
      await Effect.runPromise(Scope.close(deviceScope, Exit.void));
      await client.dispose();
    },
  };
}
