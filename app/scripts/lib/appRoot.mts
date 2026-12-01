import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const appRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

export const repoRoot = dirname(appRoot);
