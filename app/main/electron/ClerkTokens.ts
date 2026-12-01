// Persists Clerk tokens in Clerk SDK's electron-store JSON format
// (tab-indented, enc:/raw: prefixes).
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { safeStorage } from "electron";
import { CLERK_TOKEN_STORE } from "@shared/packaging/appName.mts";
import { byPlatform } from "@shigomori/engine/platform";

const ENCRYPTED_PREFIX = "enc:";
const RAW_PREFIX = "raw:";
const keptRaw = byPlatform({ darwin: false, linux: true, win32: false });

type Cipher = {
  readonly encrypt: (value: string) => Promise<string>;
  readonly decrypt: (
    payload: string,
  ) => Promise<{ value: string; shouldReEncrypt: boolean }>;
};

async function resolveCipher(): Promise<Cipher | null> {
  try {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      return {
        encrypt: async (value) =>
          (await safeStorage.encryptStringAsync(value)).toString("base64"),
        decrypt: async (payload) => {
          const { result, shouldReEncrypt } =
            await safeStorage.decryptStringAsync(
              Buffer.from(payload, "base64"),
            );
          return { value: result, shouldReEncrypt };
        },
      };
    }
  } catch {
    // Fall through to the synchronous API.
  }
  if (!safeStorage.isEncryptionAvailable()) return null;
  return {
    encrypt: async (value) =>
      safeStorage.encryptString(value).toString("base64"),
    decrypt: async (payload) => ({
      value: safeStorage.decryptString(Buffer.from(payload, "base64")),
      shouldReEncrypt: false,
    }),
  };
}

const TokenFileSchema = Schema.Record(Schema.String, Schema.Unknown);
const decodeTokenFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(TokenFileSchema),
);

export class ClerkTokens extends Context.Service<
  ClerkTokens,
  {
    readonly getItem: (key: string) => Effect.Effect<string | null>;
    readonly setItem: (
      key: string,
      value: string,
    ) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
    readonly removeItem: (
      key: string,
    ) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  }
>()("sm/main/ClerkTokens") {}

const refused = (method: string, cause?: unknown) =>
  new KeyValueStore.KeyValueStoreError({
    message: "Could not write the Clerk token file.",
    method,
    cause,
  });

// Refuses writes if an existing file cannot be parsed, preserving potentially
// recoverable tokens.
const jsonFileStore = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const writes = yield* Semaphore.make(1);
  const present = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => true));
  const loaded = present
    ? yield* fs.readFileString(file).pipe(
        Effect.map(decodeTokenFile),
        Effect.orElseSucceed(() => Option.none()),
      )
    : Option.some({});
  if (Option.isNone(loaded)) {
    yield* Effect.logError(
      "[clerk] the token file could not be read, so it is left as it is and nothing is kept this session",
    );
  }
  const writable = Option.isSome(loaded);
  let entries = new Map(Object.entries(Option.getOrElse(loaded, () => ({}))));
  const write = (method: string, next: Map<string, unknown>) =>
    writable
      ? Effect.suspend(() => {
          const temp = `${file}.tmp`;
          return fs
            .makeDirectory(path.dirname(file), { recursive: true })
            .pipe(
              Effect.andThen(
                fs.writeFileString(
                  temp,
                  JSON.stringify(Object.fromEntries(next), undefined, "\t"),
                  { mode: 0o600 },
                ),
              ),
              Effect.andThen(fs.rename(temp, file)),
            );
        }).pipe(Effect.mapError((cause) => refused(method, cause)))
      : Effect.fail(refused(method));
  const update = (
    method: string,
    change: (next: Map<string, unknown>) => boolean,
  ) =>
    writes.withPermits(1)(
      Effect.suspend(() => {
        const next = new Map(entries);
        return change(next)
          ? write(method, next).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  entries = next;
                }),
              ),
            )
          : Effect.void;
      }),
    );
  return KeyValueStore.makeStringOnly({
    get: (key) =>
      Effect.sync(() => {
        const value = entries.get(key);
        return typeof value === "string" ? value : undefined;
      }),
    set: (key, value) =>
      update("set", (next) => {
        next.set(key, value);
        return true;
      }),
    remove: (key) => update("remove", (next) => next.delete(key)),
    clear: update("clear", (next) => {
      next.clear();
      return true;
    }),
    size: Effect.sync(() => entries.size),
    keys: Effect.sync(() => [...entries.keys()]),
  });
});

