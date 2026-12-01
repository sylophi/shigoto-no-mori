// Synchronous node:fs I/O for quit and crash exit paths where no event loop
// remains.
import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { ContractSchema } from "@shigomori/contracts/contract";
import * as Schema from "effect/Schema";

const isENOENT = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

export function readJsonOrNullSync<S extends ContractSchema>(
  filePath: string,
  schema: S,
): S["Type"] | null {
  try {
    return Schema.decodeSync(Schema.fromJsonString(schema))(
      readFileSync(filePath, "utf8"),
    );
  } catch (error) {
    if (isENOENT(error)) return null;
    throw new Error(`Failed to read ${filePath}`, { cause: error });
  }
}

let tempCounter = 0;

export function atomicWriteJsonSync(
  filePath: string,
  value: unknown,
  { mode }: { mode?: number } = {},
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp.${process.pid}.${tempCounter++}`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode,
  });
  try {
    renameSync(temp, filePath);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // Best effort: the stray temp file is harmless.
    }
    throw error;
  }
}
