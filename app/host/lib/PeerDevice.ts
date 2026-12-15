// The device is made again when directConnections or the cloudflared path
// changes. The service and its streams stay the same across that.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import * as Colibrii from "@colibrii/sdk";
import * as ColibriiNode from "@colibrii/sdk/node";
import {
  isConfigured,
  type AccountServiceConfig,
} from "@shigomori/contracts/accountServiceConfig";
import * as EngineConfig from "@shigomori/engine/Config";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import { bundledBinaryPath } from "@shared/packaging/bundledBinary.mts";
import {
  CLOUDFLARED_BINARY_NAME,
  CLOUDFLARED_DIST_DIR,
} from "@shared/packaging/cloudflaredDist.mts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as DeviceId from "@host/lib/config/DeviceId";
import * as HostFacts from "@host/lib/HostFacts";
import * as Shell from "@host/lib/Shell";
import * as DeviceLink from "@host/socket/DeviceLink";
import { orInertDevice, unconfiguredDevice } from "@shared/hub/inertDevice";

export class PeerDevice extends Context.Service<PeerDevice, Colibrii.Device>()(
  "sm/host/PeerDevice",
) {}

const STORE_FILE = "colibrii.json";

// A document it can't open (the key was lost with the keychain) reads as none,
// so the device enrolls again.
const cipherOf = (key: string): ColibriiNode.Cipher => {
  const secret = Buffer.from(key, "base64");
  return {
    encrypt: (text) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    decrypt: (data) => {
      try {
        const decipher = createDecipheriv(
          "aes-256-gcm",
          secret,
          data.subarray(0, 12),
        );
        decipher.setAuthTag(data.subarray(12, 28));
        return Buffer.concat([
          decipher.update(data.subarray(28)),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        return "";
      }
    },
  };
};

// Dev builds only, for the reliability lab. SHIGOMORI_DIAL_KINDS narrows the
// candidate kinds dialed, so two devices on one machine meet over a tunnel.
// SHIGOMORI_DIRECT_FRONT_PORT is a port in front of the listener where the lab
// cuts links.
const devReach = Config.all({
  dialKinds: Config.option(Config.String("SHIGOMORI_DIAL_KINDS")),
  frontPort: Config.option(Config.Port("SHIGOMORI_DIRECT_FRONT_PORT")),
});

const dialingOnly = (kinds: ReadonlyArray<string>) =>
  Layer.effect(
    Colibrii.WebSockets,
    Effect.map(Colibrii.WebSockets, (sockets) => ({
      ...sockets,
      dialableKinds: sockets.dialableKinds.filter((kind) =>
        kinds.includes(kind),
      ),
    })),
  );

// Colibrii's close waits a second for the far end to drop the connection,
// which the hub never does. The close frame is all it is owed.
const closingUnwaited = (
  sockets: Colibrii.WebSockets["Service"],
): Colibrii.WebSockets["Service"] => ({
  ...sockets,
  open: (url) =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      yield* Effect.addFinalizer(() =>
        Effect.forkDetach(Scope.close(scope, Exit.void), {
          startImmediately: true,
        }),
      );
      return yield* Scope.provide(sockets.open(url), scope);
    }),
});

type Settings = {
  readonly listen: boolean;
  readonly cloudflared: string | undefined;
};

