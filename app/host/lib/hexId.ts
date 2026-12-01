// Lives here, not beside HexId32Schema, because contracts must stay free of
// node builtins.
import { randomBytes } from "node:crypto";

export function mintHexId(): string {
  return randomBytes(16).toString("hex");
}