const make = Effect.fnUntraced(function* (file: string) {
  const store = yield* jsonFileStore(file);
  // Serializes operations so a read's re-encryption cannot race a later removal
  // or write.
  const gate = yield* Semaphore.make(1);
  // Cache only a non-null cipher so we re-probe if a keyring unlocks later.
  const resolved = yield* Ref.make<Cipher | null>(null);
  const probing = yield* Semaphore.make(1);
  const getCipher = probing.withPermits(1)(
    Ref.get(resolved).pipe(
      Effect.flatMap((cipher) =>
        cipher !== null
          ? Effect.succeed(cipher)
          : Effect.promise(resolveCipher).pipe(
              Effect.tap((next) =>
                next === null ? Effect.void : Ref.set(resolved, next),
              ),
            ),
      ),
    ),
  );
  const warnUnencrypted = yield* Effect.cached(
    Effect.logWarning(
      "[clerk] OS encryption is unavailable, so the session token is not kept and the next launch signs in again",
    ),
  );
  const keep = (key: string, cipher: Cipher, value: string) =>
    Effect.tryPromise(() => cipher.encrypt(value)).pipe(
      Effect.catch(() =>
        Effect.logWarning(
          "[clerk] the session token could not be encrypted and was not kept",
        ).pipe(Effect.as(null)),
      ),
      Effect.flatMap((ciphertext) =>
        ciphertext === null
          ? Effect.void
          : store.set(key, ENCRYPTED_PREFIX + ciphertext),
      ),
    );

  const getItem = Effect.fn("ClerkTokens.getItem")(function* (key: string) {
    const stored = yield* store
      .get(key)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (stored === undefined || stored === "") return null;
    if (stored.startsWith(RAW_PREFIX)) return stored.slice(RAW_PREFIX.length);
    if (!stored.startsWith(ENCRYPTED_PREFIX)) {
      yield* store.remove(key).pipe(Effect.ignore);
      return null;
    }
    const cipher = yield* getCipher;
    if (cipher === null) return null;
    const payload = stored.slice(ENCRYPTED_PREFIX.length);
    const decrypted = yield* Effect.tryPromise(() =>
      cipher.decrypt(payload),
    ).pipe(Effect.option);
    if (Option.isNone(decrypted)) return null;
    const { value, shouldReEncrypt } = decrypted.value;
    if (shouldReEncrypt) yield* keep(key, cipher, value).pipe(Effect.ignore);
    return value;
  }, gate.withPermits(1));

  const setItem = Effect.fn("ClerkTokens.setItem")(function* (
    key: string,
    value: string,
  ) {
    if (keptRaw) return yield* store.set(key, RAW_PREFIX + value);
    const cipher = yield* getCipher;
    if (cipher === null) return yield* warnUnencrypted;
    yield* keep(key, cipher, value);
  }, gate.withPermits(1));

  const removeItem = Effect.fn("ClerkTokens.removeItem")(function* (
    key: string,
  ) {
    yield* store.remove(key);
  }, gate.withPermits(1));

  return ClerkTokens.of({ getItem, setItem, removeItem });
});

export const layer = (userData: string) =>
  Layer.effect(
    ClerkTokens,
    Effect.gen(function* () {
      const path = yield* Path.Path;
      return yield* make(path.join(userData, `${CLERK_TOKEN_STORE}.json`));
    }),
  );
