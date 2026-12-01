import { join } from "node:path";
import { app, nativeTheme } from "electron";
import { clientSetting } from "@shigomori/contracts/schemas/config";
import { rotationOwner } from "@shigomori/ui/lib/themes.ts";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  type ClientConfig,
  ClientConfigSchema,
  StoredClientConfigSchema,
  type Theme,
} from "@shigomori/contracts/schemas";
import { log } from "@shared/log";
import { readJson, writeJson } from "@shared/jsonFile";

function clientConfigPath(): string {
  return join(app.getPath("userData"), "clientConfig.json");
}

const memo = Effect.runSync(SubscriptionRef.make<ClientConfig>({}));

const corruptStoreNoted = new Set<string>();

function noteCorruptStore(file: string, error: unknown): void {
  if (corruptStoreNoted.has(file)) return;
  corruptStoreNoted.add(file);
  log.warn(`[clientConfig] ${file} unreadable, falling back:`, error);
}

const readStoredDoc = Effect.suspend(() =>
  readJson(clientConfigPath(), StoredClientConfigSchema),
).pipe(
  Effect.map((doc): Record<string, unknown> => doc ?? {}),
  Effect.catchTag("JsonFileError", (error) =>
    Effect.sync(() => {
      noteCorruptStore(error.path, error.cause);
      return {};
    }),
  ),
);

const platform =
  Deferred.makeUnsafe<Context.Context<FileSystem.FileSystem | Path.Path>>();

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* SubscriptionRef.set(memo, (yield* readStoredDoc) as ClientConfig);
    yield* Deferred.succeed(
      platform,
      yield* Effect.context<FileSystem.FileSystem | Path.Path>(),
    );
  }),
);

export const clientConfigRead = (): Promise<void> =>
  Effect.runPromise(Effect.asVoid(Deferred.await(platform)));

export function readClientConfigSync(): ClientConfig {
  return SubscriptionRef.getUnsafe(memo);
}

export const clientConfigChanges: Stream.Stream<ClientConfig> =
  SubscriptionRef.changes(memo);

// Merge-on-write: drop only keys this build models so unknown keys written by
// newer builds are preserved, while omitted modeled keys are still cleared.
const write = Effect.fnUntraced(function* (config: ClientConfig) {
  const onDisk = yield* readStoredDoc;
  const merged: Record<string, unknown> = { ...onDisk };
  for (const key of Object.keys(ClientConfigSchema.fields)) {
    delete merged[key];
  }
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined) merged[key] = value;
  }
  yield* writeJson(clientConfigPath(), merged);
  yield* SubscriptionRef.set(memo, config);
});

// Serializes updates so concurrent patches do not clobber each other.
const changes = Semaphore.makeUnsafe(1);

const update = (change: (config: ClientConfig) => ClientConfig) =>
  Effect.gen(function* () {
    const context = yield* Deferred.await(platform);
    const before = yield* SubscriptionRef.get(memo);
    const after = change(before);
    if (after !== before) yield* Effect.provideContext(write(after), context);
    return { before, after };
  }).pipe(changes.withPermits(1));

export const updateClientConfig = (
  change: (config: ClientConfig) => ClientConfig,
): Promise<{ readonly before: ClientConfig; readonly after: ClientConfig }> =>
  Effect.runPromise(update(change));

export function patchClientConfig(
  set: ClientConfig,
  clear: ReadonlyArray<keyof ClientConfig>,
) {
  return updateClientConfig((before) => {
    const after: Record<string, unknown> = { ...before };
    for (const [key, value] of Object.entries(set)) {
      if (value !== undefined) after[key] = value;
    }
    for (const key of clear) delete after[key];
    return after as ClientConfig;
  });
}

const rotationTurnOf = rotationOwner();
export const rotatePalette = (launching: boolean): Promise<number | null> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { before, after } = yield* update((config) => {
        const turn = rotationTurnOf(config, now, launching);
        return turn ? { ...config, ...turn } : config;
      });
      return after === before ? null : now;
    }),
  );

// Called at boot and previewTheme only, not on save, so a delayed write cannot
// overwrite a newer preview.
export function applyThemeSource(theme: Theme | undefined): void {
  nativeTheme.themeSource = clientSetting({ theme }, "theme");
}
