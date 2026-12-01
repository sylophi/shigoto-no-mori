import type { ContractSchema } from "@shigomori/contracts/contract";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

// DOM storage can throw in privacy modes or when quota is exceeded.
export function readKey(storage: KeyValueStorage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function readJsonKey<S extends ContractSchema>(
  storage: KeyValueStorage,
  key: string,
  schema: S,
  fallback: S["Type"],
): S["Type"] {
  const raw = readKey(storage, key);
  if (raw === null) return fallback;
  return Result.getOrElse(
    Schema.decodeResult(Schema.fromJsonString(schema))(raw),
    () => fallback,
  );
}

export function writeKey(
  storage: KeyValueStorage,
  key: string,
  value: string,
): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Unavailable storage costs persistence across reloads, nothing more.
  }
}
