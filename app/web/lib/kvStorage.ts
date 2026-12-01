import type { ContractSchema } from "@shigomori/contracts/contract";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

// DOM storage can throw in privacy modes or when quota is exceeded.
export function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readJsonKey<S extends ContractSchema>(
  key: string,
  schema: S,
  fallback: S["Type"],
): S["Type"] {
  const raw = readKey(key);
  if (raw === null) return fallback;
  return Result.getOrElse(
    Schema.decodeResult(Schema.fromJsonString(schema))(raw),
    () => fallback,
  );
}

export function writeKey(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Unavailable storage costs persistence across reloads, nothing more.
  }
}