export const layer = (config: AccountServiceConfig) =>
  Layer.effect(
    PeerDevice,
    Effect.gen(function* () {
      const facts = yield* HostFacts.HostFacts;
      const link = yield* DeviceLink.DeviceLink;
      const engineConfig = yield* EngineConfig.Config;
      const deviceId = yield* DeviceId.current;
      const shell = yield* Shell.Shell;
      const fs = yield* FileSystem.FileSystem;
      const storePath = (yield* Path.Path).join(facts.userDataPath, STORE_FILE);
      const dev = facts.packaged ? null : yield* Effect.orDie(devReach);
      const dialKinds = Option.getOrUndefined(dev?.dialKinds ?? Option.none());
      const frontPort = Option.getOrUndefined(dev?.frontPort ?? Option.none());
      const dialing =
        dialKinds === undefined
          ? Layer.empty
          : dialingOnly(dialKinds.split(",").map((kind) => kind.trim())).pipe(
              Layer.provide(ColibriiNode.layer),
            );
      // A key that can't be had leaves the device unmade, never on a plain
      // store.
      const services = Layer.mergeAll(
        ColibriiNode.layer,
        // After the node's own, whose websockets it narrows.
        dialing,
        Layer.unwrap(
          Effect.map(shell.deviceStoreKey, (key) =>
            key === null
              ? ColibriiNode.layerFileStore(storePath)
              : ColibriiNode.layerEncryptedFileStore(storePath, cipherOf(key)),
          ),
        ),
      );
      const bundled = bundledBinaryPath(
        facts,
        CLOUDFLARED_DIST_DIR,
        CLOUDFLARED_BINARY_NAME,
      );

      const settingsNow = Effect.gen(function* () {
        const device = yield* engineConfig.readDevice;
        const carried = yield* fs
          .exists(bundled)
          .pipe(Effect.orElseSucceed(() => false));
        return {
          listen: device.directConnections !== false,
          cloudflared:
            device.cloudflaredPath ?? (carried ? bundled : undefined),
        } satisfies Settings;
      });

      const makeDevice = (settings: Settings, scope: Scope.Scope) =>
        Colibrii.make({
          hub: config.hubUrl,
          app: config.app,
          connections: "single",
          deviceId,
          ...(settings.listen
            ? {
                listen: {
                  origins: config.webOrigin === "" ? [] : [config.webOrigin],
                  admit: link.admit,
                  onLink: link.serve,
                  ...(frontPort === undefined
                    ? {}
                    : { advertisedPort: frontPort }),
                },
              }
            : {}),
        }).pipe(
          Effect.updateService(Colibrii.WebSockets, closingUnwaited),
          Effect.provide(
            Layer.merge(
              services,
              ColibriiNode.layerTunnel({
                directory: facts.userDataPath,
                ...(settings.cloudflared === undefined
                  ? {}
                  : { cloudflared: settings.cloudflared }),
              }),
            ),
          ),
          Scope.provide(scope),
          orInertDevice,
        );

      const current = yield* SubscriptionRef.make<Colibrii.Device | null>(null);
      let made: { settings: Settings; scope: Scope.Closeable } | null = null;
      // A call on the old device would otherwise write the store around the new
      // one's read.
      const lock = yield* Semaphore.make(1);
      const remake = (settings: Settings) =>
        Effect.gen(function* () {
          if (
            made !== null &&
            made.settings.listen === settings.listen &&
            made.settings.cloudflared === settings.cloudflared
          ) {
            return;
          }
          if (made !== null) {
            yield* SubscriptionRef.set(current, null);
            yield* Scope.close(made.scope, Exit.void);
          }
          const scope = yield* Scope.make();
          made = { settings, scope };
          yield* SubscriptionRef.set(
            current,
            yield* makeDevice(settings, scope),
          );
        }).pipe(lock.withPermits(1));
      yield* Effect.addFinalizer(() =>
        made === null ? Effect.void : Scope.close(made.scope, Exit.void),
      );

      if (!isConfigured(config)) {
        yield* SubscriptionRef.set(current, unconfiguredDevice);
      } else {
        const written = yield* (yield* StoreChanges.StoreChanges).subscribe;
        // A failed first make still leaves the follower to retry on the next
        // settings change.
        yield* Effect.flatMap(settingsNow, remake).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("[peers] making the device failed", cause),
          ),
          Effect.andThen(
            written.pipe(
              Stream.filter((tables) => tables.has("device_config")),
              Stream.runForEach(() => Effect.flatMap(settingsNow, remake)),
            ),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("[peers] following the settings failed", cause),
          ),
          Effect.forkScoped,
        );
      }

      const now = SubscriptionRef.changes(current).pipe(
        Stream.filter((device) => device !== null),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      const latest = <A>(of: (device: Colibrii.Device) => Stream.Stream<A>) =>
        SubscriptionRef.changes(current).pipe(
          Stream.filter((device) => device !== null),
          Stream.switchMap(of),
        );
      const on =
        <A extends ReadonlyArray<unknown>, B, E, R>(
          call: (
            device: Colibrii.Device,
          ) => (...args: A) => Effect.Effect<B, E, R>,
        ) =>
        (...args: A) =>
          Effect.flatMap(now, (device) => call(device)(...args));
      const locked =
        <A extends ReadonlyArray<unknown>, B, E, R>(
          call: (
            device: Colibrii.Device,
          ) => (...args: A) => Effect.Effect<B, E, R>,
        ) =>
        (...args: A) =>
          lock.withPermits(1)(on(call)(...args));

      return PeerDevice.of({
        account: latest((device) => device.account),
        roster: latest((device) => device.roster),
        tunnel: latest((device) => device.tunnel),
        enroll: locked((device) => device.enroll),
        signOut: lock.withPermits(1)(
          Effect.flatMap(now, (device) => device.signOut),
        ),
        devices: {
          list: Effect.flatMap(now, (device) => device.devices.list),
          rename: on((device) => device.devices.rename),
          setData: on((device) => device.devices.setData),
          remove: locked((device) => device.devices.remove),
        },
        dial: on((device) => device.dial),
        wake: Effect.flatMap(now, (device) => device.wake),
        wakes: latest((device) => device.wakes),
      });
    }),
  );
