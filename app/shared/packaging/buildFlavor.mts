import { type Flavor, isFlavor } from "@shigomori/engine/flavor";

export function buildFlavor(env: Record<string, string | undefined>): Flavor {
  const value = env.SM_FLAVOR?.trim() ?? "";
  if (value === "") return "prod";
  if (value !== "dev" && isFlavor(value)) return value;
  throw new Error(
    `SM_FLAVOR is "${value}": a packaged build is prod or a test flavor's word (lowercase letters and digits, a letter first).`,
  );
}
